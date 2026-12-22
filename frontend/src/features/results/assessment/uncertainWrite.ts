import {
    ResultRequestError,
    type ResultOperation,
    type ResultReceipt,
} from '../../../lib/api/results/results';

export function receiptsMatch(operations: ResultOperation[], receipts: ResultReceipt[]): boolean {
    const expected = new Set(operations.map(op => op.operationId));
    return (
        expected.size === operations.length &&
        receipts.length === operations.length &&
        new Set(receipts.map(receipt => receipt.operationId)).size === receipts.length &&
        receipts.every(receipt => expected.has(receipt.operationId))
    );
}

// Rebuilding a plan generates fresh timestamps and IDs. Existing record IDs
// and base revisions still have to match before replaying a previous write.
function intent(operations: ResultOperation[]) {
    return JSON.stringify(
        operations.map(({ operationId: _id, ...operation }) => {
            const payload = { ...operation.payload };
            delete payload.createdAt;
            delete payload.submittedAt;
            const newAttempt = operation.kind === 'attempt' && operation.baseRevision === 0;
            return { ...operation, recordId: newAttempt ? '' : operation.recordId, payload };
        }),
    );
}

function receiptsForPlan(receipts: ResultReceipt[], request: ResultOperation[], plan: ResultOperation[]) {
    // Match by the submitted IDs because the server may return receipts out of order.
    return receipts.map(receipt => {
        const index = request.findIndex(op => op.operationId === receipt.operationId);
        return index >= 0 ? { ...receipt, operationId: plan[index].operationId } : receipt;
    });
}

/** Keep an uncertain request unchanged until its receipt is known. */
export class UncertainResultWrite {
    private pending: ResultOperation[] | null = null;

    async send(
        operations: ResultOperation[],
        submit: (operations: ResultOperation[]) => Promise<{ receipts: ResultReceipt[] }>,
    ): Promise<{ receipts: ResultReceipt[] }> {
        if (this.pending && intent(this.pending) !== intent(operations)) {
            throw new Error(
                'A previous save has an unknown result. Retry that save before making another change.',
            );
        }
        const request = this.pending ?? operations;
        this.pending = request;
        let response: { receipts: ResultReceipt[] };
        try {
            response = await submit(request);
        } catch (error) {
            if (error instanceof ResultRequestError && error.status >= 400 && error.status < 500)
                this.pending = null;
            throw error;
        }
        if (receiptsMatch(request, response.receipts)) {
            this.pending = null;
        }
        return { receipts: receiptsForPlan(response.receipts, request, operations) };
    }
}

/** Legacy single corrections consume only the first receipt. Batches require exact IDs. */
export function summarizeReceipts(receipts: ResultReceipt[], operations?: ResultOperation[]) {
    const considered = operations ? receipts : receipts.slice(0, 1);
    const complete = operations ? receiptsMatch(operations, receipts) : considered.length === 1;
    const refused = considered.filter(
        r => !['accepted', 'already_accepted', 'pending_review'].includes(r.status),
    );
    const delivered = complete && refused.length === 0;
    return {
        complete,
        delivered,
        refused,
        pending: delivered && considered.some(r => r.status === 'pending_review'),
    };
}
