import { act, fireEvent } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { customRender, screen, waitFor } from "../../test/render";
import { readAccountData } from "../../state/api/accounts/account";
import { SWIMMING } from "../../state/api/accounts/accountCapabilities";
import { AuthProvider, useAuth } from "./AuthContext";

const mocks = vi.hoisted(() => ({
    bootstrapAuthSession: vi.fn(),
    onAuthSessionChanged: vi.fn(),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
    signUpWithPassword: vi.fn(),
    fetchAccountData: vi.fn(),
    updateProfile: vi.fn(),
}));

const {
    bootstrapAuthSession,
    onAuthSessionChanged,
    signInWithPassword,
    signOut,
    signUpWithPassword,
    fetchAccountData,
    updateProfile,
} = mocks;

vi.mock("../../lib/auth/authClient", () => ({
    bootstrapAuthSession: mocks.bootstrapAuthSession,
    onAuthSessionChanged: mocks.onAuthSessionChanged,
    signInWithPassword: mocks.signInWithPassword,
    signOut: mocks.signOut,
    signUpWithPassword: mocks.signUpWithPassword,
}));

vi.mock("../../lib/serverApi", () => ({
    fetchAccountData: mocks.fetchAccountData,
    updateProfile: mocks.updateProfile,
}));

type Deferred<T> = {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: unknown) => void;
};

function createDeferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function AuthStateProbe() {
    const { loading, needsProfile, profileLoadFailed, workflowCapabilities, refreshProfile, completeProfile } = useAuth();

    return (
        <div>
            <button onClick={() => void refreshProfile()}>Retry</button>
            <button onClick={() => void completeProfile("First", "User")}>Complete</button>
            {profileLoadFailed && <p>Profile unavailable</p>}
            {workflowCapabilities.supervisor && <p>Supervisor</p>}
            <span data-testid="loading">{loading ? "loading" : "ready"}</span>
            <span data-testid="needs-profile">
                {needsProfile ? "yes" : "no"}
            </span>
        </div>
    );
}

describe("AuthContext", () => {
    let authListener: ((session: any) => void) | null = null;

    beforeEach(() => {
        authListener = null;
        bootstrapAuthSession.mockReset();
        onAuthSessionChanged.mockReset();
        signInWithPassword.mockReset();
        signOut.mockReset();
        signUpWithPassword.mockReset();
        fetchAccountData.mockReset();
        updateProfile.mockReset();

        onAuthSessionChanged.mockImplementation((listener) => {
            authListener = listener;
            return () => {
                authListener = null;
            };
        });
    });

    const account = {
        profile: { id: "user-1", email: "test@example.invalid", first_name: "Jane", last_name: "User" },
        capabilities: {
            accountId: "user-1",
            emailConfirmed: true,
            roles: [],
            designations: [{ programId: SWIMMING }],
            staffLinked: true,
        },
    };

    function ProfileName() {
        const { profile } = useAuth();
        return <span>{profile?.first_name}</span>;
    }

    it("uses the post-save permissions once and detaches pre-save account reads", async () => {
        const pending = createDeferred<typeof account>();
        bootstrapAuthSession.mockResolvedValue({ user: account.profile });
        fetchAccountData.mockResolvedValueOnce(account).mockReturnValueOnce(pending.promise);
        updateProfile.mockResolvedValue({
            profile: { ...account.profile, first_name: "First" },
            capabilities: { ...account.capabilities, designations: [] },
        });
        customRender(<AuthProvider><ProfileName /><AuthStateProbe /></AuthProvider>);
        await screen.findByText("Supervisor");
        const previousRead = readAccountData(account.profile.id);
        fireEvent.click(screen.getByText("Complete"));
        await screen.findByText("First");
        expect(screen.queryByText("Supervisor")).toBeNull();
        expect(updateProfile).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ include: "account" }));
        expect(fetchAccountData).toHaveBeenCalledTimes(2);
        fetchAccountData.mockResolvedValueOnce(account);
        const nextRead = readAccountData(account.profile.id);
        expect(nextRead).not.toBe(previousRead);
        pending.resolve(account);
        await Promise.all([previousRead, nextRead]);
    });

    it("refreshes without repeating a save if the response belongs to another account", async () => {
        bootstrapAuthSession.mockResolvedValue({ user: account.profile });
        fetchAccountData.mockResolvedValueOnce(account).mockResolvedValueOnce({
            ...account,
            profile: { ...account.profile, first_name: "Confirmed" },
        });
        updateProfile.mockResolvedValue({
            profile: { ...account.profile, first_name: "Unverified" },
            capabilities: { ...account.capabilities, accountId: "user-2" },
        });
        customRender(<AuthProvider><ProfileName /><AuthStateProbe /></AuthProvider>);
        await screen.findByText("Jane");
        fireEvent.click(screen.getByText("Complete"));
        await screen.findByText("Confirmed");
        expect(screen.queryByText("Unverified")).toBeNull();
        expect(updateProfile).toHaveBeenCalledTimes(1);
        expect(fetchAccountData).toHaveBeenCalledTimes(2);
    });

    it("drops a late post-save account after switching identities", async () => {
        const pending = createDeferred<typeof account>();
        bootstrapAuthSession.mockResolvedValue({ user: account.profile });
        fetchAccountData.mockResolvedValueOnce(account).mockResolvedValueOnce({
            profile: { ...account.profile, id: "user-2", first_name: "Other" },
            capabilities: { ...account.capabilities, accountId: "user-2", designations: [] },
        });
        updateProfile.mockReturnValueOnce(pending.promise);
        customRender(<AuthProvider><ProfileName /><AuthStateProbe /></AuthProvider>);
        await screen.findByText("Jane");
        fireEvent.click(screen.getByText("Complete"));
        await act(async () => authListener?.({ user: { id: "user-2" } }));
        await screen.findByText("Other");
        await act(async () => pending.resolve(account));
        expect(screen.getByText("Other")).toBeInTheDocument();
        expect(screen.queryByText("Supervisor")).toBeNull();
        expect(fetchAccountData).toHaveBeenCalledTimes(2);
    });

    it("preserves the account form during a name save but clears permissions on a failed refresh", async () => {
        const account = {
            profile: { id: "user-1", email: "test@example.invalid", first_name: "Jane", last_name: "User" },
            capabilities: { accountId: "user-1", emailConfirmed: true, roles: [], designations: [] },
        };
        const saved = createDeferred<typeof account>();
        bootstrapAuthSession.mockResolvedValue({ user: account.profile });
        fetchAccountData.mockResolvedValueOnce(account).mockReturnValueOnce(saved.promise);
        updateProfile.mockResolvedValue(undefined);
        const Form = () => {
            const { completeProfile, capabilities, profile } = useAuth();
            return capabilities && <button onClick={() => void completeProfile("First", "User")}>{profile?.first_name}</button>;
        };
        customRender(<AuthProvider><Form /><AuthStateProbe /></AuthProvider>);
        const form = await screen.findByRole("button", { name: "Jane" });
        fireEvent.click(form);
        await waitFor(() => expect(fetchAccountData).toHaveBeenCalledTimes(2));
        expect(form).toBeInTheDocument();
        await act(async () => saved.resolve({ ...account, profile: { ...account.profile, first_name: "First" } }));
        expect(screen.getByRole("button", { name: "First" })).toBe(form);
        fetchAccountData.mockRejectedValueOnce(new Error("offline"));
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            fireEvent.click(form);
            await screen.findByText("Profile unavailable");
            expect(form).not.toBeInTheDocument();
        } finally {
            log.mockRestore();
        }
    });

    it("does not report needsProfile while a configured user profile is still loading on bootstrap", async () => {
        const profileDeferred = createDeferred<typeof account>();

        bootstrapAuthSession.mockResolvedValue({
            token_type: "bearer",
            expires_in: 3600,
            expires_at: 9999999999,
            user: { id: "user-1", email: "configured@example.com" },
        });
        fetchAccountData.mockReturnValue(profileDeferred.promise);

        customRender(
            <AuthProvider>
                <AuthStateProbe />
            </AuthProvider>,
        );

        await waitFor(() => expect(fetchAccountData).toHaveBeenCalledTimes(1));
        expect(screen.getByTestId("needs-profile")).toHaveTextContent("no");

        profileDeferred.resolve({
            capabilities: { ...account.capabilities, accountId:"user-1" },
            profile: {
                id: "user-1",
                email: "configured@example.com",
                first_name: "Configured",
                last_name: "User",
            },
        });

        await waitFor(() =>
            expect(screen.getByTestId("loading")).toHaveTextContent("ready")
        );
        expect(screen.getByTestId("needs-profile")).toHaveTextContent("no");
    });

    it("does not flash needsProfile during an auth session change before the profile finishes loading", async () => {
        bootstrapAuthSession.mockResolvedValue(null);
        fetchAccountData.mockResolvedValue({
            capabilities: { ...account.capabilities, accountId:"user-2" },
            profile: {
                id: "user-2",
                email: "configured@example.com",
                first_name: "Configured",
                last_name: "User",
            },
        });

        customRender(
            <AuthProvider>
                <AuthStateProbe />
            </AuthProvider>,
        );

        await waitFor(() =>
            expect(screen.getByTestId("loading")).toHaveTextContent("ready")
        );
        expect(screen.getByTestId("needs-profile")).toHaveTextContent("no");

        const profileDeferred = createDeferred<typeof account>();
        fetchAccountData.mockReturnValueOnce(profileDeferred.promise);

        await act(async () => {
            authListener?.({
                token_type: "bearer",
                expires_in: 3600,
                expires_at: 9999999999,
                user: { id: "user-2", email: "configured@example.com" },
            });
        });

        expect(screen.getByTestId("needs-profile")).toHaveTextContent("no");

        profileDeferred.resolve({
            capabilities: { ...account.capabilities, accountId:"user-2" },
            profile: {
                id: "user-2",
                email: "configured@example.com",
                first_name: "Configured",
                last_name: "User",
            },
        });

        await waitFor(() =>
            expect(screen.getByTestId("needs-profile")).toHaveTextContent("no")
        );
    });

    it.each([undefined, {...account.capabilities, accountId: "other"}])("offers retry when permissions are missing or belong to another account", async capabilities => {
        bootstrapAuthSession.mockResolvedValue({ user: account.profile });
        fetchAccountData.mockResolvedValueOnce({ profile: account.profile, capabilities });
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        try {
            customRender(<AuthProvider><AuthStateProbe /></AuthProvider>);
            await screen.findByText("Profile unavailable");
            expect(screen.queryByText("Supervisor")).toBeNull();
            expect(screen.getByTestId("needs-profile")).toHaveTextContent("no");
        } finally {
            log.mockRestore();
        }
    });

    it("withholds permissions and completion after a failed team read, then retries", async () => {
        const user = { id: "retry", email: "retry@example.com" };
        bootstrapAuthSession.mockResolvedValue({ user });
        fetchAccountData.mockRejectedValueOnce(new Error("Teams failed")).mockResolvedValueOnce({
            profile: { ...user, first_name: "Pat", last_name: "River" },
            capabilities: {...account.capabilities,accountId:user.id},
        });
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        customRender(<AuthProvider><AuthStateProbe /></AuthProvider>);
        await screen.findByText("Profile unavailable");
        log.mockRestore();
        expect(screen.getByTestId("needs-profile")).toHaveTextContent("no");
        expect(screen.queryByText("Supervisor")).toBeNull();
        fireEvent.click(screen.getByText("Complete"));
        fireEvent.click(screen.getByText("Retry"));
        await screen.findByText("Supervisor");
        expect(screen.getByTestId("needs-profile")).toHaveTextContent("no");
        expect(updateProfile).not.toHaveBeenCalled();
    });

    it("reports needsProfile after profile loading resolves for an incomplete account", async () => {
        bootstrapAuthSession.mockResolvedValue({
            token_type: "bearer",
            expires_in: 3600,
            expires_at: 9999999999,
            user: { id: "user-3", email: "incomplete@example.com" },
        });
        fetchAccountData.mockResolvedValue({
            capabilities: { ...account.capabilities, accountId:"user-3" },
            profile: {
                id: "user-3",
                email: "incomplete@example.com",
                first_name: "",
                preferred_location: "Pool",
                last_name: "User",
            },
        });

        customRender(
            <AuthProvider>
                <AuthStateProbe />
            </AuthProvider>,
        );

        await waitFor(() =>
            expect(screen.getByTestId("loading")).toHaveTextContent("ready")
        );
        expect(screen.getByTestId("needs-profile")).toHaveTextContent("yes");
        await act(async () => { fireEvent.click(screen.getByText("Complete")); });
        expect(updateProfile).toHaveBeenCalledWith(expect.objectContaining({ location: "Pool" }));
    });
});
