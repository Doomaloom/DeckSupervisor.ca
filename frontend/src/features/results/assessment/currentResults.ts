import { fetchCurrentResults, type CurrentResultsPage, type ResultOperation, type Results } from '../../../lib/api/results/results';

const invalid = () => new Error('Could not verify the submitted results. Refresh and try again.');

/** Each page is a fresh authorized read. Only the component receives the
 * completed snapshot. Do not publish a partial page or cache any results. */
export async function currentResults(
    sessionId: string,
    datasetId: string,
    classIds: string[],
    canRead: (id: string) => boolean,
    initial?: CurrentResultsPage | null,
): Promise<Results> {
    const result: Results = { schemaVersion: 1, records: [], conflicts: [], history: [] };
    const records = new Set<string>(), conflicts = new Set<string>();
    for (let start = 0; start < classIds.length; start += 32) {
        const group = classIds.slice(start, start + 32);
        let after: string | undefined;
        do {
            const requested = group.filter(canRead);
            if (!requested.length) break;
            // The initial page corresponds to the first ordered group only.
            // A narrowed assignment requires a fresh, scoped read.
            const page = initial && start === 0 && !after && requested.length === group.length
                ? initial : await fetchCurrentResults(sessionId, datasetId, requested, after);
            const inScope = (op: ResultOperation) => op?.sessionId === sessionId && op.datasetId === datasetId &&
                requested.includes(op.classId) && !!op.recordId;
            if (page?.schemaVersion !== 1 || !Array.isArray(page.records) || !Array.isArray(page.conflicts) ||
                !Array.isArray(page.history) || page.history.length || page.records.length + page.conflicts.length > 4096) throw invalid();
            for (const record of page.records) {
                if (!inScope(record) || records.has(record.recordId)) throw invalid();
                records.add(record.recordId);
                result.records.push(record);
            }
            for (const conflict of page.conflicts) {
                const op = conflict?.operation, current = conflict?.current;
                if (!inScope(op) || !conflict.id || conflicts.has(conflict.id) || conflict.resolved !== false ||
                    current !== null && (!inScope(current) || current.classId !== op.classId ||
                    current.enrollmentId !== op.enrollmentId || current.recordId !== op.recordId)) throw invalid();
                conflicts.add(conflict.id);
                result.conflicts.push(conflict);
            }
            if (page.next == null) break;
            if (!page.records.length && !page.conflicts.length) throw invalid();
            const last = page.conflicts.length ? '1' + page.conflicts[page.conflicts.length - 1].id :
                '0' + page.records[page.records.length - 1].recordId;
            if (page.next !== last || after && page.next <= after) throw invalid();
            after = page.next;
        } while (after);
    }
    return result;
}
