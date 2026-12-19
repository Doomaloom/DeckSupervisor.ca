import { afterEach, expect, it, vi } from "vitest";
import { saveLessonPlan } from "../serverApi";
import { request, isTransportFailure } from "./request";

afterEach(() => vi.unstubAllGlobals());

it("sends revision metadata with the JSON lesson plan", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ plan: {} }));
    vi.stubGlobal("fetch", fetchMock);
    await saveLessonPlan("s", "c", "1", [], "Level", 7);
    const init = fetchMock.mock.calls[0][1];
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(new Headers(init.headers).get("X-Lesson-Plan-Revision")).toBe("7");
    expect(JSON.parse(init.body)).toEqual({ rows: [], curriculum_level: "Level" });
});

it("accepts mixed case overrides, tuples and Headers", async () => {
    for (const headers of [{ "content-TYPE": "custom" }, [["content-type", "custom"]], new Headers({ "content-type": "custom" })] as HeadersInit[]) {
        const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
        vi.stubGlobal("fetch", fetchMock);
        await request("/test", { headers });
        expect(new Headers(fetchMock.mock.calls[0][1].headers).get("Content-Type")).toBe("custom");
    }
});

it("distinguishes cancellation from network failures", async () => {
    const abort = new DOMException("Aborted", "AbortError");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abort));
    await expect(request("/test")).rejects.toBe(abort);
    expect(isTransportFailure(abort)).toBe(false);
});

it("recognizes interrupted JSON delivery after receiving successful headers", async () => {
    const failure = new TypeError("Load failed");
    const response = Response.json({});
    vi.spyOn(response, "json").mockRejectedValue(failure);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(request("/test")).rejects.toBe(failure);
    expect(isTransportFailure(failure)).toBe(true);
});

it("does not treat invalid JSON or cancelled reads as connection failures", async () => {
    const malformed = new SyntaxError("Unexpected end of JSON input");
    const cancelled = new TypeError("Load failed");
    const response = Response.json({});
    vi.spyOn(response, "json").mockRejectedValueOnce(malformed).mockRejectedValueOnce(cancelled);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(request("/test")).rejects.toBe(malformed);
    await expect(request("/test", { signal: AbortSignal.abort() })).rejects.toBe(cancelled);
    expect(isTransportFailure(malformed)).toBe(false);
    expect(isTransportFailure(cancelled)).toBe(false);
});

it("keeps HTTP status and cancellation when the error body cannot be read", async () => {
    const response = new Response(null, { status: 409 });
    const abort = new DOMException("Aborted", "AbortError");
    vi.spyOn(response, "text").mockRejectedValueOnce(new TypeError("Load failed")).mockRejectedValueOnce(abort);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(request("/test")).rejects.toMatchObject({ status: 409 });
    await expect(request("/test")).rejects.toBe(abort);
});
