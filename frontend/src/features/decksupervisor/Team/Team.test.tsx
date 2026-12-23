import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TeamPage from "./Team.component";

const useAuth = vi.hoisted(() => vi.fn());
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth }));

beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
    vi.unstubAllGlobals();
});

it("keeps the team page sign-in prompt for guests without reading team data", () => {
    useAuth.mockReturnValue({ user: null, isGuest: true });
    const view = render(<MemoryRouter><TeamPage /></MemoryRouter>);
    expect(view.container.querySelector("#team-page")).toHaveAttribute("data-component", "team-page");
    expect(screen.getByText("Sign in to manage teams")).toBeVisible();
    expect(screen.getByRole("link", { name: "Go to Sign In" })).toHaveAttribute("href", "/sign-in");
    expect(fetch).not.toHaveBeenCalled();
});

it("waits for authentication and rejects another account’s permissions before requesting teams", () => {
    useAuth.mockReturnValue({ loading: true });
    const view = render(<MemoryRouter><TeamPage /></MemoryRouter>);
    expect(screen.getByRole("status")).toHaveTextContent("Loading teams");
    useAuth.mockReturnValue({ user: { id: "current" }, capabilities: { accountId: "previous" } });
    view.rerender(<MemoryRouter><TeamPage /></MemoryRouter>);
    expect(screen.getByRole("status")).toHaveTextContent("Teams are unavailable for this account.");
    expect(fetch).not.toHaveBeenCalled();
});
