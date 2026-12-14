import type { ChannelLike, PageEventKind, PageEvents, WebLocksLike } from "../env";

/** BroadcastChannel hub shared by tabs of one fake browser. Messages are structured-cloned and delivered later. */
export class FakeBroadcastHub {
    private readonly channels = new Map<string, Set<FakeChannel>>();
    readonly sent: unknown[] = [];

    factory(): (name: string) => ChannelLike {
        return (name) => new FakeChannel(this, name);
    }

    join(name: string, channel: FakeChannel): void {
        const set = this.channels.get(name) ?? new Set();
        set.add(channel);
        this.channels.set(name, set);
    }
    leave(name: string, channel: FakeChannel): void {
        this.channels.get(name)?.delete(channel);
    }
    deliver(name: string, from: FakeChannel, data: unknown): void {
        const copy = structuredClone(data);
        this.sent.push(copy);
        for (const peer of this.channels.get(name) ?? []) {
            if (peer === from) continue;
            queueMicrotask(() => peer.onmessage?.({ data: structuredClone(copy) }));
        }
    }
}

class FakeChannel implements ChannelLike {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    private closed = false;
    constructor(
        private readonly hub: FakeBroadcastHub,
        private readonly name: string,
    ) {
        hub.join(name, this);
    }
    postMessage(message: unknown): void {
        if (this.closed) throw new Error("closed");
        this.hub.deliver(this.name, this, message);
    }
    close(): void {
        this.closed = true;
        this.hub.leave(this.name, this);
    }
}

/** Web Locks with exclusive and shared queues, shared by tabs. Records the highest concurrency seen. */
export class FakeLocks implements WebLocksLike {
    private readonly held = new Map<string, { exclusive: boolean; count: number }>();
    private readonly waiters = new Map<string, Array<() => void>>();
    maxConcurrentExclusive = 0;

    isHeld(name: string): boolean {
        return this.held.has(name);
    }
    requests: string[] = [];

    async request<T>(
        name: string,
        options: { mode?: "exclusive" | "shared"; ifAvailable?: boolean },
        callback: (lock: unknown) => Promise<T> | T,
    ): Promise<T> {
        const exclusive = (options.mode ?? "exclusive") === "exclusive";
        this.requests.push(name);
        for (;;) {
            const state = this.held.get(name);
            if (!state || (!exclusive && !state.exclusive)) break;
            if (options.ifAvailable) return await callback(null);
            await new Promise<void>((resolve) => {
                const list = this.waiters.get(name) ?? [];
                list.push(resolve);
                this.waiters.set(name, list);
            });
        }
        const state = this.held.get(name) ?? { exclusive, count: 0 };
        state.count++;
        this.held.set(name, state);
        if (exclusive) this.maxConcurrentExclusive = Math.max(this.maxConcurrentExclusive, state.count);
        try {
            return await callback({ name });
        } finally {
            state.count--;
            if (state.count === 0) this.held.delete(name);
            for (const wake of this.waiters.get(name)?.splice(0) ?? []) wake();
        }
    }
}

/** Online, visibility and resume signals for one tab. */
export class FakePage implements PageEvents {
    online = true;
    visible = true;
    private readonly listeners = new Set<(kind: PageEventKind) => void>();

    isOnline(): boolean {
        return this.online;
    }
    isVisible(): boolean {
        return this.visible;
    }
    subscribe(listener: (kind: PageEventKind) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    emit(kind: PageEventKind): void {
        if (kind === "online") this.online = true;
        if (kind === "offline") this.online = false;
        if (kind === "visible") this.visible = true;
        if (kind === "hidden") this.visible = false;
        for (const l of [...this.listeners]) l(kind);
    }
    goOffline(): void {
        this.emit("offline");
    }
    goOnline(): void {
        this.emit("online");
    }
}
