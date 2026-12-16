import { fetchCsvAnalyze } from "../../../lib/serverApi";
import { registerIdentitySweeper } from "../../identityCleanup";

/**
 * CSV analysis state guard (plan F5 resource 5).
 *
 * Classification: NOTHING of CSV analysis goes into Redux. The request carries a `File`
 * (`csv_file`) and optional team/term/day scope; the response carries student names, phone
 * numbers, ages, instructor names, and matched session metadata. `fetchCsvAnalyze` is a
 * compute-only POST that stays in services and local component state.
 *
 * This module tracks the F3 identity epoch via `registerIdentitySweeper` so an identity
 * change while an upload or import is in flight suppresses stale results and error text.
 */

export type CsvScope = {
    generation: number;
    userId: string;
};

export type CsvAnalyzeScope = Parameters<typeof fetchCsvAnalyze>[1];

export class SupersededCsvOperationError extends Error {
    constructor() {
        super("superseded");
        this.name = "SupersededCsvOperationError";
    }
}

export const isSupersededCsvOperation = (error: unknown): error is SupersededCsvOperationError =>
    error instanceof SupersededCsvOperationError;

let identityEpoch = 0;
const sweepListeners = new Set<() => void>();

registerIdentitySweeper(() => {
    identityEpoch += 1;
    for (const listener of [...sweepListeners]) {
        try {
            listener();
        } catch {
            // contained: one failing listener must not stop other sweepers
        }
    }
});

export const currentCsvIdentityEpoch = () => identityEpoch;

export function onCsvIdentitySweep(listener: () => void): () => void {
    sweepListeners.add(listener);
    return () => void sweepListeners.delete(listener);
}

/** Runs `fetchCsvAnalyze` and drops its result or failure if the identity changed before settlement. */
export async function analyzeCsvForScope(
    _scope: CsvScope,
    file: File,
    query?: CsvAnalyzeScope,
    signal?: AbortSignal,
) {
    const startedIn = identityEpoch;
    try {
        const result = await fetchCsvAnalyze(file, query, signal);
        if (signal?.aborted || startedIn !== identityEpoch) {
            throw new SupersededCsvOperationError();
        }
        return result;
    } catch (error) {
        if (error instanceof SupersededCsvOperationError) {
            throw error;
        }
        if (signal?.aborted || startedIn !== identityEpoch) {
            throw new SupersededCsvOperationError();
        }
        throw error;
    }
}
