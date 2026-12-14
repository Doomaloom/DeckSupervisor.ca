import { beforeEach, describe, expect, it, vi } from "vitest";
import { sweepOnIdentityChange } from "../identityCleanup";
import { invalidateShared, onSharedInvalidated, resetSharedReads, sharedEpoch, sharedInFlightCount, sharedKey, sharedRead } from "./accountLoader";

const gate = <T,>() => {
    let release!: (v: T) => void;
    let fail!: (e: unknown) => void;
    const promise = new Promise<T>((a, b) => ((release = a), (fail = b)));
    return { promise, release, fail };
};
const key = sharedKey("user-a", "teams/current");

beforeEach(() => resetSharedReads());

describe("shared account-scoped loader", () => {
    it("joins an identical read in flight: one load, one value for every caller", async () => {
        const g = gate<string>();
        const load = vi.fn(() => g.promise);
        const first = sharedRead(key, load);
        const second = sharedRead(key, load);
        expect(load).toHaveBeenCalledTimes(1);
        g.release("rows");
        await expect(Promise.all([first, second])).resolves.toEqual(["rows", "rows"]);
        expect(sharedInFlightCount()).toBe(0);
    });

    it("keeps nothing after the read settles: a later read loads again", async () => {
        const load = vi.fn(async () => "x");
        await sharedRead(key, load);
        await sharedRead(key, load);
        expect(load).toHaveBeenCalledTimes(2);
    });

    it("a read started from the continuation of a settled read is a new read", async () => {
        const load = vi.fn(async () => "x");
        await sharedRead(key, load).then(() => sharedRead(key, load));
        expect(load).toHaveBeenCalledTimes(2);
    });

    it("fresh never joins, and later readers join the fresh one", async () => {
        const old = gate<string>();
        const fresh = gate<string>();
        const first = sharedRead(key, () => old.promise);
        const second = sharedRead(key, () => fresh.promise, { fresh: true });
        const third = sharedRead(key, () => Promise.resolve("never"));
        old.release("old");
        fresh.release("new");
        await expect(Promise.all([first, second, third])).resolves.toEqual(["old", "new", "new"]);
    });

    it("another account's read is never joined", async () => {
        const g = gate<string>();
        const load = vi.fn(() => g.promise);
        void sharedRead(sharedKey("user-a", "account"), load);
        void sharedRead(sharedKey("user-b", "account"), load);
        expect(load).toHaveBeenCalledTimes(2);
        g.release("x");
    });

    it("an error reaches every caller unchanged and the entry is gone; a synchronous throw becomes a rejection", async () => {
        const g = gate<string>();
        const error = new Error("Queue unavailable");
        const first = sharedRead(key, () => g.promise);
        const second = sharedRead(key, () => g.promise);
        g.fail(error);
        await expect(first).rejects.toBe(error);
        await expect(second).rejects.toBe(error);
        expect(sharedInFlightCount()).toBe(0);
        const boom = new Error("sync");
        await expect(sharedRead(key, () => { throw boom; })).rejects.toBe(boom);
        expect(sharedInFlightCount()).toBe(0);
    });

    it("an identity change empties the map and moves the epoch (through the F3 registry)", () => {
        void sharedRead(key, () => new Promise(() => {}));
        const before = sharedEpoch();
        sweepOnIdentityChange();
        expect(sharedInFlightCount()).toBe(0);
        expect(sharedEpoch()).toBe(before + 1);
        const load = vi.fn(async () => "x");
        void sharedRead(key, load);
        expect(load).toHaveBeenCalledTimes(1);
    });

    it("invalidate drops in-flight reads of that resource only and tells the listeners", () => {
        const never = () => new Promise<string>(() => {});
        void sharedRead(sharedKey("user-a", "teams/details", "t1"), never);
        void sharedRead(sharedKey("user-a", "teams/details", "t2"), never);
        void sharedRead(sharedKey("user-a", "teams/owned"), never);
        void sharedRead(sharedKey("user-b", "teams/details", "t1"), never);
        const seen: string[] = [];
        const stop = onSharedInvalidated((r) => seen.push(r));
        invalidateShared("user-a", "teams/details");
        expect(sharedInFlightCount()).toBe(2);
        expect(seen).toEqual(["teams/details"]);
        stop();
        invalidateShared("user-a", "teams/owned");
        expect(seen).toEqual(["teams/details"]);
    });

    it("a throwing listener does not stop the others", () => {
        const seen: string[] = [];
        const a = onSharedInvalidated(() => { throw new Error("x"); });
        const b = onSharedInvalidated((r) => seen.push(r));
        invalidateShared("user-a", "teams/owned");
        expect(seen).toEqual(["teams/owned"]);
        a();
        b();
    });
});
