import { vi } from "vitest";

export type FakeRequest = { method: string; path: string; body: unknown };
type Handler = (request: FakeRequest) => Response | Promise<Response>;

export function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

export function textResponse(text: string, status: number) {
    return new Response(text, { status });
}

export type Gate<T> = {
    promise: Promise<T>;
    release: (value: T) => void;
    fail: (reason: unknown) => void;
};

export function gate<T>(): Gate<T> {
    let release!: (value: T) => void;
    let fail!: (reason: unknown) => void;
    const promise = new Promise<T>((resolve, reject) => {
        release = resolve;
        fail = reject;
    });
    return { promise, release, fail };
}

/**
 * Replaces global `fetch` with a router keyed by "METHOD /path". A key may hold a queue of
 * handlers (consumed in order, the last one stays) so a test can answer the first read of a path
 * differently from the second, or hold a response back until it releases a gate.
 * Synthetic data only. Unrouted requests answer 404.
 */
export function installFakeBackend() {
    const calls: FakeRequest[] = [];
    const routes = new Map<string, Handler[]>();
    let fallback: ((request: FakeRequest) => Response | undefined | Promise<Response | undefined>) | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const method = (init?.method ?? "GET").toUpperCase();
        const path = typeof input === "string" ? input : input.toString();
        let body: unknown = undefined;
        if (typeof init?.body === "string") {
            try {
                body = JSON.parse(init.body);
            } catch {
                body = init.body;
            }
        }
        const request = { method, path, body };
        calls.push(request);
        const queue = routes.get(`${method} ${path}`);
        if (!queue) return (await fallback?.(request)) ?? textResponse("not found", 404);
        const handler = queue.length > 1 ? queue.shift()! : queue[0];
        return handler(request);
    });
    vi.stubGlobal("fetch", fetchMock);
    return {
        calls,
        fetchMock,
        /** Adds handlers for "METHOD /path"; several arguments make a queue. */
        route(key: string, ...handlers: Handler[]) {
            routes.set(key, handlers);
        },
        /** Answers requests no exact route matches. Return undefined to fall through to 404. */
        setFallback(handler: NonNullable<typeof fallback>) {
            fallback = handler;
        },
        callsTo: (key: string) =>
            calls.filter((c) => `${c.method} ${c.path}` === key),
    };
}
