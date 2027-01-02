import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { Preview, sections } from "./Preview";

it("jumps into the full pack, crosses sections, and resizes without losing the page", async () => {
    const user = userEvent.setup();
    const html = document.implementation.createHTMLDocument();
    html.body.innerHTML = "<section>Front</section><section>Back</section>";
    render(<Preview start={1} preview={{ pages: [1, 2, 2].map(count => ({ html, count })), total: 5, error: undefined, packSections: sections }} />);
    expect(screen.getByText("Page 2 of 5")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByText("Page 1 of 5")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Instructor sheets" }));
    await user.click(screen.getByRole("button", { name: "Enlarge" }));
    expect(screen.getByText("Page 4 of 5")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
});
