import { act, render } from "@testing-library/react";
import { Provider } from "react-redux";
import { describe, expect, it } from "vitest";
import { createAppStore } from "../../store";
import { authResolved, identityChanged } from "../../../state/actions";
import { createStoreRecorder } from "../../../test/storeRecorder";
import { deriveWorkflowCapabilities, useCapabilitySync, type WorkflowCapabilities } from "../../../state/api/accounts/accountCapabilities";

function Probe({ flags }: { flags: WorkflowCapabilities }) {
    useCapabilitySync(flags);
    return null;
}
const on = { instructor: true, supervisor: true };
const off = { instructor: false, supervisor: false };
const capabilityActions = (r: ReturnType<typeof createStoreRecorder>) => r.actions.filter((a) => a.type === "auth/capabilitiesChanged");

describe("deriveWorkflowCapabilities (the derivation AuthContext always used)", () => {
    it("uses only confirmed, matching new-schema grants, even with a legacy account type", () => {
        const user = { id: "u" };
        const profile = { id: "u", account_type: "full_time" };
        const caps = { accountId: "u", emailConfirmed: true, staffLinked: false,
            roles: [{ role: "instructor", programId: null, scopes: [] }], designations: [] };
        const instructor = { instructor: true, supervisor: false };
        expect(deriveWorkflowCapabilities(user, profile, caps)).toEqual(instructor);
        expect(deriveWorkflowCapabilities(user, profile, { ...caps, roles: [] })).toEqual(off);
        expect(deriveWorkflowCapabilities(user, profile, { ...caps, emailConfirmed: false })).toEqual(off);
        expect(deriveWorkflowCapabilities({ id: "other" }, profile, caps)).toEqual(off);
        expect(deriveWorkflowCapabilities(user, { id: "other" }, caps)).toEqual(off);
        const designated = (programId: string) => ({ ...caps, designations: [{ programId }] });
        expect(deriveWorkflowCapabilities(user, profile, designated("other"))).toEqual(instructor);
        expect(deriveWorkflowCapabilities(user, profile, designated("00000000-0000-0000-0000-000000005001"))).toEqual(on);
    });

    it("opens both workspaces for a signed-in user with a part-time or full-time profile and nothing else", () => {
        const user = { id: "u" };
        expect(deriveWorkflowCapabilities(user, { account_type: "part_time" })).toEqual(on);
        expect(deriveWorkflowCapabilities(user, { account_type: "full_time" })).toEqual(on);
        expect(deriveWorkflowCapabilities(user, { account_type: "other" })).toEqual(off);
        expect(deriveWorkflowCapabilities(user, null)).toEqual(off);
        expect(deriveWorkflowCapabilities(null, { account_type: "full_time" })).toEqual(off);
    });
});

describe("useCapabilitySync", () => {
    const mount = (flags: WorkflowCapabilities) => {
        const recorder = createStoreRecorder();
        const store = createAppStore(undefined, { extraMiddleware: [recorder.middleware] });
        recorder.attach(store);
        const view = render(<Provider store={store}><Probe flags={flags} /></Provider>);
        return { store, recorder, view, rerender: (next: WorkflowCapabilities) => view.rerender(<Provider store={store}><Probe flags={next} /></Provider>) };
    };

    it("dispatches nothing while the status is unknown or guest, and applies the flags as soon as the user is authenticated", () => {
        const { store, recorder, view } = mount(on);
        expect(capabilityActions(recorder)).toHaveLength(0);
        act(() => void store.dispatch(authResolved("guest")));
        expect(capabilityActions(recorder)).toHaveLength(0);
        act(() => void store.dispatch(identityChanged("authenticated")));
        // a real identity change after the flags were derived: they belong to the previous identity
        expect(capabilityActions(recorder)).toHaveLength(0);
        view.unmount();
        const second = mount(on);
        act(() => void second.store.dispatch(authResolved("authenticated")));
        expect(capabilityActions(second.recorder)).toHaveLength(1);
        expect(second.store.getState().auth.capabilities).toEqual(on);
        // no loop, no repeat
        expect(capabilityActions(second.recorder)).toHaveLength(1);
        second.view.unmount();
    });

    it("after an identity change the flags of the previous identity are not applied again; new flags are", () => {
        const { store, recorder, rerender } = mount(on);
        act(() => void store.dispatch(authResolved("authenticated")));
        expect(store.getState().auth.capabilities).toEqual(on);
        const before = capabilityActions(recorder).length;
        act(() => void store.dispatch(identityChanged("authenticated")));
        // the store cleared them; the provider still holds the old profile for a moment, the hook must not restore them
        expect(store.getState().auth.capabilities).toEqual(off);
        expect(capabilityActions(recorder)).toHaveLength(before);
        // the provider empties its profile, then loads the next account's
        rerender(off);
        expect(store.getState().auth.capabilities).toEqual(off);
        rerender(on);
        expect(store.getState().auth.capabilities).toEqual(on);
        expect(capabilityActions(recorder).every((a) => JSON.stringify(a.payload).length < 60)).toBe(true);
    });

    it("does nothing without a store", () => {
        expect(() => render(<Probe flags={on} />)).not.toThrow();
    });
});
