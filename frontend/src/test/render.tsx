import React from "react";
import { render, type RenderOptions } from "@testing-library/react";
import { Provider } from "react-redux";
import { StoreProvider } from "../app/providers/StoreProvider";
import { type AppStore, createAppStore } from "../app/store";

export type CustomRenderOptions = Omit<RenderOptions, "wrapper"> & {
    /** Use this store instead of a fresh one (for example to keep it across renders or assert on it). */
    store?: AppStore;
    /** Start the real one-way bridge for this render (default false: provider only). */
    bridge?: boolean;
};

/**
 * Renders inside a Redux provider with a fresh store per call. The bridge is off by default, so
 * mocked auth and storage modules in existing tests keep seeing exactly the listeners they register
 * themselves. Pass `bridge: true` to run the real bridge (the same one `main.tsx` uses) for the render.
 */
export function customRender(
    ui: React.ReactElement,
    options?: CustomRenderOptions,
) {
    const { store = createAppStore(), bridge = false, ...renderOptions } = options ?? {};
    const result = render(ui, {
        ...renderOptions,
        wrapper: ({ children }) =>
            bridge
                ? <StoreProvider store={store}>{children}</StoreProvider>
                : <Provider store={store}>{children}</Provider>,
    });
    return Object.assign(result, { store });
}

export * from "@testing-library/react";
