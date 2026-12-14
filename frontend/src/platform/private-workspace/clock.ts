/**
 * Time model. Two clocks are combined and the more conservative reading always wins:
 *  - the monotonic clock is immune to wall-clock edits but restarts on reload and may pause in sleep;
 *  - the wall clock survives reload and sleep but can be edited or jump.
 * `ClockGuard` keeps a high-water mark of the wall clock so a rollback never makes anything younger.
 */
export interface Clock {
    monotonicNow(): number;
    wallNow(): number;
    setTimeout(callback: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
}

export const browserClock: Clock = {
    monotonicNow: () => performance.now(),
    wallNow: () => Date.now(),
    setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
    clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Wall-clock disagreement below this is treated as ordinary adjustment, not tampering. */
export const CLOCK_TOLERANCE_MS = 5000;

export interface ClockAnomaly {
    readonly kind: "rollback" | "forward-jump";
    readonly magnitudeMs: number;
}

export class ClockGuard {
    private highWater: number;
    private lastMono: number;
    private lastWall: number;
    private rolledBack = false;

    constructor(
        private readonly clock: Clock,
        private readonly report: (anomaly: ClockAnomaly) => void = () => {},
    ) {
        this.lastMono = clock.monotonicNow();
        this.lastWall = clock.wallNow();
        this.highWater = this.lastWall;
    }

    mono(): number {
        return this.clock.monotonicNow();
    }

    /** Effective wall clock: never moves backwards within this page's life. */
    wall(): number {
        this.observe();
        return this.highWater;
    }

    /** The raw wall clock, for rollback checks against persisted marks. */
    rawWall(): number {
        return this.clock.wallNow();
    }

    highWaterMark(): number {
        return this.highWater;
    }

    mergeHighWater(value: number): void {
        if (Number.isFinite(value) && value > this.highWater) this.highWater = value;
    }

    /** Used after a startup rollback purge: trust the current clock again. */
    resetTo(wall: number): void {
        this.highWater = wall;
        this.lastWall = wall;
        this.rolledBack = false;
    }

    observe(): void {
        const mono = this.clock.monotonicNow();
        const wall = this.clock.wallNow();
        const dMono = mono - this.lastMono;
        const dWall = wall - this.lastWall;
        const wasRolledBack = this.rolledBack;
        if (wall < this.highWater - CLOCK_TOLERANCE_MS) {
            if (!this.rolledBack) {
                this.rolledBack = true;
                this.report({ kind: "rollback", magnitudeMs: this.highWater - wall });
            }
        } else {
            this.rolledBack = false;
            if (!wasRolledBack && dWall - dMono > CLOCK_TOLERANCE_MS) {
                this.report({ kind: "forward-jump", magnitudeMs: dWall - dMono });
            }
        }
        if (wall > this.highWater) this.highWater = wall;
        this.lastMono = mono;
        this.lastWall = wall;
    }
}

/** Elapsed time = the larger of monotonic and wall movement since the last reset. */
export class Stopwatch {
    private mono0 = 0;
    private wall0 = 0;

    constructor(private readonly guard: ClockGuard) {
        this.reset();
    }

    reset(): void {
        this.wall0 = this.guard.wall();
        this.mono0 = this.guard.mono();
    }

    elapsed(): number {
        const dWall = this.guard.wall() - this.wall0;
        const dMono = this.guard.mono() - this.mono0;
        return Math.max(dMono, dWall, 0);
    }
}

/** Remaining time measured conservatively from the moment it was created. Never extended. */
export class Countdown {
    private readonly watch: Stopwatch;

    constructor(
        guard: ClockGuard,
        private readonly remainingAtStart: number,
    ) {
        this.watch = new Stopwatch(guard);
    }

    remaining(): number {
        return this.remainingAtStart - this.watch.elapsed();
    }
}
