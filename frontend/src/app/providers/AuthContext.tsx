import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    type AuthUser,
    bootstrapAuthSession,
    type BrowserSession,
    onAuthSessionChanged,
    signInWithPassword,
    signOut as signOutFromBackend,
    signUpWithPassword,
} from "../../lib/auth/authClient";
import { type AccountCapabilities, type AccountDataResponse, type SwimmingSessionLibrary, updateProfile as updateProfileRequest } from "../../lib/serverApi";
import { usePageHandoff } from "../hooks/usePageHandoff";
import { onSessionDataWritten } from "../../lib/sessionDataEvents";
import { invalidateAccountData, readAccountData } from "../../state/api/accounts/account";
import {
    deriveWorkflowCapabilities,
    useCapabilitySync,
} from "../../state/api/accounts/accountCapabilities";
import { setStorageScope } from "../../lib/storage/storageScope";

export type Profile = {
    id: string;
    email: string;
    first_name: string;
    last_name: string;
    location?: string | null;
    preferred_location?: string | null;
    account_type?: "part_time" | "full_time";
};

type AuthContextValue = {
    capabilities?: AccountCapabilities;
    initialHome?: { visit: string; library: SwimmingSessionLibrary };
    legacyAccount: boolean;
    workflowCapabilities: { instructor: boolean; supervisor: boolean };
    session: BrowserSession | null;
    user: AuthUser | null;
    profile: Profile | null;
    loading: boolean;
    isGuest: boolean;
    accountType: NonNullable<Profile["account_type"]> | null;
    needsProfile: boolean;
    profileLoadFailed: boolean;
    signIn: (email: string, password: string) => Promise<void>;
    signUp: (email: string, password: string) => Promise<string>;
    refreshProfile: () => Promise<void>;
    completeProfile: (
        firstName: string,
        lastName: string,
        location?: string | null,
    ) => Promise<boolean>;
    signOut: () => Promise<void>;
    registerBeforeSignOut?: (hook: () => Promise<void> | void) => () => void;
    takeSignInHome?: (id: string) => SwimmingSessionLibrary | undefined;
    takeInitialAccountCheck?: (id: string) => (() => Promise<boolean>) | undefined;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children, initialPage }: { children: React.ReactNode; initialPage?: "account" | "home" }) {
    const includeHome = initialPage === "home";
    const [session, setSession] = useState<BrowserSession | null>(null);
    const [user, setUser] = useState<AuthUser | null>(null);
    const [account, setAccount] = useState<{ profile: Profile; capabilities?: AccountCapabilities } | null>(null);
    const profile = account?.profile ?? null;
    const [loading, setLoading] = useState(true);
    const [profileStatus, setProfileStatus] = useState<"loading" | "ready" | "failed">("loading");
    const profileGeneration = useRef(0);
    // Only the first ready render of the original Home visit can receive the
    // library. A later sign-in, profile refresh or navigation reads it anew.
    const homeVisit = useRef<string | undefined>(includeHome ? window.history.state?.key ?? "default" : undefined);
    const [initialHome, setInitialHome] = useState<AuthContextValue["initialHome"]>();
    useEffect(() => {
        if (!includeHome) return;
        const discard = () => {
            homeVisit.current = undefined;
            setInitialHome(undefined);
        };
        if (!loading) { discard(); return; }
        const unsubscribe = onSessionDataWritten(discard);
        window.addEventListener("popstate", discard);
        return () => {
            unsubscribe();
            window.removeEventListener("popstate", discard);
        };
    }, [includeHome, loading]);
    // The password form always redirects to Home. That visit has no router
    // key yet, so let the first mounted Home take the snapshot once. Never
    // put it in browser history, including when the redirect is interrupted.
    const signInHome = usePageHandoff<{ id: string; library: SwimmingSessionLibrary }>();
    const takeSignInHome = useCallback((id: string) => {
        const current = signInHome.take();
        return current?.id === id ? current.library : undefined;
    }, [signInHome]);
    // Pair this sign-in's online account read with the initial workspace
    // unlock, even if IndexedDB preparation outlasts the network request.
    const initialCheck = useRef<{ id: string; check: () => Promise<boolean> } | null>(null);
    const takeInitialAccountCheck = useCallback((id: string) => {
        const current = initialCheck.current;
        if (current?.id !== id) return;
        initialCheck.current = null;
        return current.check;
    }, []);
    // A name-only save may overlap a fresh account read for the same user.
    const knownPreference = useRef<{ id: string; location?: string | null } | null>(null);
    const beforeSignOutHooks = useRef(new Set<() => Promise<void> | void>());

    const registerBeforeSignOut = useCallback((hook: () => Promise<void> | void) => {
        beforeSignOutHooks.current.add(hook);
        return () => {
            beforeSignOutHooks.current.delete(hook);
        };
    }, []);

    const loadProfile = useCallback(async (
        activeUser: AuthUser | null,
        options?: { fresh?: boolean; includeHome?: boolean; signIn?: boolean; afterProfileSave?: boolean },
        initialAccount?: AccountDataResponse,
    ) => {
        const generation = ++profileGeneration.current;
        initialCheck.current = null;
        signInHome.clear();
        setInitialHome(undefined);
        // A successful name or location edit does not change the signed-in
        // identity. Keep the same form mounted while rechecking the account.
        setAccount(current => options?.afterProfileSave && activeUser && current?.profile?.id === activeUser.id
            ? current : null);
        if (knownPreference.current?.id !== activeUser?.id) knownPreference.current = null;
        if (!activeUser) {
            setProfileStatus("ready");
            return;
        }
        setProfileStatus("loading");
        try {
            const read = initialAccount ? Promise.resolve(initialAccount) : readAccountData(activeUser.id, options);
            if (!options?.fresh) {
                const id = activeUser.id;
                const matches = read.then(data =>
                    data.profile?.id === id && (!data.capabilities || data.capabilities.accountId === id), () => false);
                initialCheck.current = { id, check: async () => (await matches) && profileGeneration.current === generation };
            }
            const data = await read;
            if (generation === profileGeneration.current) {
                knownPreference.current = {
                    id: activeUser.id,
                    location: data.profile?.preferred_location ?? data.profile?.location,
                };
                if (data.home && data.profile?.id === activeUser.id &&
                    data.capabilities?.accountId === activeUser.id && data.capabilities.emailConfirmed) {
                    if (options?.includeHome && homeVisit.current) {
                        setInitialHome({ visit: homeVisit.current, library: data.home });
                    } else if (options?.signIn && data.profile.first_name && data.profile.last_name) {
                        signInHome.offer({ id: activeUser.id, library: data.home });
                    }
                }
                setAccount({ profile: data.profile, capabilities: data.capabilities });
                setProfileStatus("ready");
            }
        } catch (error) {
            if (generation === profileGeneration.current) {
                setAccount(null);
                console.error("Failed to load profile", error);
                setProfileStatus("failed");
            }
        }
    }, [signInHome]);

    useEffect(() => {
        let mounted = true;
        let first = true;
        const applySession = async (nextSession: BrowserSession | null, initialAccount?: AccountDataResponse) => {
            if (!mounted) {
                return;
            }
            setSession(nextSession);
            const nextUser = nextSession?.user ?? null;
            setUser(nextUser);
            setStorageScope(nextUser?.id ?? "guest");
            const landing = first && homeVisit.current && window.location.pathname === "/" &&
                homeVisit.current === (window.history.state?.key ?? "default");
            const login = !first && !!initialAccount?.home;
            first = false;
            await loadProfile(nextUser, landing ? { includeHome: true } : login ? { signIn: true } : undefined, initialAccount);
            if (mounted) {
                setLoading(false);
            }
        };

        let notified = false;
        void bootstrapAuthSession(initialPage)
            .then(next => { if (!notified) return applySession(next); })
            .catch((error) => {
                console.error("Failed to bootstrap auth session", error);
                if (mounted && !notified) {
                    setSession(null);
                    setUser(null);
                    setAccount(null);
                    setProfileStatus("ready");
                    setStorageScope("guest");
                    setLoading(false);
                }
            });
        const unsubscribe = onAuthSessionChanged((nextSession, initialAccount) => {
            notified = true;
            void applySession(nextSession, initialAccount);
        });

        return () => {
            mounted = false;
            profileGeneration.current += 1;
            unsubscribe();
        };
    }, [loadProfile, initialPage]);

    const signIn = useCallback(async (email: string, password: string) => {
        const nextSession = await signInWithPassword(email, password, !!initialPage);
        if (!nextSession) {
            throw new Error("Failed to establish session");
        }
    }, [initialPage]);

    const signUp = useCallback(async (email: string, password: string) => {
        const result = await signUpWithPassword(email, password);
        return result.message ?? "";
    }, []);

    const refreshProfile = useCallback(async () => {
        await loadProfile(user, { fresh: true });
    }, [loadProfile, user]);

    const requestUpdatedAccount =
        !!user && profile?.id === user.id && account?.capabilities?.accountId === user.id;
    const completeProfile = useCallback(
        async (firstName: string, lastName: string, location?: string | null) => {
            if (!user || profileStatus === "failed") {
                return false;
            }
            const generation = profileGeneration.current;
            const payload: {
                id: string;
                email: string;
                first_name: string;
                last_name: string;
                location?: string | null;
            } = {
                id: user.id,
                email: user.email ?? "",
                first_name: firstName,
                last_name: lastName,
            };
            const preference = location === undefined && knownPreference.current?.id === user.id
                ? knownPreference.current.location
                : location;
            if (preference !== undefined) {
                payload.location = preference;
            }
            let updated: AccountDataResponse | undefined;
            try {
                updated = await updateProfileRequest(
                    requestUpdatedAccount ? { ...payload, include: "account" } : payload,
                );
            } catch (error) {
                console.error("Failed to save profile", error);
                return false;
            }
            if (generation !== profileGeneration.current) return false;
            // Only reuse the post-write read for this same identity. Older
            // servers return the profile alone and still need a fresh GET.
            const snapshot =
                requestUpdatedAccount &&
                updated?.profile?.id === user.id &&
                updated.capabilities?.accountId === user.id &&
                Array.isArray(updated.capabilities.roles) &&
                Array.isArray(updated.capabilities.designations)
                    ? updated
                    : undefined;
            if (snapshot) invalidateAccountData(user.id);
            await loadProfile(user, { fresh: true, afterProfileSave: true }, snapshot);
            return generation + 1 === profileGeneration.current;
        },
        [loadProfile, user, profileStatus, requestUpdatedAccount],
    );

    const signOut = useCallback(async () => {
        profileGeneration.current += 1;
        initialCheck.current = null;
        signInHome.clear();
        setInitialHome(undefined);
        const cleanup = Promise.allSettled(Array.from(beforeSignOutHooks.current, async hook => hook()));
        try {
            if (user) sessionStorage.removeItem(`instructor-session:${user.id}`);
        } catch {
            // Storage can be unavailable. Still clear the session and cookies.
        }
        await signOutFromBackend(cleanup);
        setSession(null);
        setUser(null);
        setAccount(null);
        setProfileStatus("ready");
        setStorageScope("guest");
    }, [user, signInHome]);

    const workflowCapabilities = useMemo(
        () => deriveWorkflowCapabilities(user, profile, account?.capabilities),
        [user, profile, account],
    );
    useCapabilitySync(workflowCapabilities);

    const value = useMemo<AuthContextValue>(
        () => ({
            capabilities: account?.capabilities?.accountId === user?.id && profile?.id === user?.id
                ? account?.capabilities : undefined,
            initialHome: !loading && account?.capabilities?.accountId === user?.id && profile?.id === user?.id
                ? initialHome : undefined,
            legacyAccount: Boolean(user && profile?.id === user.id &&
                account?.capabilities === undefined &&
                (profile.account_type === "part_time" || profile.account_type === "full_time")),
            workflowCapabilities,
            session,
            user,
            profile,
            loading,
            isGuest: !user,
            accountType: profile?.account_type ?? null,
            profileLoadFailed: profileStatus === "failed",
            needsProfile: Boolean(
                user && profileStatus === "ready" &&
                    (!profile?.first_name || !profile?.last_name),
            ),
            signIn,
            signUp,
            refreshProfile,
            completeProfile,
            signOut,
            registerBeforeSignOut,
            takeInitialAccountCheck,
            takeSignInHome,
        }),
        [
            account,
            completeProfile,
            initialHome,
            loading,
            profile,
            profileStatus,
            refreshProfile,
            registerBeforeSignOut,
            takeInitialAccountCheck,
            takeSignInHome,
            session,
            signIn,
            signOut,
            signUp,
            user,
            workflowCapabilities,
        ],
    );

    return <AuthContext.Provider value={value}>{children}
    </AuthContext.Provider>;
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error("useAuth must be used within AuthProvider");
    }
    return context;
}

// Scope supervisor tools to the verified session page. This does not change the
// account's staff roles, global navigation, or capabilities mirrored in Redux.
export function SessionSupervisorTools({ children }: { children: React.ReactNode }) {
    const auth = useAuth();
    const value = useMemo(() => ({
        ...auth,
        workflowCapabilities: { ...auth.workflowCapabilities, supervisor: true },
    }), [auth]);
    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
