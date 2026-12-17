import { ResultRequestError, type ResultOperation, type ResultReceipt } from '../../../lib/api/results/results';

export function receiptsMatch(operations: ResultOperation[], receipts: ResultReceipt[]): boolean {
    const expected = new Set(operations.map(op => op.operationId));
    return expected.size === operations.length && receipts.length === operations.length &&
        new Set(receipts.map(receipt => receipt.operationId)).size === receipts.length &&
        receipts.every(receipt => expected.has(receipt.operationId));
}

/** Keep an uncertain request unchanged until its receipt is known. */
export class UncertainResultWrite {
    private pending: ResultOperation[] | null = null;

    async send(
        operations: ResultOperation[],
        submit: (operations: ResultOperation[]) => Promise<{ receipts: ResultReceipt[] }>,
    ): Promise<{ receipts: ResultReceipt[] }> {
        const intent = (items: ResultOperation[]) => JSON.stringify(items.map(({ operationId: _id, ...rest }) => {
            const payload = { ...rest.payload };
            delete payload.createdAt;
            delete payload.submittedAt;
            return { ...rest, recordId: rest.kind === 'attempt' && rest.baseRevision === 0 ? '' : rest.recordId, payload };
        }));
        if (this.pending && intent(this.pending) !== intent(operations)) {
            throw new Error('A previous save has an unknown result. Retry that save before making another change.');
        }
        const request = this.pending ?? operations;
        this.pending = request;
        let response: { receipts: ResultReceipt[] };
        try {
            response = await submit(request);
        } catch (error) {
            if (error instanceof ResultRequestError && error.status >= 400 && error.status < 500) this.pending = null;
            throw error;
        }
        if (receiptsMatch(request, response.receipts)) {
            this.pending = null;
        }
        // Callers compare receipts against the current plan, which may have freshly generated IDs.
        return { receipts: response.receipts.map(receipt => {
            const index = request.findIndex(op => op.operationId === receipt.operationId);
            return index >= 0 ? { ...receipt, operationId: operations[index].operationId } : receipt;
        }) };
    }
}

/** Legacy single corrections consume only the first receipt. Batches require exact IDs. */
export function summarizeReceipts(receipts: ResultReceipt[], operations?: ResultOperation[]) {
    const considered = operations ? receipts : receipts.slice(0, 1);
    const complete = operations ? receiptsMatch(operations, receipts) : considered.length === 1;
    const refused = considered.filter(r => !['accepted', 'already_accepted', 'pending_review'].includes(r.status));
    const delivered = complete && refused.length === 0;
    return { complete, delivered, refused, pending: delivered && considered.some(r => r.status === 'pending_review') };
}
