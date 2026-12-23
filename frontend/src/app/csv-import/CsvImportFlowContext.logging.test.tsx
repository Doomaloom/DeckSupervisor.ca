import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getStudentsForDay } from "../../lib/storage/storage";
import { setStorageScope } from "../../lib/storage/storageScope";
import { loadSessions } from "../../lib/storage/sessionStorage";
import type { CsvSessionCandidate } from "../../types/app";
import { CsvImportFlowProvider } from "./CsvImportFlowContext";

const NAME = "ZZMARKER-NAME-71";
const PHONE = "555-0199-MARK";
const EMAIL = "zzmarker-mail-71@example.invalid";
const FILE = "ZZMARKER-roster-file.csv";
const ERR = "ZZMARKER-ERROR-71";
const MARKERS = [NAME, PHONE, EMAIL, FILE, ERR, "ZZMARKER"];

const mocks = vi.hoisted(() => ({
    navigate: vi.fn(),
    options: vi.fn(),
    createSession: vi.fn(),
    auth: { accountType: null as string | null, isGuest: true, user: null as null | { id: string } },
}));

vi.mock("react-router-dom", () => ({ useNavigate: () => mocks.navigate, useLocation: () => ({ key: "home" }) }));
vi.mock("../providers/AuthContext", () => ({ useAuth: () => ({
    ...mocks.auth,
    capabilities: mocks.auth.user ? { accountId: mocks.auth.user.id, emailConfirmed: true } : undefined,
}) }));
vi.mock("../providers/DayContext", () => ({ useDay: () => ({ setSelectedDay: vi.fn() }) }));
vi.mock("../../lib/serverApi", () => ({
    sessionMatchApi: { options: mocks.options },
    sessionsApi: { create: mocks.createSession },
}));
vi.mock("./CsvSessionImportModal", () => ({
    default: (props: {
        candidates: CsvSessionCandidate[];
        error: string;
        onSelectCandidate: (candidate: CsvSessionCandidate) => void;
    }) => (
        <div>
            {props.candidates.map((c) => (
                <button key={c.sessionKey} type="button" onClick={() => props.onSelectCandidate(c)}>
                    import {c.sessionKey}
                </button>
            ))}
            <p role="status">{props.error}</p>
        </div>
    ),
}));

async function uploadAndSelect() {
    const { container } = render(
        <CsvImportFlowProvider>
            <span />
        </CsvImportFlowProvider>,
    );
    fireEvent.change(container.querySelector("input[type=file]") as HTMLInputElement, {
        target: { files: [{ name: FILE, text: async () => [
            "EventID,Day,Time,Schedule,Booked,Name,Facility,Phone,Email",
            `98001,Th,15:30 - 16:00,2026-09-17 to 2026-12-10,1,${NAME},Lakeside Demo Pool,${PHONE},${EMAIL}`,
        ].join("\n") }] },
    });
    return container;
}

const spies = () => (["log", "info", "debug", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));

function serialise(value: unknown, seen = new WeakSet<object>()): string {
    if (typeof value === "string") return value;
    if (value instanceof Error) return `${value.name}:${value.message}:${value.stack ?? ""}:${serialise((value as { cause?: unknown }).cause, seen)}`;
    if (value && typeof value === "object") {
        if (seen.has(value)) return "";
        seen.add(value);
        return Object.entries(value).map(([k, v]) => `${k}=${serialise(v, seen)}`).join("|");
    }
    return String(value);
}

function expectNoMarkers(consoleSpies: ReturnType<typeof spies>) {
    const output = consoleSpies.flatMap((s) => s.mock.calls.map((args) => args.map((a) => serialise(a)).join(" "))).join("\n");
    for (const marker of MARKERS) expect(output).not.toContain(marker);
}

beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    setStorageScope("guest");
    mocks.auth.accountType = null;
    mocks.auth.isGuest = true;
    mocks.auth.user = null;
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unexpected network call"))));
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("logs no filename or student detail on a successful guest import, and still loads the class", async () => {
    const consoleSpies = spies();
    await uploadAndSelect();
    fireEvent.click(await screen.findByRole("button", { name: /^import / }));

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/manage-sessions"));
    const sessions = loadSessions();
    expect(sessions).toHaveLength(1);
    expect(sessions[0].rosterFileName).toBe(FILE);
    const students = getStudentsForDay("Th", sessions[0].id);
    expect(students.map((s) => s.name)).toEqual([NAME]);
    expect(mocks.createSession).not.toHaveBeenCalled();
    expectNoMarkers(consoleSpies);
});

it("sends only schedule fields and does not log a failed account lookup", async () => {
    const consoleSpies = spies();
    mocks.auth.isGuest = false;
    mocks.auth.user = { id: "user-1" };
    mocks.options.mockRejectedValue(new Error([FILE, NAME, PHONE, EMAIL, ERR].join(" ")));
    await uploadAndSelect();
    await waitFor(() => expect(mocks.options).toHaveBeenCalledOnce());
    const request = JSON.stringify(mocks.options.mock.calls);
    for (const marker of MARKERS) expect(request).not.toContain(marker);
    expect(mocks.createSession).not.toHaveBeenCalled();
    expectNoMarkers(consoleSpies);
});

it("never logs the file name or a phone file read error", async () => {
    const consoleSpies = spies();
    const { container } = render(<CsvImportFlowProvider><span /></CsvImportFlowProvider>);
    fireEvent.change(container.querySelector("input[type=file]")!, {
        target: { files: [{ name: FILE, text: async () => { throw new Error(ERR); } }] },
    });
    expect(await screen.findByText(/couldn’t read this file/i)).toBeVisible();
    expect(mocks.options).not.toHaveBeenCalled();
    expectNoMarkers(consoleSpies);
});
