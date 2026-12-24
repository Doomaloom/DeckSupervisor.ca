import type { RequestError } from "../../lib/http/request";

// A rate limit applies across rows and sessions, including when a new query
// unmounts the previous suggestions. Keep the email fallback independent.
type Method = "name" | "email";
const pauses: Partial<Record<Method, { userId: string; until: number }>> = {};

export function lookupPause(method: Method, userId: string, error?: unknown) {
    const failure = error as RequestError | undefined;
    const now = Date.now();
    if (failure?.status === 429) {
        pauses[method] = { userId, until: now + (failure.retryAfterSeconds ?? 60) * 1000 };
    }
    const pause = pauses[method];
    if (pause?.userId !== userId || pause.until <= now) return;
    const seconds = Math.ceil((pause.until - now) / 1000);
    return `Too many account searches. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`;
}
