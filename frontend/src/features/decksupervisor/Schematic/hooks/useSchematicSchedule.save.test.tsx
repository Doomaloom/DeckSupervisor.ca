import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useSchematicSchedule } from "./useSchematicSchedule";

const mocks = vi.hoisted(() => ({
    courses: [{
        code: "A", level: "Swimmer 1", startTime: "09:00", endTime: "09:30",
        startMinutes: 540, endMinutes: 570, runningTime: 30, studentCount: 2,
    }],
    current: {
        access: { mode: "guest" }, sessionId: "s1", loading: false,
        session: { id: "s1", instructors: [{ id: "i1", name: "Synthetic Instructor" }] },
    },
    showAppNotice: vi.fn(),
    getScheduleForDay: vi.fn(() => null),
    setScheduleForDay: vi.fn(),
    invalidate: vi.fn(async () => {}),
    prefetch: vi.fn(),
}));

vi.mock("../../../../app/hooks/useCurrentSession", () => ({ useCurrentSession: () => mocks.current }));
vi.mock("../utils/courses", () => ({ buildCourses: () => mocks.courses }));
vi.mock("../../../../lib/browser/appNotice", () => ({ showAppNotice: mocks.showAppNotice }));
vi.mock("../../../../lib/cache/printPdfCache", () => ({ invalidateCachedSchematicPdfs: mocks.invalidate }));
vi.mock("../../Print/services/printCachePrefetch", () => ({ prefetchSchematicPdfs: mocks.prefetch }));
vi.mock("../../../../lib/storage/storage", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getScheduleForDay: mocks.getScheduleForDay,
    setScheduleForDay: mocks.setScheduleForDay,
}));

beforeEach(() => {
    vi.clearAllMocks();
    mocks.current.access.mode = "guest";
});

it("defers the local layout until a print option needs the preview", () => {
    const { rerender } = renderHook(({ enabled }) => useSchematicSchedule("Mo", enabled), {
        initialProps: { enabled: false },
    });
    expect(mocks.getScheduleForDay).not.toHaveBeenCalled();
    rerender({ enabled: true });
    expect(mocks.getScheduleForDay).toHaveBeenCalledWith("Mo");
});

it("reports unsaved board changes until the schedule is saved", async () => {
    const { result } = renderHook(() => useSchematicSchedule("Mo"));
    expect(result.current.hasUnsavedChanges).toBe(false);
    act(() => result.current.board.onAddColumn?.());
    expect(result.current.hasUnsavedChanges).toBe(true);
    await act(() => result.current.handleSaveSchedule());
    expect(result.current.hasUnsavedChanges).toBe(false);
    expect(mocks.showAppNotice).toHaveBeenLastCalledWith("Schedule saved successfully!", "success");
});

it("blocks repeat saves and edits while the saved day's print cache is being invalidated", async () => {
    let finishSave!: () => void;
    mocks.invalidate.mockImplementationOnce(() => new Promise<void>(resolve => { finishSave = resolve; }));
    const { result } = renderHook(() => useSchematicSchedule("Mo"));
    act(() => result.current.board.onAddColumn?.());
    const columnCount = result.current.columns.length;
    let saving!: Promise<void>;
    act(() => { saving = result.current.handleSaveSchedule(); });
    expect(result.current.isSaving).toBe(true);
    await act(() => result.current.handleSaveSchedule());
    act(() => result.current.board.onCourseDragStart(mocks.courses[0], 0));
    act(() => result.current.board.onAddColumn?.());
    expect(result.current.board.draggedCourseCodes).toEqual([]);
    expect(result.current.columns).toHaveLength(columnCount);
    expect(mocks.showAppNotice).toHaveBeenCalledWith("Please wait for the schedule to finish saving.", "info");
    expect(mocks.prefetch).not.toHaveBeenCalled();

    await act(async () => {
        finishSave();
        await saving;
    });
    expect(mocks.setScheduleForDay).toHaveBeenCalledTimes(1);
    expect(mocks.invalidate).toHaveBeenCalledWith("s1", "Mo");
    expect(mocks.prefetch).toHaveBeenCalledTimes(1);
    expect(result.current.isSaving).toBe(false);
    expect(result.current.hasUnsavedChanges).toBe(false);
    expect(result.current.columns).toHaveLength(columnCount);
});

it.each(["none", "responsible", "linked"])("keeps the local layout unavailable with %s access", async mode => {
    mocks.current.access.mode = mode;
    const { result } = renderHook(() => useSchematicSchedule("Mo"));
    expect(result.current.board.readOnly).toBe(true);
    expect(result.current.board.onAddColumn).toBeUndefined();
    await act(() => result.current.handleSaveSchedule());
    expect(mocks.showAppNotice).toHaveBeenCalledWith(
        "No session is loaded, so the schedule was not saved. Reload the page and try again.", "error",
    );
    expect(mocks.getScheduleForDay).not.toHaveBeenCalled();
    expect(mocks.setScheduleForDay).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
});
