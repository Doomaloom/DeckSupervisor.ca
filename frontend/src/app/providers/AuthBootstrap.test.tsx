import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "./AuthContext";

function Status() {
    const { loading, isGuest } = useAuth();
    return <p>{!loading && isGuest && "Guest"}</p>;
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it.each(["Unauthorized\n", "No current session"])("boots as a guest on HTTP 401 with %j", async body => {
    const log = vi.spyOn(console, "error");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status: 401 })));
    render(<AuthProvider><Status /></AuthProvider>);
    await screen.findByText("Guest");
    expect(log).not.toHaveBeenCalled();
});
