import { describe, expect, it } from "vitest";
import { baseApi } from "../../../state/api/baseApi";
import { authResolved, identityChanged } from "../../../state/actions";
import { sessionSelected } from "../../../state/slices/selectionSlice";
import { createAppStore } from "../../store";

describe("baseApi with injected endpoints", () => {
    const probe = baseApi.injectEndpoints({
        endpoints: (build) => ({
            probe: build.query<{ ok: true }, { id: string }>({
                queryFn: async () => ({ data: { ok: true as const } }),
            }),
            slow: build.query<{ ok: true }, void>({
                queryFn: (_arg, api) =>
                    new Promise((resolve) => {
                        api.signal.addEventListener("abort", () => resolve({ error: { code: "aborted" } }));
                    }),
            }),
        }),
    });

    it("accepts injected endpoints and keeps results in memory only", async () => {
        const store = createAppStore();
        await store.dispatch(probe.endpoints.probe.initiate({ id: "00000000-0000-4000-8000-0000000000a1" }));
        expect(Object.keys(store.getState().api.queries)).toEqual(['probe({"id":"00000000-0000-4000-8000-0000000000a1"})']);
        expect(store.getState().api.queries['probe({"id":"00000000-0000-4000-8000-0000000000a1"})']?.data).toEqual({ ok: true });
    });

    it("resets the API slice on a real identity change and aborts in-flight reads", async () => {
        const store = createAppStore();
        store.dispatch(authResolved("authenticated"));
        await store.dispatch(probe.endpoints.probe.initiate({ id: "00000000-0000-4000-8000-0000000000a1" }));
        const pending = store.dispatch(probe.endpoints.slow.initiate());
        expect(Object.keys(store.getState().api.queries)).toHaveLength(2);
        store.dispatch(identityChanged("guest"));
        expect(store.getState().api.queries).toEqual({});
        const result = await pending;
        expect(result.data).toBeUndefined();
    });

    it("does not reset the API slice for the first answer or for other actions", async () => {
        const store = createAppStore();
        await store.dispatch(probe.endpoints.probe.initiate({ id: "00000000-0000-4000-8000-0000000000a1" }));
        store.dispatch(authResolved("guest"));
        store.dispatch(sessionSelected("00000000-0000-4000-8000-0000000000a2"));
        expect(Object.keys(store.getState().api.queries)).toHaveLength(1);
    });
});
