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
    const names = ["Avery Lee", " avery   LEE ", "Jo Wu"];
    const { rerender } = render(<InstructorLinkGrid {...props} names={names} />);
    expect(search).not.toHaveBeenCalled();
    await tick();
    expect(search).toHaveBeenCalledWith({ names: ["avery lee", "jo wu"] }, expect.any(AbortSignal));
    expect(onLink).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Link Pool A" })[0]);
    expect(onLink).toHaveBeenCalledWith(0, account);
    rerender(<InstructorLinkGrid {...props} names={names} links={[account, null, null]} />);
    expect(screen.getByRole("button", { name: "Already linked Pool A" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Unlink Avery Lee" }));
    expect(onLink).toHaveBeenLastCalledWith(0, null);
    expect(search).toHaveBeenCalledTimes(1);
});

it("shows ambiguous names in a picker and rejects late results", async () => {
    search.mockResolvedValueOnce({ accounts: [account, { ...account, id: null }] });
    let finish!: () => void;
    search.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ accounts: [account] }); }));
    search.mockResolvedValueOnce({ accounts: [{ ...account, id: "2", display_name: "Jane Doe" }] });
    render(<InstructorLinkGrid {...props} />);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Choose account for Avery Lee" }));
    await tick();
    fireEvent.change(screen.getByLabelText("Name or exact email"), { target: { value: "Jane" } });
    expect(search.mock.calls[1][1].aborted).toBe(true);
    await tick();
    await act(async () => finish());
    expect(screen.queryByText("Avery Lee")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Link Jane Doe Pool A" }));
    expect(onLink).toHaveBeenCalledWith(0, expect.objectContaining({ id: "2" }));
    expect(screen.queryByRole("dialog")).toBeNull();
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
