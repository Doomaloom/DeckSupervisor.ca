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
    user?: AuthUser | null;
    message?: string;
};

type AuthListener = (session: BrowserSession | null) => void;

let currentSession: BrowserSession | null = null;
let refreshInFlight: Promise<BrowserSession | null> | null = null;
const listeners = new Set<AuthListener>();

function notify() {
    for (const listener of listeners) {
        listener(currentSession);
    }
}

// The server can only store refreshed sign-in cookies on the session check
// (/api/auth/session); other API calls refresh on the server and discard the
// result. So a tab left open asks for that check just after the access token
// expires, which stores the new cookies.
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

// A password sign-in can open its initial workspace exactly once in this page.
// Cookie bootstrap, background refresh and workspace reauthentication never earn this.
let freshSignIn: BrowserSession | null = null;

export function consumeFreshSignIn(accountId: string): boolean {
    if (freshSignIn?.user.id !== accountId || freshSignIn !== currentSession) return false;
    freshSignIn = null;
    return true;
}

function setSession(session: BrowserSession | null, fromPassword = false) {
    freshSignIn = fromPassword ? session : null;
    currentSession = session;
    scheduleRefresh(session);
    notify();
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

async function refreshFromCookie(background: boolean): Promise<BrowserSession | null> {
    try {
        const data = await writeSession("/api/auth/session", { method: "GET" });
        if (logout) return null;
        const next = data.session ?? null;
        setSession(next);
        return next;
    } catch (error) {
        if (logout) return null;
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

export async function bootstrapAuthSession() {
    return refreshSession();
}

export async function refreshSession(background = false): Promise<BrowserSession | null> {
    if (logout) return null;
    if (!refreshInFlight) {
        refreshInFlight = refreshFromCookie(background).finally(() => {
            refreshInFlight = null;
        });
    }
    return refreshInFlight;
}

export async function signInWithPassword(email: string, password: string) {
    const data = await writeSession("/api/auth/sign-in", {
        method: "POST",
        body: JSON.stringify({ email, password }),
    });
    if (logout) return null;
    const next = data.session ?? null;
    setSession(next, true);
    return next;
}

export async function reauthenticateWorkspace(accountId: string, password: string, signal: AbortSignal) {
    const user = currentSession?.user;
    if (!user?.email || user.id !== accountId) throw new Error("Account unavailable");
    const data = await writeSession("/api/auth/sign-in", {
        method: "POST",
        body: JSON.stringify({ email: user.email, password, expected_account_id: accountId }),
        signal,
    });
    if (signal.aborted || currentSession?.user.id !== accountId || data.session?.user.id !== accountId) {
        throw new Error("Account verification failed");
    }
    // Identity did not change. Avoid remounting the active page or clearing
    // its selection while the workspace performs its own live access check.
    currentSession = data.session;
    freshSignIn = null;
    scheduleRefresh(currentSession);
}

export async function signUpWithPassword(email: string, password: string) {
    const data = await writeSession("/api/auth/sign-up", {
        method: "POST",
        body: JSON.stringify({ email, password }),
    });
    const next = data.session ?? null;
    if (logout) throw new Error("Sign-out in progress");
    if (next) {
        setSession(next, true);
    }
    return data;
}

export function signOut(cleanup?: Promise<unknown>) {
    if (logout) return logout;
    const writes = Promise.allSettled(pendingWrites);
    freshSignIn = null;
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
