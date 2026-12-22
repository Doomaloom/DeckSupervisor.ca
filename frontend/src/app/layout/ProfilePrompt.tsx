import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../providers/AuthContext";

type Props = {
    popout: boolean;
    showInstructorLink: boolean;
    onSignOut: () => void;
};

export function ProfilePrompt({ popout, showInstructorLink, onSignOut }: Props) {
    const { completeProfile, needsProfile, profile } = useAuth();
    const [firstName, setFirstName] = useState("");
    const [lastName, setLastName] = useState("");
    const [error, setError] = useState("");

    useEffect(() => {
        if (!needsProfile) return;
        setFirstName(profile?.first_name ?? "");
        setLastName(profile?.last_name ?? "");
    }, [needsProfile, profile]);

    if (!needsProfile) return null;
    async function save() {
        const first = firstName.trim();
        const last = lastName.trim();
        if (!first || !last) {
            setError("Please enter your first and last name.");
            return;
        }
        setError("");
        await completeProfile(first, last);
    }

    const input = "rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary"
        + (popout ? "" : " max-md:min-h-11 max-md:text-base");
    const touchTarget = popout ? "" : " max-md:inline-flex max-md:min-h-11 max-md:items-center";
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
            <div className="w-full max-w-md rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-lg">
                <h2 className="text-lg font-semibold">Complete your profile</h2>
                <p className="mt-2 text-sm text-secondary/70">
                    Add your first and last name so full-time users can invite you to teams.
                </p>
                <div className="mt-4 flex flex-col gap-3">
                    <input
                        className={input}
                        placeholder="First name"
                        value={firstName}
                        onChange={(event) => setFirstName(event.target.value)}
                    />
                    <input
                        className={input}
                        placeholder="Last name"
                        value={lastName}
                        onChange={(event) => setLastName(event.target.value)}
                    />
                    {error && <p className="text-sm font-semibold text-danger">{error}</p>}
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <button
                            type="button"
                            className={"rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:bg-secondary" + touchTarget}
                            onClick={save}
                        >
                            Save Profile
                        </button>
                        {showInstructorLink && (
                            <Link
                                className={"rounded-2xl border border-secondary/40 px-4 py-2 text-sm font-semibold text-secondary transition hover:bg-bg" + touchTarget}
                                to="/instructor"
                            >
                                Instructor View
                            </Link>
                        )}
                        <button
                            type="button"
                            className={"rounded-2xl border border-secondary/40 px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-bg" + touchTarget}
                            onClick={onSignOut}
                        >
                            Sign Out
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
