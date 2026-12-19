import { type ClockGuard, Countdown, Stopwatch } from "./clock";
import type { Clock } from "./clock";
import type { ChannelFactory, ChannelLike, PageEvents } from "./env";
import { IDLE_LOCK_MS, type Countdowns, type LockReason, OFFLINE_LOCK_MS } from "./types";

/**
 * Decides WHEN to lock. It never touches data: the owner supplies `onLock`.
 *
 *  - idle: 10 minutes without real user input signalled through `noteActivity()`. Nothing else
 *    (refresh, polling, reconnect, visibility) is activity.
 *  - offline: 15 continuous minutes without connectivity, shortened to the known end of the
 *    user's permission ("offline at 12:26 with coverage ending 12:30 leaves four minutes").
 *  - whichever comes first; at an exact tie the reason is "idle".
 *  - cross-tab: activity in any tab of the same scope counts for all; a lock or sign-out in any
 *    tab locks all. Where BroadcastChannel is missing each tab judges alone, which can only lock more.
 *
 * Deadlines are evaluated on every timer, page event and data access, so a timer that did not fire
 * (sleep, throttling) cannot leave data readable.
 */
export const CHANNEL_NAME = "cob-private-workspace";
const ACTIVITY_BROADCAST_GAP_MS = 1000;

interface Message {
    readonly v: 1;
    readonly kind: "activity" | "lock" | "signout";
    readonly tab: string;
    readonly scope: string | null;
}

function parseMessage(data: unknown): Message | null {
    if (typeof data !== "object" || data === null) return null;
    const m = data as Record<string, unknown>;
    if (m.v !== 1 || typeof m.tab !== "string") return null;
    if (m.kind !== "activity" && m.kind !== "lock" && m.kind !== "signout") return null;
    if (m.scope !== null && typeof m.scope !== "string") return null;
    return m as unknown as Message;
}

export interface LockControllerDeps {
    readonly guard: ClockGuard;
    readonly clock: Clock;
    readonly page: PageEvents;
    readonly createChannel: ChannelFactory | null;
    readonly tabId: string;
    readonly onLock: (reason: LockReason) => void;
    readonly onCrossTabUnavailable: () => void;
}

export class LockController {
    private active = false;
    private scopeKey: string | null = null;
    private idle: Stopwatch;
    private offline: Stopwatch | null = null;
    private permission: Countdown | null = null;
    private timer: unknown = null;
    private channel: ChannelLike | null = null;
    private lastBroadcast = Number.NEGATIVE_INFINITY;
    private unsubscribePage: (() => void) | null = null;

    constructor(private readonly deps: LockControllerDeps) {
        this.idle = new Stopwatch(deps.guard);
    }

    get crossTab(): boolean {
        return this.channel !== null;
    }

    /** Begin listening (call once, at construction of the workspace). */
    attach(): void {
        if (this.unsubscribePage) return;
        this.unsubscribePage = this.deps.page.subscribe((kind) => {
            // Evaluate with the OLD connectivity state first, so a missed deadline is never forgiven.
            this.check();
            if (kind === "online" || kind === "offline") this.syncConnectivity();
            else if (kind === "visible" || kind === "pageshow" || kind === "resume") this.syncConnectivity();
        });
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
        this.stop();
        this.unsubscribePage?.();
        this.unsubscribePage = null;
        if (this.channel) {
            this.channel.onmessage = null;
            this.channel.close();
            this.channel = null;
        }
    }

    /** Start counting for an unlocked workspace. Resets the idle clock; connectivity is read fresh. */
    start(scopeKey: string | null): void {
        this.active = true;
        this.scopeKey = scopeKey;
        this.idle.reset();
        this.offline = null;
        this.syncConnectivity();
        this.reschedule();
    }

    stop(): void {
        this.active = false;
        this.permission = null;
        this.offline = null;
        this.cancelTimer();
    }

    /** Real user input in this tab (keyboard, pointer, touch). Never call for background work. */
    noteActivity(): void {
        if (!this.active) return;
        if (this.check()) return;
        this.idle.reset();
        this.reschedule();
        const now = this.deps.guard.mono();
        if (now - this.lastBroadcast >= ACTIVITY_BROADCAST_GAP_MS) {
            this.lastBroadcast = now;
            this.post("activity");
        }
    }

    setPermissionDeadline(atWall: number | null): void {
        this.permission = atWall === null ? null : new Countdown(this.deps.guard, atWall - this.deps.guard.wall());
        this.check();
        this.reschedule();
    }

    announceLock(): void {
        this.post("lock");
    }

    announceSignOut(): void {
        this.post("signout");
    }

    countdowns(): Countdowns {
        if (!this.active) return { idleMs: null, offlineMs: null, permissionMs: this.permission ? Math.max(0, this.permission.remaining()) : null };
        return {
            idleMs: Math.max(0, IDLE_LOCK_MS - this.idle.elapsed()),
            offlineMs: this.offlineRemaining(),
            permissionMs: this.permission ? Math.max(0, this.permission.remaining()) : null,
        };
    }

    /** Evaluate deadlines now. Returns true if it locked. */
    check(): boolean {
        if (!this.active) return false;
        if (IDLE_LOCK_MS - this.idle.elapsed() <= 0) return this.fire("idle");
        const offline = this.offlineRemaining();
        if (offline !== null && offline <= 0) return this.fire("offline");
        return false;
    }

    private offlineRemaining(): number | null {
        if (!this.offline) return null;
        const own = OFFLINE_LOCK_MS - this.offline.elapsed();
        const cap = this.permission ? this.permission.remaining() : Number.POSITIVE_INFINITY;
        return Math.max(0, Math.min(own, cap));
    }

    private fire(reason: LockReason): true {
        this.stop();
        this.deps.onLock(reason);
        return true;
    }

    private syncConnectivity(): void {
        if (!this.active) return;
        const online = this.deps.page.isOnline();
        if (online) {
            this.offline = null;
        } else if (!this.offline) {
            this.offline = new Stopwatch(this.deps.guard);
        }
        this.check();
        this.reschedule();
    }

    private reschedule(): void {
        this.cancelTimer();
        if (!this.active) return;
        const candidates = [IDLE_LOCK_MS - this.idle.elapsed()];
        const offline = this.offlineRemaining();
        if (offline !== null) candidates.push(offline);
        const wait = Math.max(0, Math.min(...candidates));
        this.timer = this.deps.clock.setTimeout(() => {
            this.timer = null;
            if (!this.check()) this.reschedule();
        }, wait);
    }

    private cancelTimer(): void {
        if (this.timer !== null) this.deps.clock.clearTimeout(this.timer);
        this.timer = null;
    }

    private post(kind: Message["kind"]): void {
        if (!this.channel) return;
        const message: Message = { v: 1, kind, tab: this.deps.tabId, scope: this.scopeKey };
        try {
            this.channel.postMessage(message);
        } catch {
            /* a closed channel must not break locking */
        }
    }

    private receive(data: unknown): void {
        const message = parseMessage(data);
        if (!message || message.tab === this.deps.tabId) return;
        // Lock and sign-out must invalidate an unlock even while session verification is pending.
        if (!this.active && message.kind === "activity") return;
        if (message.kind === "activity") {
            // Another tab's input counts only for the same scope; evaluate our own deadlines first.
            if (message.scope === this.scopeKey && !this.check()) {
                this.idle.reset();
                this.reschedule();
            }
            return;
        }
        // lock or signout in any tab, whatever its scope: lock more, not less.
        this.fire("remote");
    }
}
