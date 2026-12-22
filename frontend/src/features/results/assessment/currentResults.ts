import {
    fetchCurrentResults,
    type CurrentResultsPage,
    type ResultOperation,
    type Results,
} from '../../../lib/api/results/results';

const CLASSES_PER_READ = 32;
const MAX_PAGE_ITEMS = 4096;
const invalid = () => new Error('Could not verify the submitted results. Refresh and try again.');

function nextCursor(page: CurrentResultsPage, previous?: string): string | undefined {
    if (page.next == null) return undefined;
    if (!page.records.length && !page.conflicts.length) throw invalid();

    // The server orders records before conflicts, then sorts each section by ID.
    const lastKey = page.conflicts.length
        ? '1' + page.conflicts[page.conflicts.length - 1].id
        : '0' + page.records[page.records.length - 1].recordId;
    if (page.next !== lastKey || (previous && page.next <= previous)) throw invalid();
    return page.next;
}

/** Keep each partial page private until every group has passed validation. */
export async function currentResults(
    sessionId: string,
    datasetId: string,
    classIds: string[],
    canRead: (id: string) => boolean,
    initial?: CurrentResultsPage | null,
): Promise<Results> {
    const result: Results = { schemaVersion: 1, records: [], conflicts: [], history: [] };
    const recordIds = new Set<string>();
    const conflictIds = new Set<string>();

    function appendPage(page: CurrentResultsPage, requested: string[]) {
        const inScope = (operation: ResultOperation) =>
            operation?.sessionId === sessionId &&
            operation.datasetId === datasetId &&
            requested.includes(operation.classId) &&
            !!operation.recordId;

        if (
            page?.schemaVersion !== 1 ||
            !Array.isArray(page.records) ||
            !Array.isArray(page.conflicts) ||
            !Array.isArray(page.history) ||
            page.history.length ||
            page.records.length + page.conflicts.length > MAX_PAGE_ITEMS
        )
            throw invalid();

        for (const record of page.records) {
            if (!inScope(record) || recordIds.has(record.recordId)) throw invalid();
            recordIds.add(record.recordId);
            result.records.push(record);
        }

        for (const conflict of page.conflicts) {
            const operation = conflict?.operation;
            const current = conflict?.current;
            if (
                !inScope(operation) ||
                !conflict.id ||
                conflictIds.has(conflict.id) ||
                conflict.resolved !== false
            )
                throw invalid();

            if (
                current !== null &&
                (!inScope(current) ||
                    current.classId !== operation.classId ||
                    current.enrollmentId !== operation.enrollmentId ||
                    current.recordId !== operation.recordId)
            )
                throw invalid();

            conflictIds.add(conflict.id);
            result.conflicts.push(conflict);
        }
    }

    for (let start = 0; start < classIds.length; start += CLASSES_PER_READ) {
        const group = classIds.slice(start, start + CLASSES_PER_READ);
        let after: string | undefined;
        do {
            // Assignments can narrow between pages. Only an unchanged first group
            // can use the page bundled with the opening registry.
            const requested = group.filter(canRead);
            if (!requested.length) break;
            const useOpening = start === 0 && !after && requested.length === group.length;
            const page =
                useOpening && initial
                    ? initial
                    : await fetchCurrentResults(sessionId, datasetId, requested, after);
            appendPage(page, requested);
            after = nextCursor(page, after);
        } while (after);
    }
    return result;
}
