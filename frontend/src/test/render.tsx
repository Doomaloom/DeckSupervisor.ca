import React from "react";
import { render, type RenderOptions } from "@testing-library/react";
import { Provider } from "react-redux";
import { type AppStore, createAppStore } from "../app/store";

export type CustomRenderOptions = Omit<RenderOptions, "wrapper"> & {
    /** Use this store instead of a fresh one (for example to keep it across renders or assert on it). */
    store?: AppStore;
};

/**
 * Renders inside a Redux provider with a fresh store per call. The bridge is not started here:
 * tests that exercise it use `StoreProvider` or `startStoreBridge` explicitly, so mocked auth and
 * storage modules in existing tests keep seeing exactly the listeners they register themselves.
 */
export function customRender(
    ui: React.ReactElement,
    options?: CustomRenderOptions,
) {
    const { store = createAppStore(), ...renderOptions } = options ?? {};
    const result = render(ui, {
        ...renderOptions,
        wrapper: ({ children }) => (
            <Provider store={store}>{children}</Provider>
        ),
    });
    return Object.assign(result, { store });
}

export * from "@testing-library/react";
