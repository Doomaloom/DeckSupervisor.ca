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
beforeEach(() => { auth.isGuest = true; auth.user = null; auth.signIn.mockReset().mockResolvedValue(undefined); auth.signUp.mockReset().mockResolvedValue(""); });
function setup() { render(<MemoryRouter initialEntries={["/sign-in"]}><Routes><Route path="/sign-in" element={<SignIn />}/><Route path="/" element={<p>Dashboard destination</p>}/></Routes></MemoryRouter>); }
it("submits credentials and navigates to the dashboard", async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.queryByRole("button", { name: /^Sign in as / })).toBeNull();
    await user.type(screen.getByPlaceholderText("Email"), "staff@example.invalid");
    await user.type(screen.getByPlaceholderText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Dashboard destination")).toBeVisible();
    expect(auth.signIn).toHaveBeenCalledWith("staff@example.invalid", "password123");
});
it("retains the form and displays authentication failures", async () => {
    auth.signIn.mockRejectedValue(new Error("Invalid credentials"));
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByPlaceholderText("Email"), "staff@example.invalid");
    await user.type(screen.getByPlaceholderText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Invalid credentials")).toBeVisible();
    expect(screen.getByPlaceholderText("Email")).toHaveValue("staff@example.invalid");
});
it("directs signed-in users to their account", () => {
    auth.isGuest = false;
    auth.user = { id: "staff" };
    setup();
    expect(screen.getByRole("link", { name: "Go to Account" })).toHaveAttribute("href", "/account");
    expect(screen.queryByPlaceholderText("Password")).not.toBeInTheDocument();
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it("explains and validates local signup rules before sending credentials", async () => {
    vi.stubEnv("VITE_SYNTHETIC_AUTH", "true");
    const user = userEvent.setup();
    setup();
    expect(screen.queryByText(/For local testing/)).toBeNull();
    await user.click(screen.getByText("New here? Create an account"));
    expect(screen.getByText(/For local testing/)).toBeVisible();
    const email = screen.getByPlaceholderText("Email");
    const password = screen.getByPlaceholderText("Password");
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
    await user.click(screen.getByText("Already have an account? Sign in"));
    expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps ordinary signup independent of the local test provider", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByText("New here? Create an account"));
    expect(screen.queryByText(/For local testing/)).toBeNull();
    await user.type(screen.getByPlaceholderText("Email"), "alex@example.com");
    await user.type(screen.getByPlaceholderText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(auth.signUp).toHaveBeenCalledWith("alex@example.com", "password123");
});

it.each([
    [401, '{"error":"invalid_credentials","detail":"secret"}', "Check your email and password and try again."],
    [503, '{"error":"unavailable"}', "Sign-in service is unavailable right now. Try again in a moment."],
    [400, '{"error":"sign_up_rejected"}', "Could not create your account. Check your email and password and try again."],
    [401, "Email not confirmed", "Check your email and password and try again."],
    [401, "Invalid credentials\n", "Invalid credentials"],
    [401, '{"error":"unknown","detail":"secret"}', "Authentication request failed. Please try again."],
] as const)("translates %s %s through the auth client", async (status, body, message) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status })));
    auth.signIn.mockImplementation(signInWithPassword);
    auth.signUp.mockImplementation(signUpWithPassword);
    const user = userEvent.setup();
    setup();
    if (status === 400) await user.click(screen.getByText("New here? Create an account"));
    await user.type(screen.getByPlaceholderText("Email"), "staff@example.invalid");
    await user.type(screen.getByPlaceholderText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: status === 400 ? "Create account" : "Sign in" }));
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByText(/secret|invalid_credentials|sign_up_rejected/)).toBeNull();
});

it.each(["supervisor", "instructor"])("signs in as the preview %s in one click", async role => {
    vi.stubEnv("VITE_SYNTHETIC_AUTH", "true");
    vi.stubEnv("VITE_PHONE_FIXTURE", "demo-only");
    const user = userEvent.setup();
    setup();
    expect(auth.signIn).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: `Sign in as ${role}` }));
    expect(auth.signIn).toHaveBeenCalledTimes(1);
    expect(auth.signIn).toHaveBeenCalledWith(`pool-${role}@example.test`, "demo-only");
    expect(await screen.findByText("Dashboard destination")).toBeVisible();
});

it.each(["VITE_SYNTHETIC_AUTH", "VITE_PHONE_FIXTURE"])("hides both shortcuts with only %s set", flag => {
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
    await user.type(screen.getByPlaceholderText("Email"), "manual@example.test");
    await user.click(screen.getByRole("button", { name: "Sign in as instructor" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Preview unavailable");
    expect(screen.getByPlaceholderText("Email")).toHaveValue("manual@example.test");
    expect(screen.getByPlaceholderText("Password")).toHaveValue("");
    await user.click(screen.getByText("New here? Create an account"));
    expect(screen.queryByRole("button", { name: /^Sign in as / })).toBeNull();
});
