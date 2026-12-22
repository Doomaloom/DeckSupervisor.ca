import * as api from '../../../lib/api/results/results';

/** Legacy reads include every revision. Limit concurrent requests and merge in class order. */
export async function resultsByClass(
    sessionId: string,
    classIds: string[],
    concurrency = 4,
): Promise<api.Results> {
    const parts: api.Results[] = new Array(classIds.length);
    let next = 0;

    async function readClasses() {
        while (next < classIds.length) {
            const index = next++;
            parts[index] = await api.fetchResults(sessionId, classIds[index]);
        }
    }

    const workerCount = Math.min(concurrency, classIds.length);
    await Promise.all(Array.from({ length: workerCount }, readClasses));
    return {
        schemaVersion: 1,
        records: parts.flatMap(part => part.records),
        conflicts: parts.flatMap(part => part.conflicts),
        history: parts.flatMap(part => part.history),
    };
}
