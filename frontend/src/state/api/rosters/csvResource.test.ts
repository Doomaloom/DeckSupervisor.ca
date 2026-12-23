import { describe, expect, it, vi } from "vitest";
import { sweepOnIdentityChange } from "../../identityCleanup";
import type { RootState } from "../../types";
import { currentCsvIdentityEpoch, onCsvIdentitySweep } from "./csvAnalysis";
import { selectCustomRosterGate } from "./customRosters";
import { currentDeviceExportEpoch, onDeviceExportIdentitySweep, selectDeviceExportGate } from "../devices/deviceExport";

const SESS_1 = "00000000-0000-4000-8000-000000000011";

describe("state/api/csvAnalysis", () => {
    it("drops the pending file and advances the identity before the next read", () => {
        const next = vi.fn();
        const unsubscribe = onCsvIdentitySweep(next);
        const before = currentCsvIdentityEpoch();
        sweepOnIdentityChange();
        expect(next).toHaveBeenCalledTimes(1);
        expect(currentCsvIdentityEpoch()).toBe(before + 1);
        unsubscribe();
        sweepOnIdentityChange();
        expect(next).toHaveBeenCalledTimes(1);
    });
});

describe("roster access", () => {
    it("selectCustomRosterGate requires identity resolved, selection loaded, authenticated, and reads selectSessionSelection", () => {
        const stateWith = (overrides: {
            authStatus?: "unresolved" | "guest" | "authenticated";
            generation?: number;
            selectionStatus?: "unloaded" | "loaded";
            sessionId?: string;
            unrepresentable?: boolean;
        }): RootState => ({
            auth: {
                status: overrides.authStatus ?? "unresolved",
                generation: overrides.generation ?? 0,
                capabilities: { instructor: false, supervisor: false },
            },
            selection: {
                status: overrides.selectionStatus ?? "unloaded",
                sessionId: overrides.sessionId ?? "",
                teamId: "",
                termKey: "",
                day: "",
                unrepresentable: {
                    session: overrides.unrepresentable ?? false,
                    team: false,
                    term: false,
                    day: false,
                },
                revisions: { scope: 0, session: 0, team: 0, term: 0 },
            },
            dirty: { instructorDraft: false },
            api: {} as RootState["api"],
        });

        expect(selectCustomRosterGate(stateWith({})).ready).toBe(false);
        expect(selectCustomRosterGate(stateWith({ selectionStatus: "loaded", sessionId: SESS_1 })).ready).toBe(false);
        expect(selectCustomRosterGate(stateWith({ authStatus: "guest", selectionStatus: "loaded", sessionId: SESS_1 }))).toEqual({
            ready: true,
            authenticated: false,
            generation: 0,
            session: { kind: "selected", id: SESS_1 },
        });
        expect(selectCustomRosterGate(stateWith({ authStatus: "authenticated", generation: 1, selectionStatus: "unloaded" }))).toEqual({
            ready: false,
            authenticated: false,
            generation: 1,
            session: { kind: "none" },
        });
        expect(selectCustomRosterGate(stateWith({ authStatus: "authenticated", generation: 1, selectionStatus: "loaded", unrepresentable: true }))).toEqual({
            ready: true,
            authenticated: true,
            generation: 1,
            session: { kind: "unrepresentable" },
        });
    });
});

describe("state/api/deviceExport", () => {
    it("cancels outstanding work when the export identity changes", () => {
        const clear = vi.fn();
        const unsubscribe = onDeviceExportIdentitySweep(clear);
        const start = currentDeviceExportEpoch();
        sweepOnIdentityChange();
        expect(currentDeviceExportEpoch()).toBe(start + 1);
        expect(clear).toHaveBeenCalledOnce();
        unsubscribe();
        sweepOnIdentityChange();
        expect(clear).toHaveBeenCalledOnce();
    });

    it("selectDeviceExportGate mirrors identity and selection readiness", () => {
        const base: RootState = {
            auth: { status: "unresolved", generation: 0, capabilities: { instructor: false, supervisor: false } },
            selection: {
                status: "unloaded",
                sessionId: "",
                teamId: "",
                termKey: "",
                day: "",
                unrepresentable: { session: false, team: false, term: false, day: false },
                revisions: { scope: 0, session: 0, team: 0, term: 0 },
            },
            dirty: { instructorDraft: false },
            api: {} as RootState["api"],
        };
        expect(selectDeviceExportGate(base).ready).toBe(false);
        expect(
            selectDeviceExportGate({
                ...base,
                auth: { ...base.auth, status: "authenticated" },
                selection: { ...base.selection, status: "loaded", sessionId: SESS_1 },
            }),
        ).toEqual({
            ready: true,
            authenticated: true,
            generation: 0,
            session: { kind: "selected", id: SESS_1 },
        });
    });
});
