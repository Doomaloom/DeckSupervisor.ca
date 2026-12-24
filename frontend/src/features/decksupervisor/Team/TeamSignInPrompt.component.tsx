import { Link, useLocation } from "react-router-dom";
import { signInReturnState } from "../../../shared/pages/SignIn/signInReturnState";

function TeamSignInPrompt() {
    const location = useLocation();
    return (
        <div
            id="team-page"
            data-component="team-page"
            className="mx-auto flex w-full max-w-xl flex-col gap-6"
        >
            <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <h2 className="text-xl font-semibold">
                    Sign in to manage teams
                </h2>
                <p className="mt-2 text-sm text-secondary/70">
                    You must be signed in to invite team members.
                </p>
                <Link
                    to="/sign-in" state={signInReturnState(location)}
                    className="mt-4 inline-flex rounded-2xl bg-secondary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 hover:bg-accent hover:text-secondary max-lg:min-h-11 max-lg:items-center"
                >
                    Go to Sign In
                </Link>
            </div>
        </div>
    );
}

export default TeamSignInPrompt;
