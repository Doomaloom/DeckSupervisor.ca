export type RequestOptions = Omit<RequestInit, "body"> & {
    body?: unknown;
};

export type RequestError = Error & { status?: number; retryAfterSeconds?: number };

// Keep the original rejection for callers that rely on its type or identity.
const transportFailures = new WeakSet<object>();

export function isTransportFailure(error: unknown): boolean {
    return typeof error === "object" && error !== null && transportFailures.has(error);
}

function requestHeaders(input?: HeadersInit) {
    if (!input) return { "Content-Type": "application/json" };
    const headers = new Headers(input);
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    return headers;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { headers, body, ...rest } = options;
    const init = {
        credentials: "include" as const,
        ...rest,
        headers: requestHeaders(headers),
        body: body === undefined ? undefined : JSON.stringify(body),
    };
    let response: Response;
    try {
        response = await fetch(path, init);
    } catch (error) {
        if (!rest.signal?.aborted && typeof error === "object" && error !== null &&
            (error as Error).name !== "AbortError") {
            transportFailures.add(error);
        }
        throw error;
    }

    if (!response.ok) {
        // A connection can drop after headers. Keep the HTTP status we
        // already received so a rejection is never treated as a lost request.
        const message = await response.text().catch(error => {
            if (rest.signal?.aborted || error?.name === "AbortError") throw error;
            return "";
        });
        const error = new Error(message || "Request failed") as RequestError;
        error.status = response.status;
        if (response.status === 429) {
            const seconds = Number(response.headers.get("Retry-After"));
            if (Number.isSafeInteger(seconds) && seconds > 0) error.retryAfterSeconds = seconds;
        }
        throw error;
    }

    if (response.status === 204) {
        return undefined as T;
    }

    try {
        return (await response.json()) as T;
    } catch (error) {
        // A broken body stream rejects with TypeError. Malformed JSON and
        // intentional cancellation should not prompt a network retry.
        if (!rest.signal?.aborted && error instanceof TypeError) transportFailures.add(error);
        throw error;
    }
}
