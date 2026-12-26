import type { AccountDataResponse } from "../serverApi";

export type AuthUser = {
    id: string;
    email: string;
};

export type BrowserSession = {
    token_type: string;
    expires_in: number;
    expires_at: number;
    user: AuthUser;
};

type AuthResponse = {
    confirmation_required?: boolean;
    remainingMs?: number;
    session?: BrowserSession | null;
    account?: AccountDataResponse;
    user?: AuthUser | null;
    message?: string;
};

type AuthListener = (session: BrowserSession | null, account?: AccountDataResponse) => void;

let currentSession: BrowserSession | null = null;
let refreshInFlight: Promise<BrowserSession | null> | null = null;
const listeners = new Set<AuthListener>();

function notify(account?: AccountDataResponse) {
    for (const listener of listeners) {
        if (account) listener(currentSession, account);
        else listener(currentSession);
    }
}

// The foreground account bootstrap and the background session check both
// store rotated cookies. A tab left open uses only the background check.
const REFRESH_AFTER_EXPIRY_MS = 5_000;
// Limit provider-token retries so a clock that runs ahead of the server
// or a server that is down cannot turn the check into a tight loop.
const MIN_REFRESH_INTERVAL_MS = 60_000;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleRefresh(session: BrowserSession | null, remainingMs?: number) {
    if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
    }
    if (!session || (!session.expires_at && remainingMs === undefined)) {
        return;
    }
    const tokenDelay = session.expires_at ? Math.max(
        session.expires_at * 1000 - Date.now() + REFRESH_AFTER_EXPIRY_MS,
        MIN_REFRESH_INTERVAL_MS,
    ) : Infinity;
    const delay = Math.min(tokenDelay, remainingMs ?? Infinity, 2_147_483_647);
    refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void refreshSession(true);
    }, delay);
}

function setSession(session: BrowserSession | null, account?: AccountDataResponse, remainingMs?: number) {
    currentSession = session;
    scheduleRefresh(session, remainingMs);
    // Hand off the snapshot once. Keep it out of the retained browser session.
    notify(account);
}

class AuthError extends Error {
    constructor(readonly status: number, message: string, readonly expired: boolean) {
        super(message);
    }
}

const signupRejected = "Could not create your account. Try signing in or resetting your password.";

function authMessage(path: string, status: number, body: string): string {
    const fallback = "Authentication request failed. Please try again.";
    const unavailable = "Sign-in service is unavailable right now. Try again in a moment.";
    const credentials = "Check your email and password and try again.";
    const isSignup = path === "/api/auth/sign-up";
    if (isSignup && (status >= 500 || status === 429)) return unavailable;
    if (!body.startsWith("{") && !body.startsWith("[") && !body.startsWith('"')) {
        if (isSignup) return fallback;
        if (path === "/api/auth/sign-in") {
            if (status === 503 || body === unavailable) return unavailable;
            if (body === "Invalid login credentials" || body === "Invalid credentials") return body;
            if (status === 401) return credentials;
            return fallback;
        }
        return body.startsWith("<") ? fallback : body || fallback;
    }
    let code: unknown;
    try {
        code = JSON.parse(body)?.error;
    } catch {
        return fallback;
    }
    if (isSignup) return status === 400 && code === "sign_up_rejected" ? signupRejected : fallback;
    if (status === 401 && code === "invalid_credentials") return credentials;
    if (status === 503 && code === "unavailable") return unavailable;
    return fallback;
}

async function requestAuth(
    path: string,
    init?: RequestInit,
): Promise<AuthResponse> {
    const response = await fetch(path, {
        credentials: "include",
        ...init,
        headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
        },
    });

    const remaining = response.headers.get("X-Session-Remaining-Ms");
    if (!response.ok) {
        const message = await response.text();
        throw new AuthError(response.status, authMessage(path, response.status, message.trim()), remaining === "0");
    }

    if (response.status === 204) {
        return {};
    }

    const data = await response.json() as AuthResponse;
    if (response.status !== 202) delete data.confirmation_required;
    if (remaining && /^\d+$/.test(remaining)) data.remainingMs = Number(remaining);
    return data;
}

// A response may set cookies even when its session is discarded. Drain pending
// writes before posting logout and reject new writes while logout is in progress.
const pendingWrites = new Set<Promise<AuthResponse>>();
let logout: Promise<void> | null = null;
let remoteSignOutVersion = 0;

function invalidatedBySignOut(startVersion: number) {
    // This tab waits for pending cookie writes. Another tab can finish
    // signing out while this tab still has a response in flight.
    return logout !== null || startVersion !== remoteSignOutVersion;
}

// The initiating tab owns the server request and the shared roster purge.
// Ignore late cookie checks here, including a check started during bootstrap.
export function handleRemoteSignOut() {
    remoteSignOutVersion++;
    if (logout) return;
    if (currentSession) {
        try {
            sessionStorage.removeItem(`instructor-session:${currentSession.user.id}`);
        } catch {
            // Private browsing can disable session storage.
        }
    }
    setSession(null);
}

async function writeSession(path: string, init: Pick<RequestInit, "method" | "body">) {
    if (logout) throw new Error("Sign-out in progress");
    const pending = requestAuth(path, { ...init, headers: { "X-Session-Timing": "1" } });
    pendingWrites.add(pending);
    try {
        return await pending;
    } finally {
        pendingWrites.delete(pending);
    }
}

type InitialPage = "account" | "home";

function matchingAccount({ session, account }: AuthResponse) {
    const id = session?.user.id;
    if (!id || account?.profile?.id !== id || account.capabilities?.accountId !== id) return undefined;
    return account;
}

function applyBrowserSession(data: AuthResponse, includeAccount: boolean) {
    const session = data.session ?? null;
    // A missing or mismatched snapshot leaves the normal account check to the provider.
    setSession(session, includeAccount ? matchingAccount(data) : undefined, data.remainingMs);
    return session;
}

// Startup includes the account. A later cookie refresh only needs the session.
function sessionReadPath(page?: InitialPage) {
    if (page === "home") return "/api/account/bootstrap?include=home";
    if (page === "account") return "/api/account/bootstrap";
    return "/api/auth/session";
}

async function refreshFromCookie(background: boolean, page?: InitialPage): Promise<BrowserSession | null> {
    const startVersion = remoteSignOutVersion;
    try {
        const data = await writeSession(sessionReadPath(page), { method: "GET" });
        if (invalidatedBySignOut(startVersion)) return null;
        if (background && currentSession && data.session?.user.id === currentSession.user.id) {
            // Notifying the provider would trigger a foreground account read,
            // renewing the very idle window we are checking.
            currentSession = data.session;
            scheduleRefresh(currentSession, data.remainingMs);
            return currentSession;
        }
        return applyBrowserSession(data, !!page);
    } catch (error) {
        if (invalidatedBySignOut(startVersion)) return null;
        if (error instanceof AuthError && error.status === 401) {
            const expired = currentSession !== null || error.expired;
            setSession(null);
            if (expired) window.dispatchEvent(new Event("auth-session-expired"));
            return null;
        }
        if (background) {
            scheduleRefresh(currentSession, MIN_REFRESH_INTERVAL_MS);
            return currentSession;
        }
        setSession(null);
        throw error;
    }
}

export function getCurrentSession() {
    return currentSession;
}

export function onAuthSessionChanged(listener: AuthListener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function bootstrapAuthSession(page: InitialPage = "account") {
    return checkSession(false, page);
}

export function refreshSession(background = false) {
    return checkSession(background);
}

async function checkSession(background: boolean, page?: InitialPage): Promise<BrowserSession | null> {
    if (logout) return null;
    // Share only the pending cookie check. Later checks must see fresh access.
    if (!refreshInFlight) {
        refreshInFlight = refreshFromCookie(background, page).finally(() => {
            refreshInFlight = null;
        });
    }
    return refreshInFlight;
}

export async function signInWithPassword(email: string, password: string, includeHome = false) {
    const startVersion = remoteSignOutVersion;
    const data = await writeSession("/api/auth/sign-in", {
        method: "POST",
        body: JSON.stringify({ email, password, include: includeHome ? "home" : undefined }),
    });
    if (invalidatedBySignOut(startVersion)) return null;
    return applyBrowserSession(data, includeHome);
}

export async function signUpWithPassword(email: string, password: string) {
    const startVersion = remoteSignOutVersion;
    const data = await writeSession("/api/auth/sign-up", {
        method: "POST",
        body: JSON.stringify({ email, password }),
    });
    const next = data.session ?? null;
    if (invalidatedBySignOut(startVersion)) throw new Error("Sign-out in progress");
    if (data.confirmation_required === true && !next) return "confirmation_required" as const;
    if (!next?.user?.id) throw new Error(signupRejected);
    setSession(next, undefined, data.remainingMs);
    return next;
}

export function signOut(cleanup?: Promise<unknown>) {
    if (logout) return logout;
    const writes = Promise.allSettled(pendingWrites);
    currentSession = null;
    scheduleRefresh(null);
    logout = (async () => {
        // A scope change disposes the workspace. Let its local purge finish first.
        await Promise.allSettled([cleanup]);
        notify();
        await writes;
        await requestAuth("/api/auth/sign-out", { method: "POST" });
    })().finally(() => { logout = null; });
    return logout;
}

export async function requestPasswordRecovery(email: string) {
    return requestAuth("/api/auth/recovery/request", {
        method: "POST",
        body: JSON.stringify({ email }),
    });
}
export async function verifyPasswordRecovery(token_hash: string) {
    await requestAuth("/api/auth/recovery/verify", {
        method: "POST",
        body: JSON.stringify({ token_hash }),
    });
}
export async function passwordRecoveryStatus() {
    await requestAuth("/api/auth/recovery/status", { method: "GET" });
}
export async function resetRecoveredPassword(
    password: string,
    confirm_password: string,
) {
    const result = await requestAuth("/api/auth/recovery/reset", {
        method: "POST",
        body: JSON.stringify({ password, confirm_password }),
    });
    if (currentSession?.user.id) {
        sessionStorage.removeItem(
            `instructor-session:${currentSession.user.id}`,
        );
    }
    setSession(null);
    return result;
}
