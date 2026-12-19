import type { ChannelFactory, ChannelLike } from "./env";

/** Relay explicit invalidations across tabs, including during session verification. */
export const CHANNEL_NAME = "cob-private-workspace";

interface Message {
    readonly v: 1;
    readonly kind: "lock" | "signout";
    readonly tab: string;
    readonly scope: string | null;
}

function parseMessage(data: unknown): Message | null {
    if (typeof data !== "object" || data === null) return null;
    const m = data as Record<string, unknown>;
    if (m.v !== 1 || typeof m.tab !== "string") return null;
    if (m.kind !== "lock" && m.kind !== "signout") return null;
    if (m.scope !== null && typeof m.scope !== "string") return null;
    return m as unknown as Message;
}

export interface LockControllerDeps {
    readonly createChannel: ChannelFactory | null;
    readonly tabId: string;
    readonly onInvalidation: (kind: Message["kind"]) => void;
    readonly onCrossTabUnavailable: () => void;
}

export class LockController {
    private channel: ChannelLike | null = null;

    constructor(private readonly deps: LockControllerDeps) {}

    get crossTab(): boolean {
        return this.channel !== null;
    }

    /** Begin listening (call once, at construction of the workspace). */
    attach(): void {
        if (this.channel) return;
        if (this.deps.createChannel) {
            try {
                this.channel = this.deps.createChannel(CHANNEL_NAME);
                this.channel.onmessage = (event) => this.receive(event.data);
            } catch {
                this.channel = null;
            }
        }
        if (!this.channel) this.deps.onCrossTabUnavailable();
    }

    detach(): void {
        if (this.channel) {
            this.channel.onmessage = null;
            this.channel.close();
            this.channel = null;
        }
    }

    announceLock(): void {
        this.post("lock");
    }

    announceSignOut(): void {
        this.post("signout");
    }

    private post(kind: Message["kind"]): void {
        if (!this.channel) return;
        const message: Message = { v: 1, kind, tab: this.deps.tabId, scope: null };
        try {
            this.channel.postMessage(message);
        } catch {
            /* a closed channel must not break locking */
        }
    }

    private receive(data: unknown): void {
        const message = parseMessage(data);
        if (!message || message.tab === this.deps.tabId) return;
        this.deps.onInvalidation(message.kind);
    }
}
