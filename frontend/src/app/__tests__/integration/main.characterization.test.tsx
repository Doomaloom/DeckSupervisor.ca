import React, { Children, isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Characterization tests: pin CURRENT composition of the application root in main.tsx by importing it
// with react-dom/client mocked and inspecting the element tree handed to root.render().

const mocks = vi.hoisted(() => ({
    createRoot: vi.fn(),
    render: vi.fn(),
    recovery: vi.fn(),
    order: [] as string[],
}));
vi.mock("react-dom/client", () => ({ createRoot: mocks.createRoot }));
vi.mock("../../App", () => ({ default: function App() { return null; } }));
vi.mock("../../providers/AuthContext", () => ({ AuthProvider: function AuthProvider() { return null; } }));
vi.mock("../../providers/PrivateWorkspaceContext", () => ({ PrivateWorkspaceProvider: function PrivateWorkspaceProvider() { return null; } }));
vi.mock("../../providers/DayContext", () => ({ DayProvider: function DayProvider() { return null; } }));
vi.mock("../../../lib/browser/recoverStaleDeployment", () => ({ registerStaleDeploymentRecovery: mocks.recovery }));

const nameOf = (el: ReactElement) => (typeof el.type === "string" ? el.type : (el.type as { name?: string }).name ?? String(el.type));
function treeNames(el: ReactElement): string[] {
    const children = Children.toArray((el.props as { children?: React.ReactNode }).children).filter(isValidElement);
    return [nameOf(el), ...children.flatMap(child => treeNames(child as ReactElement))];
}

beforeEach(() => {
    vi.resetModules();
    mocks.createRoot.mockReset().mockReturnValue({ render: mocks.render });
    mocks.render.mockReset();
    mocks.recovery.mockReset().mockImplementation(() => mocks.order.push("recovery"));
    mocks.order.length = 0;
    document.body.innerHTML = '<div id="root"></div>';
});
afterEach(() => {
    document.body.innerHTML = "";
});

describe("application root (main.tsx)", () => {
    // B1/X1 (D5, D29–D31): PrivateWorkspaceProvider wraps DayProvider inside AuthProvider.
    it("mounts export recovery and DayProvider > App under the authenticated private workspace", async () => {
        await import("../../main");
        expect(mocks.createRoot).toHaveBeenCalledTimes(1);
        expect(mocks.createRoot).toHaveBeenCalledWith(document.getElementById("root"));
        expect(mocks.render).toHaveBeenCalledTimes(1);
        const tree = mocks.render.mock.calls[0][0] as ReactElement;
        expect(tree.type).toBe(React.StrictMode);
        expect(treeNames(tree).slice(1)).toEqual(["StoreProvider", "AuthProvider", "PrivateWorkspaceProvider", "ExportRegistryLifecycle", "DayProvider", "App"]);
    });

    it("registers stale-deployment recovery before creating the root", async () => {
        mocks.createRoot.mockImplementation(() => {
            mocks.order.push("createRoot");
            return { render: mocks.render };
        });
        await import("../../main");
        expect(mocks.order).toEqual(["recovery", "createRoot"]);
    });

    it("throws 'Root container not found' when #root is missing, before rendering", async () => {
        document.body.innerHTML = "";
        await expect(import("../../main")).rejects.toThrow("Root container not found");
        expect(mocks.createRoot).not.toHaveBeenCalled();
        expect(mocks.recovery).toHaveBeenCalledTimes(1);
    });
});
