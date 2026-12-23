import { afterEach, expect, it, vi } from "vitest";
import { getSetupProgress, updateSetupProgress } from "./setup";

afterEach(() => vi.unstubAllGlobals());

it("updates only the chosen setup fields and can explicitly clear an exception", async () => {
    const fetch = vi.fn(async () => Response.json({ step: null, acceptedRevision: null, dayOneStatus: "pending" }));
    vi.stubGlobal("fetch", fetch);
    const result = await getSetupProgress("session/a");
    expect(result.dayOneStatus).toBe("pending");
    const patch = { acceptedRevision: null };
    await updateSetupProgress("session/a", patch);
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/sessions/session%2Fa/setup", expect.objectContaining({ credentials: "include" }));
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/sessions/session%2Fa/setup", expect.objectContaining({
        method: "PATCH", body: JSON.stringify(patch),
    }));
});
