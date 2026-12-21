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
// Never check more often than this, so a clock that runs ahead of the server
// or a server that is down cannot turn the check into a tight loop.
const MIN_REFRESH_INTERVAL_MS = 60_000;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleRefresh(session: BrowserSession | null) {
    if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
    }
    if (!session || !session.expires_at) {
        return;
    }
    const delay = Math.max(
        session.expires_at * 1000 - Date.now() + REFRESH_AFTER_EXPIRY_MS,
        MIN_REFRESH_INTERVAL_MS,
    );
    refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void refreshSession(true);
    }, delay);
}

function setSession(session: BrowserSession | null, account?: AccountDataResponse) {
    currentSession = session;
    scheduleRefresh(session);
    // Hand off the snapshot once. Keep it out of the retained browser session.
    notify(account);
}

class AuthError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

function authMessage(path: string, status: number, body: string): string {
    const fallback = "Authentication request failed. Please try again.";
    const unavailable = "Sign-in service is unavailable right now. Try again in a moment.";
    const credentials = "Check your email and password and try again.";
    const rejected = "Could not create your account. Check your email and password and try again.";
    if (!body.startsWith("{") && !body.startsWith("[") && !body.startsWith('"')) {
        if (path === "/api/auth/sign-in" || path === "/api/auth/sign-up") {
            if (status === 503 || body === unavailable) return unavailable;
            if (body === "Invalid login credentials" || body === "Invalid credentials") return body;
            if (status === 401) return credentials;
            if (status === 400) return rejected;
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
    if (status === 401 && code === "invalid_credentials") return credentials;
    if (status === 503 && code === "unavailable") return unavailable;
    if (status === 400 && code === "sign_up_rejected") return rejected;
    return fallback;
}

async function requestAuth(
    path: string,
    init?: RequestInit,
): Promise<AuthResponse> {
    const response = await fetch(path, {
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            ...(init?.headers ?? {}),
        },
        ...init,
    });

    if (!response.ok) {
        const message = await response.text();
        throw new AuthError(response.status, authMessage(path, response.status, message.trim()));
    }

    if (response.status === 204) {
        return {};
    }

    return (await response.json()) as AuthResponse;
}

// A response may set cookies even when its session is discarded. Drain pending
// writes before posting logout and reject new writes while logout is in progress.
const pendingWrites = new Set<Promise<AuthResponse>>();
let logout: Promise<void> | null = null;
let remoteSignOutVersion = 0;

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

async function writeSession(path: string, init: RequestInit) {
    if (logout) throw new Error("Sign-out in progress");
    const pending = requestAuth(path, init);
    pendingWrites.add(pending);
    try {
        return await pending;
    } finally {
        pendingWrites.delete(pending);
    }
}

type InitialPage = "account" | "home";

function applyBrowserSession(data: AuthResponse, withAccount: boolean) {
    const next = data.session ?? null;
    const id = next?.user.id;
    const account = withAccount && id && data.account?.profile?.id === id && data.account.capabilities?.accountId === id
        ? data.account : undefined;
    setSession(next, account);
    return next;
}

async function refreshFromCookie(background: boolean, page?: InitialPage): Promise<BrowserSession | null> {
    const version = remoteSignOutVersion;
    try {
        let data: AuthResponse | undefined;
        if (page) {
            const path = page === "home" ? "/api/account/bootstrap?include=home" : "/api/account/bootstrap";
            try {
                data = await writeSession(path, { method: "GET" });
            } catch (error) {
                // A legacy server has no bootstrap route. Never retry a refused
                // or expired session, or start another check after sign-out.
                if (!(error instanceof AuthError) || ![404, 405, 501].includes(error.status)) throw error;
                if (logout || version !== remoteSignOutVersion) return null;
            }
        }
        data ??= await writeSession("/api/auth/session", { method: "GET" });
        if (logout || version !== remoteSignOutVersion) return null;
        return applyBrowserSession(data, !!page);
    } catch (error) {
        if (logout || version !== remoteSignOutVersion) return null;
        if (error instanceof AuthError && error.status === 401) {
            setSession(null);
            return null;
        }
        if (background) {
            scheduleRefresh(currentSession);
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

export function bootstrapAuthSession(page?: InitialPage) {
    return checkSession(false, page);
}

export function refreshSession(background = false) {
    return checkSession(background);
}

async function checkSession(background: boolean, page?: InitialPage): Promise<BrowserSession | null> {
    if (logout) return null;
    if (!refreshInFlight) {
        refreshInFlight = refreshFromCookie(background, page).finally(() => {
            refreshInFlight = null;
        });
    }
    return refreshInFlight;
}

export async function signInWithPassword(email: string, password: string, includeHome = false) {
    const version = remoteSignOutVersion;
    const data = await writeSession("/api/auth/sign-in", {
        method: "POST",
        body: JSON.stringify({ email, password, include: includeHome ? "home" : undefined }),
    });
    if (logout || version !== remoteSignOutVersion) return null;
    return applyBrowserSession(data, includeHome);
}

export async function signUpWithPassword(email: string, password: string) {
    const version = remoteSignOutVersion;
    const data = await writeSession("/api/auth/sign-up", {
        method: "POST",
        body: JSON.stringify({ email, password }),
    });
    const next = data.session ?? null;
    if (logout || version !== remoteSignOutVersion) throw new Error("Sign-out in progress");
    if (next) {
        setSession(next);
    }
    return data;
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
