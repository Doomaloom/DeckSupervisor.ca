import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { InstructorClass, InstructorSession } from "../../../../lib/serverApi";
import { gate, installFakeBackend, jsonResponse } from "../../../../test/fakeBackend";
import { PlanPrintPreview } from "./PlanPrintPreview.component";

const mocks = vi.hoisted(() => ({
    workspace: { accountId: "account", isLocked: false, workspace: {}, onClear: () => () => {} },
    generate: vi.fn(async () => ({ title: "Plan", blob: new Blob(["pdf"]) })),
}));
vi.mock("../../../../app/providers/AuthContext", () => ({
    useAuth: () => ({
        isGuest: false,
        user: { id: "account" },
        capabilities: { accountId: "account" },
        loading: false,
    }),
}));
vi.mock("../../../../app/providers/PrivateWorkspaceContext", () => ({
    usePrivateWorkspace: () => mocks.workspace,
}));
vi.mock("../../../../workflows/swimming/print/lesson-plan/generateLessonPlanPdf", () => ({
    generateCombinedLessonPlanPdf: mocks.generate,
    generateLessonPlanPdf: vi.fn(),
}));

vi.mock("../../../../shared/rosters/privateRoster", () => ({
    loadRostersFromWorkspace: async () => null,
}));
vi.mock("../../../../workflows/swimming/print/attendance/buildSkillMarkingDocument", () => ({
    buildCombinedSkillMarkingDocument: () =>
        new DOMParser().parseFromString("<p>Marking sheets</p>", "text/html"),
}));

const endpoint = "POST /api/instructor/sessions/session/plans/read";
const week = "2026-10-05";
const props = {
    session: { id: "session", session_day: "Mo", weeks: [week] } as InstructorSession,
    courses: [{ id: "one", code: "A", level: "Splash 1" } as InstructorClass],
    week,
    combined: true,
};
const saved = {
    plans: [{ class_id: "one", session_id: "session", week, revision: 1, rows: [] }],
    rosters: [],
};
const title = "Lesson plan PDF preview";

function device(pdfViewerEnabled: boolean | undefined, narrow: boolean) {
    const media = Object.assign(new EventTarget(), { matches: narrow });
    vi.stubGlobal(
        "matchMedia",
        vi.fn(() => media),
    );
    vi.stubGlobal("navigator", { pdfViewerEnabled });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    return {
        added: vi.spyOn(media, "addEventListener"),
        removed: vi.spyOn(media, "removeEventListener"),
        resize(matches: boolean) {
            act(() => {
                media.matches = matches;
                media.dispatchEvent(new Event("change"));
            });
        },
    };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

it("uses the latest width on load and switches a single PDF between the frame and phone link", async () => {
    const viewport = device(false, false);
    const pending = gate<Response>();
    const backend = installFakeBackend();
    backend.route(endpoint, () => pending.promise);
    const { unmount } = render(<PlanPrintPreview {...props} />);
    await waitFor(() => expect(backend.calls).toHaveLength(1));
    viewport.resize(true);
    expect(screen.getByText("Loading preview...")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Open PDF" })).toBeNull();

    await act(async () => { pending.release(jsonResponse(saved)); });
    expect(await screen.findByRole("link", { name: "Open PDF" })).toHaveAttribute("href", "blob:preview");
    expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 1023.98px)");
    expect(screen.queryByTitle(title)).toBeNull();
    // The first paint can precede React's subscription to media changes.
    await waitFor(() => expect(viewport.added).toHaveBeenCalledWith("change", expect.any(Function)));
    viewport.resize(false);
    expect(await screen.findByTitle(title)).toHaveAttribute("src", "blob:preview");
    expect(screen.queryByRole("link", { name: "Open PDF" })).toBeNull();
    viewport.resize(true);
    expect(await screen.findByRole("link", { name: "Open PDF" })).toHaveAttribute("href", "blob:preview");
    expect(backend.calls).toHaveLength(1);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    unmount();
    expect(viewport.removed).toHaveBeenCalledWith("change", expect.any(Function));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
});

it.each([true, undefined])("keeps the document inline when pdfViewerEnabled is %s", async (capability) => {
    const viewport = device(capability, true);
    const backend = installFakeBackend();
    backend.route(endpoint, () => jsonResponse(saved));
    render(<PlanPrintPreview {...props} />);
    const pdf = await screen.findByTitle(title);
    viewport.resize(false);
    viewport.resize(true);
    expect(screen.getByTitle(title)).toBe(pdf);
    expect(screen.queryByRole("link", { name: "Open PDF" })).toBeNull();
    expect(backend.calls).toHaveLength(1);
});

it("keeps HTML marking sheets inline on a phone without a PDF viewer", async () => {
    const viewport = device(false, true);
    const backend = installFakeBackend();
    backend.route(endpoint, () =>
        jsonResponse({
            ...saved,
            rosters: [{ class_id: "one", revision: 0, enrolmentIds: [] }],
        }),
    );
    render(<PlanPrintPreview {...props} marking />);
    const frame = await screen.findByTitle("Skill marking sheet preview");
    expect(frame.getAttribute("srcdoc")).toContain("Marking sheets");
    viewport.resize(false);
    viewport.resize(true);
    expect(screen.getByTitle("Skill marking sheet preview")).toBe(frame);
    expect(screen.queryByRole("link", { name: "Open PDF" })).toBeNull();
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(backend.calls).toHaveLength(1);
});
