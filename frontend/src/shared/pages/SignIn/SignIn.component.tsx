import { Link } from "react-router-dom";

import { useSignInLogic } from "./SignIn.logic";
function SignInPage() {
    const viewModel = useSignInLogic();
    if (viewModel.view === "signedIn") {
        return (
            <div
                id="sign-in-page"
                data-component="sign-in-page"
                className="mx-auto flex w-full max-w-xl flex-col gap-6"
            >
                <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                    <h2 className="text-xl font-semibold">You are signed in</h2>
                    <p className="mt-2 text-sm text-secondary/70">
                        Continue to your account settings.
                    </p>
                    <Link
                        to="/account"
                        className="mt-4 inline-flex rounded-2xl bg-secondary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 hover:bg-accent hover:text-secondary max-lg:py-3"
                    >
                        Go to Account
                    </Link>
                </div>
            </div>
        );
    }
    const {
        params,
        handleSubmit,
        signInAs,
        email,
        setEmail,
        password,
        setPassword,
        errorMessage,
        isSubmitting,
        isSignUp,
        isTestSignup,
        toggleSignUp,
    } = viewModel;
    return (
        <div
            id="sign-in-page"
            data-component="sign-in-page"
            className="mx-auto flex w-full max-w-xl flex-col gap-6"
        >
            <div className="rounded-card border-2 border-secondary/20 bg-accent p-6 text-secondary shadow-md">
                <h2 className="text-xl font-semibold">{isSignUp ? "Create account" : "Sign in"}</h2>
                {params.get("reset") === "success" && (
                    <p
                        className="mt-3 rounded-2xl border border-primary/30 bg-bg px-4 py-3 text-sm font-semibold text-primary"
                        role="status"
                    >
                        Password reset. Sign in with your new password.
                    </p>
                )}
                <p className="mt-2 text-sm text-secondary/70" id="auth-hint">
                    {isTestSignup
                        ? "For local testing, use a unique address like alex@example.test and a throwaway password of at least 6 characters."
                        : signInAs
                          ? "Local preview. Use a test account here."
                          : "Use email + password to access your account."}
                </p>
                <div className="mt-6 pt-2">
                    <form
                        className="flex flex-col gap-4"
                        onSubmit={handleSubmit}
                    >
                        {signInAs && (
                            <div className="grid grid-cols-2 gap-2">
                                {(["supervisor", "instructor"] as const).map(role => (
                                    <button
                                        key={role}
                                        type="button"
                                        className="rounded-2xl border border-primary px-2 py-3 text-sm font-semibold text-primary disabled:opacity-60"
                                        disabled={isSubmitting}
                                        onClick={() => signInAs(role)}
                                    >
                                        Sign in as {role}
                                    </button>
                                ))}
                            </div>
                        )}
                        <input
                            className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:text-base"
                            type="email"
                            aria-describedby="auth-hint"
                            value={email}
                            onChange={(event) => setEmail(event.target.value)}
                            placeholder="Email"
                            required
                        />
                        <input
                            className="rounded-2xl border-2 border-secondary bg-bg px-3 py-2 text-sm text-secondary max-lg:text-base"
                            type="password"
                            aria-describedby="auth-hint"
                            value={password}
                            onChange={(event) =>
                                setPassword(event.target.value)}
                            placeholder="Password"
                            required
                        />
                        {errorMessage
                            ? (
                                <p role="alert" className="text-sm font-semibold text-danger">
                                    {errorMessage}
                                </p>
                            )
                            : null}
                        <button
                            type="submit"
                            className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60 max-lg:py-3"
                            disabled={isSubmitting}
                        >
                            {isSignUp ? "Create account" : "Sign in"}
                        </button>
                        <button
                            type="button"
                            className="text-sm font-semibold text-secondary/70 transition hover:text-secondary max-lg:py-3"
                            onClick={toggleSignUp}
                        >
                            {isSignUp
                                ? "Already have an account? Sign in"
                                : "New here? Create an account"}
                        </button>
                        <Link
                            className="text-center text-sm font-semibold text-secondary/70 transition hover:text-secondary max-lg:py-3"
                            to="/forgot-password"
                        >
                            Forgot password?
                        </Link>
                    </form>
                </div>
            </div>
            <Link
                to="/"
                className="text-center text-sm font-semibold text-secondary/70 transition hover:text-secondary max-lg:py-3"
            >
                Continue as guest
            </Link>
        </div>
    );
}

export default SignInPage;

