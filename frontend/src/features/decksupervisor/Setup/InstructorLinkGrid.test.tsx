import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sessionsApi } from "../../../lib/serverApi";
import InstructorLinkGrid from "./InstructorLinkGrid";

const account = { id: "1", display_name: "Avery Lee", detail: "Pool A" };
const onLink = vi.fn();
const props = {
    lookup: { userId: "u", byName: true }, names: ["Avery Lee", "Jo Wu"], links: [null, null],
    onLink, disabled: false, renderField: (i: number) => <input aria-label={`Instructor ${i + 1}`} />,
};
const search = vi.spyOn(sessionsApi, "instructorMatches");
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(400); });
beforeEach(() => {
    vi.useFakeTimers();
    search.mockResolvedValue({ accounts: [account] });
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    search.mockReset();
    onLink.mockClear();
});

it("batches names, never selects implicitly, and disables accounts used by another slot", async () => {
    const names = ["Avery Lee", "Avery Lee", "Jo Wu"];
    const { rerender } = render(<InstructorLinkGrid {...props} names={names} />);
    expect(search).not.toHaveBeenCalled();
    await tick();
    expect(search).toHaveBeenCalledWith({ names: ["avery lee", "jo wu"] }, expect.any(AbortSignal));
    expect(onLink).not.toHaveBeenCalled();
    const link = "Link Pool A for Avery Lee, instructor 1";
    const first = screen.getByRole("button", { name: link });
    expect(screen.getByRole("button", { name: "Link Pool A for Avery Lee, instructor 2" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Search other accounts for Avery Lee, instructor 2" })).toBeEnabled();
    first.focus();
    fireEvent.click(first);
    expect(onLink).toHaveBeenCalledWith(0, account);
    rerender(<InstructorLinkGrid {...props} names={names} links={[account, null, null]} />);
    expect(screen.getByRole("button", { name: "Already linked Pool A for Avery Lee, instructor 2" })).toBeDisabled();
    const unlink = screen.getByRole("button", { name: "Unlink Avery Lee, instructor 1" });
    expect(unlink).toHaveFocus();
    fireEvent.click(unlink);
    expect(onLink).toHaveBeenLastCalledWith(0, null);
    rerender(<InstructorLinkGrid {...props} names={names} />);
    expect(screen.getByRole("button", { name: link })).toHaveFocus();
    expect(search).toHaveBeenCalledTimes(1);
});

it("keeps completed and in-flight names while fetching only new normalized names", async () => {
    let finish!: () => void;
    search.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ accounts: [account] }); }));
    search.mockResolvedValue({ accounts: [] });
    const { rerender } = render(<InstructorLinkGrid {...props} />);
    await tick();
    const names = ["  AVERY   Lee ", "Jo Wu", "Pat"];
    rerender(<InstructorLinkGrid {...props} names={names} />);
    await tick();
    expect(search.mock.calls[0][1].aborted).toBe(false);
    await act(async () => finish());
    expect(screen.getByText("Link Pool A")).toBeInTheDocument();
    expect(screen.getAllByText("No match")).toHaveLength(1);
    await tick();
    expect(search).toHaveBeenLastCalledWith({ names: ["pat"] }, expect.any(AbortSignal));
    expect(screen.getAllByText("No match")).toHaveLength(2);
    rerender(<InstructorLinkGrid {...props} names={["Avery Lee", "Jamie", "Pat"]} />);
    expect(screen.getByText("Link Pool A")).toBeInTheDocument();
    expect(screen.getAllByText("No match")).toHaveLength(1);
    await tick();
    expect(search).toHaveBeenLastCalledWith({ names: ["jamie"] }, expect.any(AbortSignal));
    expect(search).toHaveBeenCalledTimes(3);
});

it("keeps earlier suggestions through a rate limit and retries once the pause ends", async () => {
    const lookup = { userId: "paused", byName: true };
    const { rerender } = render(<InstructorLinkGrid {...props} lookup={lookup} />);
    await tick();
    search.mockRejectedValueOnce({ status: 429, retryAfterSeconds: 1 }).mockResolvedValueOnce({ accounts: [] });
    rerender(<InstructorLinkGrid {...props} names={["Avery Lee", "Pat"]} lookup={lookup} />);
    await tick();
    expect(screen.getByRole("status")).toHaveTextContent("Try again in 1 second");
    expect(screen.getByText("Link Pool A")).toBeInTheDocument();
    await tick();
    expect(search).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(search).toHaveBeenCalledTimes(3);
    expect(search).toHaveBeenLastCalledWith({ names: ["pat"] }, expect.any(AbortSignal));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("No match")).toBeInTheDocument();
});

it("discards suggestions when the viewer, search preference or draft changes", async () => {
    const { rerender } = render(<InstructorLinkGrid {...props} />);
    await tick();
    const lookup = { userId: "other", byName: true };
    rerender(<InstructorLinkGrid {...props} lookup={lookup} />);
    expect(screen.queryByText("Link Pool A")).toBeNull();
    await tick();
    expect(screen.getByText("Link Pool A")).toBeInTheDocument();
    rerender(<InstructorLinkGrid {...props} lookup={{ ...lookup, byName: false }} />);
    await tick();
    expect(screen.queryByText("Link Pool A")).toBeNull();
    expect(search).toHaveBeenCalledTimes(2);
    rerender(<InstructorLinkGrid {...props} lookup={lookup} />);
    await tick();
    expect(search).toHaveBeenCalledTimes(3);
    rerender(<InstructorLinkGrid key="another-draft" {...props} lookup={lookup} />);
    expect(screen.queryByText("Link Pool A")).toBeNull();
});

it("reuses ambiguous exact matches in the picker and rejects late results for other searches", async () => {
    search.mockResolvedValueOnce({ accounts: [account, { ...account, id: null }] });
    let finish!: () => void;
    search.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ accounts: [account] }); }));
    search.mockResolvedValueOnce({ accounts: [{ ...account, id: "2", display_name: "Jane Doe" }] });
    const { rerender } = render(<InstructorLinkGrid {...props} />);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Choose account for Avery Lee" }));
    expect(screen.getByRole("button", { name: "Link Avery Lee Pool A" })).toBeInTheDocument();
    await tick();
    expect(search).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Name or exact email"), { target: { value: "Ave" } });
    await tick();
    fireEvent.change(screen.getByLabelText("Name or exact email"), { target: { value: "Jane" } });
    expect(search.mock.calls[1][1].aborted).toBe(true);
    await tick();
    await act(async () => finish());
    expect(screen.queryByText("Avery Lee")).toBeNull();
    const link = screen.getByRole("button", { name: "Link Jane Doe Pool A" });
    link.focus();
    fireEvent.click(link);
    expect(onLink).toHaveBeenCalledWith(0, expect.objectContaining({ id: "2" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(<InstructorLinkGrid {...props} links={[{ ...account, id: "2", display_name: "Jane Doe" }, null]} />);
    expect(screen.getByRole("button", { name: "Unlink Avery Lee" })).toHaveFocus();
});

it("allows only exact email with name search off and hides all actions without lookup", async () => {
    const { rerender } = render(<InstructorLinkGrid {...props} lookup={undefined} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<InstructorLinkGrid {...props} lookup={{ userId: "u", byName: false }} />);
    fireEvent.click(screen.getByRole("button", { name: "Link account for Jo Wu" }));
    const field = screen.getByLabelText("Exact email");
    fireEvent.change(field, { target: { value: "Jo" } });
    await tick();
    expect(search).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "jo@example.test" } });
    await tick();
    expect(search).toHaveBeenCalledWith({ email: "jo@example.test" }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onLink).not.toHaveBeenCalled();
});
