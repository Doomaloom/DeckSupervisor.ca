import React, { useLayoutEffect } from "react";
import { Provider } from "react-redux";
import { startStoreBridge } from "../../state/bridge/storeBridge";
import type { AppStore } from "../store";

/**
 * Puts the store above the existing providers and runs the one-way bridge for it. The bridge
 * starts in a layout effect so it listens before any passive effect (the auth bootstrap) runs.
 * `bridge={false}` is for tests that only need the provider.
 */
export function StoreProvider(
    { store, bridge = true, children }: {
        store: AppStore;
        bridge?: boolean;
        children: React.ReactNode;
    },
) {
    useLayoutEffect(() => {
        if (!bridge) return;
        const handle = startStoreBridge(store);
        return handle.stop;
    }, [store, bridge]);
    return <Provider store={store}>{children}</Provider>;
}
