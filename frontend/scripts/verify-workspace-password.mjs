// Shared by disposable browser fixtures after a lock or page reload.
export async function verifyWorkspacePassword(page) {
    await page.getByLabel("Account password", { exact: true }).fill("Synthetic-test-only-42!");
    await page.getByRole("button", { name: "Verify password", exact: true }).click();
    await page.getByRole("dialog", { name: "Unlock private workspace" }).waitFor({ state: "hidden" });
}
