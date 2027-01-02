import { signInWithPassword, signUpWithPassword } from "../../../lib/auth/authClient";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SignIn from "./SignIn.component";
const auth = vi.hoisted(() => ({ isGuest: true, user: null as {
        id: string;
    } | null, signIn: vi.fn(), signUp: vi.fn() }));
vi.mock("../../../app/providers/AuthContext", () => ({ useAuth: () => auth }));
beforeEach(() => { auth.isGuest = true; auth.user = null; auth.signIn.mockReset().mockResolvedValue(undefined); auth.signUp.mockReset().mockRejectedValue(new Error("Signup unavailable")); });
function setup(url = "/sign-in") { render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/sign-in" element={<SignIn />}/><Route path="/" element={<p>Dashboard destination</p>}/></Routes></MemoryRouter>); }
it("submits credentials and navigates to the dashboard", async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.queryByRole("button", { name: /^Sign in as / })).toBeNull();
    await user.type(screen.getByLabelText("Email address"), "staff@example.invalid");
    await user.type(screen.getByLabelText(/^(Create a password|Password)$/), "password123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Dashboard destination")).toBeVisible();
    expect(auth.signIn).toHaveBeenCalledWith("staff@example.invalid", "password123");
});
it("retains the form and displays authentication failures", async () => {
    auth.signIn.mockRejectedValue(new Error("Invalid credentials"));
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByLabelText("Email address"), "staff@example.invalid");
    await user.type(screen.getByLabelText(/^(Create a password|Password)$/), "password123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Invalid credentials")).toBeVisible();
    expect(screen.getByLabelText("Email address")).toHaveValue("staff@example.invalid");
});
it("directs signed-in users to Home", () => {
    auth.isGuest = false;
    auth.user = { id: "staff" };
    setup();
    expect(screen.getByText("Dashboard destination")).toBeVisible();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it("opens signup from the welcome note on the test site", async () => {
    vi.stubGlobal("location", { hostname: "test.decksupervisor.ca" });
    const user = userEvent.setup();
    setup();
    expect(screen.getByText("Thanks for helping me test!")).toBeVisible();
    await user.tab();
    expect(screen.getByRole("button", { name: "create a separate account" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("heading", { name: "Create account" })).toHaveFocus();
    expect(screen.queryByText("Thanks for helping me test!")).toBeNull();
    await user.tab();
    expect(screen.getByLabelText("Email address")).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("heading", { name: "Sign in" })).toHaveFocus();
    expect(auth.signIn).not.toHaveBeenCalled();
    expect(auth.signUp).not.toHaveBeenCalled();
});

it("omits the test welcome on the main site", () => {
    vi.stubGlobal("location", { hostname: "decksupervisor.ca" });
    setup();
    expect(screen.queryByText("Thanks for helping me test!")).toBeNull();
});

it("prioritizes reset success over the test welcome", () => {
    vi.stubEnv("VITE_SYNTHETIC_AUTH", "true");
    setup("/sign-in?reset=success");
    expect(screen.getByRole("status")).toHaveTextContent("Password reset");
    expect(screen.queryByText("Thanks for helping me test!")).toBeNull();
});

it("explains and validates local signup rules before sending credentials", async () => {
    vi.stubEnv("VITE_SYNTHETIC_AUTH", "true");
    const user = userEvent.setup();
    setup();
    expect(screen.getByText("Thanks for helping me test!")).toBeVisible();
    expect(screen.queryByText(/For local testing/)).toBeNull();
    await user.click(screen.getByText("Create account"));
    expect(screen.getByText(/For local testing/)).toBeVisible();
    expect(screen.queryByText(/confirm your email/i)).toBeNull();
    const email = screen.getByLabelText("Email address");
    const password = screen.getByLabelText(/^(Create a password|Password)$/);
    const submit = screen.getByRole("button", { name: "Create account" });
    await user.type(email, "alex@example.com");
    await user.type(password, "short");
    await user.click(submit);
    expect(screen.getByRole("alert")).toHaveTextContent("alex@example.test");
    await user.clear(email);
    await user.type(email, "alex@example.test");
    await user.click(submit);
    expect(screen.getByRole("alert")).toHaveTextContent("at least 6 characters");
    expect(auth.signUp).not.toHaveBeenCalled();
    await user.type(password, "1");
    await user.click(submit);
    expect(auth.signUp).toHaveBeenCalledWith("alex@example.test", "short1");
    await user.click(screen.getByText("Sign in"));
    expect(screen.queryByRole("alert")).toBeNull();
});

it.each([null, {}, undefined])("keeps signup open for an invalid session %j without exposing provider details", async session => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ session, message: "Email already registered" })));
    auth.signUp.mockImplementation(signUpWithPassword);
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByText("Create account"));
    expect(screen.queryByText(/For local testing/)).toBeNull();
    await user.type(screen.getByLabelText("Email address"), "alex@example.com");
    await user.type(screen.getByLabelText(/^(Create a password|Password)$/), "password123");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(auth.signUp).toHaveBeenCalledWith("alex@example.com", "password123");
    expect(await screen.findByRole("alert")).toHaveTextContent("Try signing in or resetting your password.");
    expect(screen.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", "/forgot-password");
    expect(screen.queryByText(/Email already registered|Confirm your email/i)).toBeNull();
    expect(screen.queryByText(/signed in automatically/i)).toBeNull();
    expect(screen.getByLabelText("Email address")).toHaveValue("alex@example.com");
    expect(auth.signIn).not.toHaveBeenCalled();
});

it.each([
    ["Sign in", 401, '{"error":"invalid_credentials","detail":"secret"}', "Check your email and password and try again."],
    ["Sign in", 503, '{"error":"unavailable"}', "Sign-in service is unavailable right now. Try again in a moment."],
    ["Create account", 400, '{"error":"sign_up_rejected"}', "Could not create your account. Try signing in or resetting your password."],
    ["Create account", 400, "secret", "Authentication request failed. Please try again."],
    ["Create account", 400, '{"error":"secret"}', "Authentication request failed. Please try again."],
    ["Create account", 429, "secret", "Sign-in service is unavailable right now. Try again in a moment."],
    ["Create account", 500, "secret", "Sign-in service is unavailable right now. Try again in a moment."],
    ["Create account", 502, "<html>secret</html>", "Sign-in service is unavailable right now. Try again in a moment."],
    ["Create account", 503, '{"error":"unavailable"}', "Sign-in service is unavailable right now. Try again in a moment."],
    ["Sign in", 401, "Email not confirmed", "Check your email and password and try again."],
    ["Sign in", 401, "Invalid credentials\n", "Invalid credentials"],
    ["Sign in", 401, '{"error":"unknown","detail":"secret"}', "Authentication request failed. Please try again."],
] as const)("translates %s %s %s through the auth client", async (action, status, body, message) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status })));
    auth.signIn.mockImplementation(signInWithPassword);
    auth.signUp.mockImplementation(signUpWithPassword);
    const user = userEvent.setup();
    setup();
    if (action === "Create account") await user.click(screen.getByText(action));
    await user.type(screen.getByLabelText("Email address"), "staff@example.invalid");
    await user.type(screen.getByLabelText(/^(Create a password|Password)$/), "password123");
    await user.click(screen.getByRole("button", { name: action }));
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByText(/secret|invalid_credentials|sign_up_rejected/)).toBeNull();
});

it.each([
    ["supervisor", "supervisor"],
    ["instructor", "instructor"],
    ["full-time staff", "programmer"],
])("signs in as the preview %s in one click", async (label, role) => {
    vi.stubEnv("VITE_SYNTHETIC_AUTH", "true");
    vi.stubEnv("VITE_PHONE_FIXTURE", "demo-only");
    const user = userEvent.setup();
    setup();
    expect(auth.signIn).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: `Sign in as ${label}` }));
    expect(auth.signIn).toHaveBeenCalledTimes(1);
    expect(auth.signIn).toHaveBeenCalledWith(`pool-${role}@example.test`, "demo-only");
    expect(await screen.findByText("Dashboard destination")).toBeVisible();
});

it.each(["VITE_SYNTHETIC_AUTH", "VITE_PHONE_FIXTURE"])("hides all shortcuts with only %s set", flag => {
    vi.stubEnv(flag, "true");
    setup();
    expect(screen.queryByRole("button", { name: /^Sign in as / })).toBeNull();
});

it("keeps manual credentials after a preview error and hides shortcuts during signup", async () => {
    vi.stubEnv("VITE_SYNTHETIC_AUTH", "true");
    vi.stubEnv("VITE_PHONE_FIXTURE", "demo-only");
    auth.signIn.mockRejectedValueOnce(new Error("Preview unavailable"));
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByLabelText("Email address"), "manual@example.test");
    await user.click(screen.getByRole("button", { name: "Sign in as instructor" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Preview unavailable");
    expect(screen.getByLabelText("Email address")).toHaveValue("manual@example.test");
    expect(screen.getByLabelText(/^(Create a password|Password)$/)).toHaveValue("");
    await user.click(screen.getByText("Create account"));
    expect(screen.queryByRole("button", { name: /^Sign in as / })).toBeNull();
});

it("uses the new session immediately without a second login", async () => {
    auth.signUp.mockResolvedValue({ user: { id: "new" } });
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByText("Add your name")).toBeVisible();
    await user.type(screen.getByLabelText("Email address"), "new@example.test");
    await user.type(screen.getByLabelText("Create a password"), "password123");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Dashboard destination")).toBeVisible();
    expect(auth.signIn).not.toHaveBeenCalled();
});

it("supports recovery, guest access and password visibility", async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", "/forgot-password");
    expect(screen.getByRole("button", { name: "Continue as guest" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: "Hide password" }));
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
});

it("returns to sign-in without a session when email confirmation is required", async () => {
    vi.stubGlobal("location", { hostname: "test.decksupervisor.ca" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ confirmation_required: true }, { status: 202 })));
    auth.signUp.mockImplementation(signUpWithPassword);
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByText("Create account"));
    expect(screen.getByText(/confirm your email before signing in/i)).toBeVisible();
    expect(screen.queryByText(/signed in automatically/i)).toBeNull();
    await user.type(screen.getByLabelText("Email address"), "alex@example.com");
    await user.type(screen.getByLabelText("Create a password"), "password123");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Check your email");
    expect(screen.getByRole("heading", { name: "Sign in" })).not.toHaveFocus();
    expect(screen.queryByText("Thanks for helping me test!")).toBeNull();
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(auth.signIn).not.toHaveBeenCalled();
});
