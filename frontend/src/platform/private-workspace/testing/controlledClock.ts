import type { Clock } from "../clock";

/** Let queued promise callbacks (fake IndexedDB, channels, locks) run. */
export async function flush(rounds = 40): Promise<void> {
    for (let i = 0; i < rounds; i++) await Promise.resolve();
}

interface Timer {
    readonly id: number;
    readonly at: number;
    readonly run: () => void;
}

/**
 * A clock the test drives. `advance` moves both clocks and runs timers in order. `jumpWall`
 * edits only the wall clock. `sleep` moves the wall clock (and optionally not the monotonic one)
 * WITHOUT running timers, like a suspended machine: timers are late until `runDue`.
 */
export class ControlledClock implements Clock {
    mono = 5_000;
    wall: number;
    private timers: Timer[] = [];
    private nextId = 1;

    constructor(startWall = Date.UTC(2026, 11, 14, 12, 0, 0)) {
        this.wall = startWall;
    }

    monotonicNow(): number {
        return this.mono;
    }
    wallNow(): number {
        return this.wall;
    }
    setTimeout(callback: () => void, ms: number): unknown {
        const timer = { id: this.nextId++, at: this.mono + Math.max(0, ms), run: callback };
        this.timers.push(timer);
        return timer.id;
    }
    clearTimeout(handle: unknown): void {
        this.timers = this.timers.filter((t) => t.id !== handle);
    }

    get pendingTimers(): number {
        return this.timers.length;
    }

    async advance(ms: number): Promise<void> {
        const target = this.mono + ms;
        for (;;) {
            const due = this.timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
            if (!due) break;
            this.timers = this.timers.filter((t) => t !== due);
            const step = Math.max(0, due.at - this.mono);
            this.mono += step;
            this.wall += step;
            due.run();
            await flush();
        }
        const rest = target - this.mono;
        this.mono += rest;
        this.wall += rest;
        await flush();
    }

    jumpWall(ms: number): void {
        this.wall += ms;
    }

    /** Suspended machine: wall time passes, monotonic time does not (worst case), no timer runs. */
    sleep(ms: number, monotonicToo = false): void {
        this.wall += ms;
        if (monotonicToo) this.mono += ms;
    }

    async runDue(): Promise<void> {
        for (;;) {
            const due = this.timers.filter((t) => t.at <= this.mono).sort((a, b) => a.at - b.at)[0];
            if (!due) break;
            this.timers = this.timers.filter((t) => t !== due);
            due.run();
            await flush();
        }
    }
}
