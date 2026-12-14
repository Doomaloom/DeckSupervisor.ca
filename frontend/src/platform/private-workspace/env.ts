import { type Clock, browserClock } from "./clock";

/** Everything the service touches outside its own memory is injected through this interface. */

export interface CryptoLike {
    readonly subtle: SubtleCrypto;
    getRandomValues<T extends ArrayBufferView>(array: T): T;
    randomUUID?(): string;
}

export interface ChannelLike {
    postMessage(message: unknown): void;
    close(): void;
    onmessage: ((event: { data: unknown }) => void) | null;
}
export type ChannelFactory = (name: string) => ChannelLike;

export interface WebLocksLike {
    request<T>(
        name: string,
        options: { mode?: "exclusive" | "shared"; ifAvailable?: boolean },
        callback: (lock: unknown) => Promise<T> | T,
    ): Promise<T>;
}

export type PageEventKind = "online" | "offline" | "visible" | "hidden" | "pageshow" | "resume";

export interface PageEvents {
    isOnline(): boolean;
    isVisible(): boolean;
    subscribe(listener: (kind: PageEventKind) => void): () => void;
}

export interface Environment {
    readonly clock: Clock;
    readonly crypto: CryptoLike | null;
    readonly indexedDB: IDBFactory | null;
    readonly createChannel: ChannelFactory | null;
    readonly locks: WebLocksLike | null;
    readonly page: PageEvents;
}

function safe<T>(read: () => T | undefined | null): T | null {
    try {
        return read() ?? null;
    } catch {
        return null;
    }
}

export function browserPageEvents(): PageEvents {
    const hasWindow = typeof window !== "undefined" && typeof document !== "undefined";
    return {
        isOnline: () => (typeof navigator === "undefined" ? true : navigator.onLine !== false),
        isVisible: () => !hasWindow || document.visibilityState !== "hidden",
        subscribe(listener) {
            if (!hasWindow) return () => {};
            const online = () => listener("online");
            const offline = () => listener("offline");
            const visibility = () => listener(document.visibilityState === "hidden" ? "hidden" : "visible");
            const pageshow = (event: Event) => {
                // A persisted pageshow is a bfcache restore: time may have passed unobserved.
                if ((event as PageTransitionEvent).persisted) listener("pageshow");
            };
            const resume = () => listener("resume");
            window.addEventListener("online", online);
            window.addEventListener("offline", offline);
            document.addEventListener("visibilitychange", visibility);
            window.addEventListener("pageshow", pageshow);
            document.addEventListener("resume", resume);
            return () => {
                window.removeEventListener("online", online);
                window.removeEventListener("offline", offline);
                document.removeEventListener("visibilitychange", visibility);
                window.removeEventListener("pageshow", pageshow);
                document.removeEventListener("resume", resume);
            };
        },
    };
}

/** Bind every dependency to the browser. Anything missing is reported as null, never faked. */
export function browserEnvironment(): Environment {
    const cryptoObject = safe(() => (globalThis.crypto?.subtle ? globalThis.crypto : null));
    const BroadcastChannelCtor = safe(() => globalThis.BroadcastChannel);
    const locks = safe(() => (typeof navigator === "undefined" ? null : navigator.locks));
    return {
        clock: browserClock,
        crypto: cryptoObject as CryptoLike | null,
        indexedDB: safe(() => globalThis.indexedDB),
        createChannel: BroadcastChannelCtor
            ? (name) => new BroadcastChannelCtor(name) as unknown as ChannelLike
            : null,
        locks: locks as unknown as WebLocksLike | null,
        page: browserPageEvents(),
    };
}

export function resolveEnvironment(partial: Partial<Environment> | undefined): Environment {
    const base = browserEnvironment();
    if (!partial) return base;
    // `null` is a meaningful override ("this API is missing"), so only `undefined` falls back.
    return {
        clock: partial.clock ?? base.clock,
        crypto: partial.crypto === undefined ? base.crypto : partial.crypto,
        indexedDB: partial.indexedDB === undefined ? base.indexedDB : partial.indexedDB,
        createChannel: partial.createChannel === undefined ? base.createChannel : partial.createChannel,
        locks: partial.locks === undefined ? base.locks : partial.locks,
        page: partial.page ?? base.page,
    };
}
