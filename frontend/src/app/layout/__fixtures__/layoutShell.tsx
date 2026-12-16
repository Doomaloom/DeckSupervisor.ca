import { render } from "@testing-library/react";
import React from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { vi } from "vitest";
import { CsvImportFlowProvider } from "../../csv-import/CsvImportFlowContext";
import { DayProvider } from "../../providers/DayContext";
import Layout from "../Layout";

// Shared harness for the Layout characterization tests. The real Layout, DayProvider, CsvImportFlowProvider,
// useCurrentSession/Team/Term, serverApi and customRostersApi are used. Only the auth context value, global fetch
// and (in the effects tests) the PDF prefetch boundary are replaced.
// Synthetic data only.

export type AuthValue = {
    accountType: "part_time" | "full_time" | null;
    completeProfile: ReturnType<typeof vi.fn>;
    isGuest: boolean;
    loading: boolean;
    needsProfile: boolean;
    profile: null | {
        id: string;
        email: string;
        first_name: string;
        last_name: string;
        account_type: "part_time" | "full_time";
    };
    signOut: ReturnType<typeof vi.fn>;
    user: null | { id: string; email: string };
    workflowCapabilities: { instructor: boolean; supervisor: boolean };
};

export const authState: { value: AuthValue } = { value: undefined as unknown as AuthValue };
export const mockedUseAuth = () => authState.value;

const caps = { instructor: true, supervisor: true };
const noCaps = { instructor: false, supervisor: false };

export const auth = {
    guest: (): AuthValue => ({
        accountType: null, completeProfile: vi.fn(async () => true), isGuest: true, loading: false, needsProfile: false,
        profile: null, signOut: vi.fn(async () => undefined), user: null, workflowCapabilities: noCaps,
    }),
    loading: (): AuthValue => ({ ...auth.guest(), loading: true }),
    // Signed in, profile not (yet) resolved: user present, profile null, accountType null.
    unresolved: (): AuthValue => ({
        ...auth.guest(), isGuest: false, user: { id: "user-new-1", email: "new.user@example.test" },
    }),
    partTime: (): AuthValue => ({
        ...auth.guest(), accountType: "part_time", isGuest: false, workflowCapabilities: caps,
        user: { id: "user-pt-1", email: "pat.part@example.test" },
        profile: { id: "user-pt-1", email: "pat.part@example.test", first_name: "Pat", last_name: "Parttime", account_type: "part_time" },
    }),
    fullTime: (): AuthValue => ({
        ...auth.guest(), accountType: "full_time", isGuest: false, workflowCapabilities: caps,
        user: { id: "user-ft-1", email: "fran.full@example.test" },
        profile: { id: "user-ft-1", email: "fran.full@example.test", first_name: "Fran", last_name: "Fulltime", account_type: "full_time" },
    }),
    needsProfile: (): AuthValue => ({
        ...auth.guest(), accountType: "part_time", isGuest: false, needsProfile: true, workflowCapabilities: caps,
        user: { id: "user-np-1", email: "nina.nameless@example.test" },
        profile: { id: "user-np-1", email: "nina.nameless@example.test", first_name: "", last_name: "", account_type: "part_time" },
    }),
};

export type FetchCall = { method: string; path: string; body: unknown };
type Responder = (call: FetchCall) => unknown | Promise<unknown>;

/** Replaces global fetch. Unmatched requests answer 404 and are recorded like any other. */
export function installFetch(routes: Record<string, Responder | unknown> = {}) {
    const calls: FetchCall[] = [];
    const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        const call: FetchCall = {
            method: (init?.method ?? "GET").toUpperCase(),
            path,
            body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        };
        calls.push(call);
        const key = Object.keys(routes).find((k) => path === k || path.startsWith(`${k}?`));
        if (!key) return new Response("not found", { status: 404 });
        const route = routes[key];
        const body = typeof route === "function" ? await (route as Responder)(call) : route;
        return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", impl);
    return { calls, impl };
}

function LocationProbe() {
    const location = useLocation();
    return <span data-testid="location">{`${location.pathname}${location.search}`}</span>;
}

export function shell(url: string, children: React.ReactNode = <p>page body</p>) {
    return (
        <MemoryRouter initialEntries={[url]}>
            <DayProvider>
                <CsvImportFlowProvider>
                    <Layout>{children}</Layout>
                </CsvImportFlowProvider>
            </DayProvider>
            <LocationProbe />
        </MemoryRouter>
    );
}

export function renderShell(url: string, value: AuthValue, opts: { strict?: boolean; children?: React.ReactNode } = {}) {
    authState.value = value;
    const tree = shell(url, opts.children);
    const wrap = (node: React.ReactNode) => (opts.strict ? <StrictWrap>{node}</StrictWrap> : node);
    const result = render(wrap(tree) as React.ReactElement);
    return {
        ...result,
        rerenderShell: (next: AuthValue) => {
            authState.value = next;
            result.rerender(wrap(shell(url, opts.children)) as React.ReactElement);
        },
    };
}

function StrictWrap({ children }: { children: React.ReactNode }) {
    return <React.StrictMode>{children}</React.StrictMode>;
}

export const ALL_ROUTE_PATHS = [
    "/", "/requests", "/manage-sessions", "/results", "/device-exports", "/rosters", "/schematic", "/print",
    "/session-planning", "/report-cards", "/staff-notes", "/full-timer-tools", "/account", "/team", "/sign-in",
    "/forgot-password", "/reset-password", "/instructor", "/instructor/my-classes", "/instructor/activity-library",
    "/instructor/lesson-plans", "/instructor/attendance", "/instructor/print",
] as const;
