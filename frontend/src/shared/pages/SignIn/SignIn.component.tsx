import { ArrowRightIcon } from "@heroicons/react/24/outline";
import "./SignIn.css";
import { Link, Navigate } from "react-router-dom";

import { useSignInLogic } from "./SignIn.logic";
function SignInPage() {
    const viewModel = useSignInLogic();
    if (viewModel.view === "signedIn") {
        return <Navigate to={viewModel.destination} replace state={{ afterSignIn: true }} />;
    }
    const {
        params, handleSubmit, signInAs, email, setEmail, password, setPassword,
        visible, setVisible, confirmationRequired,
        errorMessage, isSubmitting, isSignUp, isTestSignup, toggleSignUp,
    } = viewModel;
    function changeMode() {
        setVisible(false);
        toggleSignUp();
    }

    return (
        <div id="sign-in-page" data-component="sign-in-page" className="guide-wrap">
            <div className="guide-brand">
                <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28" fill="none">
                    <rect width="28" height="28" rx="6" fill="currentColor" />
                    <path d="M5 10h13m0-3v6M23 18H10m0-3v6" stroke="var(--on-action)" strokeWidth="2.4" strokeLinecap="round" />
                </svg>
                DeckSupervisor.ca
            </div>
            <div className="guide-card">
                {isSignUp && <GuidePanel showConfirmationHint={!isTestSignup && !errorMessage} />}
                <section className="guide-fields">
                    <h1>{isSignUp ? "Create account" : "Sign in"}</h1>
                    <form onSubmit={handleSubmit}>
                        {confirmationRequired && <p role="status">Check your email for a confirmation link, then sign in.</p>}
                        {!confirmationRequired && !isSignUp && params.get("reset") === "success" && (
                            <p role="status">Password reset. Sign in with your new password.</p>
                        )}
                        {isTestSignup && (
                            <p className="text-sm">For local testing, use a unique address like alex@example.test and a throwaway password of at least 6 characters.</p>
                        )}
                        {signInAs && (
                            <>
                                <p className="text-sm">Local preview. Use a test account here.</p>
                                <div className="grid grid-cols-1 gap-2">
                                    {(["supervisor", "instructor", "programmer"] as const).map(role => (
                                        <button key={role} type="button" disabled={isSubmitting}
                                            className="border border-primary px-2 py-3 text-sm text-primary"
                                            onClick={() => signInAs(role)}>
                                            Sign in as {role === "programmer" ? "full-time staff" : role}
                                        </button>
                                    ))}
                                </div>
                            </>
                        )}
                        <label>
                            Email address
                            <input type="email" name="email" autoComplete="username" value={email}
                                onChange={event => setEmail(event.target.value)} placeholder="Email" required />
                        </label>
                        <div>
                            <div className="guide-row">
                                <label htmlFor="auth-password">{isSignUp ? "Create a password" : "Password"}</label>
                                {(!isSignUp || errorMessage) && <Link to="/forgot-password">Forgot password?</Link>}
                            </div>
                            <div className="guide-password">
                                <input id="auth-password" name="password" type={visible ? "text" : "password"}
                                    autoComplete={isSignUp ? "new-password" : "current-password"}
                                    minLength={isSignUp && !isTestSignup ? 6 : undefined} aria-describedby={isSignUp ? "password-hint" : undefined}
                                    value={password} onChange={event => setPassword(event.target.value)}
                                    placeholder="Password" required />
                                <button type="button" aria-label={visible ? "Hide password" : "Show password"}
                                    onClick={() => setVisible(value => !value)}>
                                    {visible ? "Hide" : "Show"}
                                </button>
                            </div>
                            {isSignUp && <p id="password-hint">At least 6 characters</p>}
                        </div>
                        {errorMessage && <p role="alert" className="text-sm font-semibold text-danger">{errorMessage}</p>}
                        <button type="submit" disabled={isSubmitting}>{isSignUp ? "Create account" : "Sign in"}</button>
                    </form>
                    {isSignUp && <p className="guide-return">Already registered? <button type="button" disabled={isSubmitting} onClick={changeMode}>Sign in</button></p>}
                </section>
                {!isSignUp && <GuidePanel onCreate={changeMode} disabled={isSubmitting} />}
            </div>
            <button className="guide-guest" type="button" disabled={isSubmitting} onClick={viewModel.continueAsGuest}>
                Continue as guest
            </button>
        </div>
    );
}

function GuidePanel({ onCreate, disabled, showConfirmationHint }: {
    onCreate?: () => void;
    disabled?: boolean;
    showConfirmationHint?: boolean;
}) {
    return (
        <aside className="guide-panel">
            <svg aria-hidden="true" className="absolute inset-0 h-full w-full opacity-[.22] pointer-events-none"
                viewBox="0 0 300 400" preserveAspectRatio="none">
                <g fill="none" stroke="#8ce5ff">
                    <path strokeWidth="5" strokeDasharray="10 4" d="M-8 69L308 -42 M-8 106L308 -5 M-8 442L308 331 M-8 405L308 294" />
                    <path strokeWidth="4" d="M-8 87L96 51M91 37L101 65M308 313L204 349M199 335L209 363" />
                </g>
            </svg>
            {onCreate ? (
                <>
                    <h2>Need an account?</h2>
                    <button type="button" disabled={disabled} onClick={onCreate}>
                        Create account <ArrowRightIcon className="size-[18px]" />
                    </button>
                </>
            ) : (
                <ol aria-label="Account setup">
                    <li aria-current="step">
                        <span aria-hidden="true">1</span>
                        <div>
                            <small>Now</small>Create your account
                            {showConfirmationHint && <small>If prompted, confirm your email before signing in.</small>}
                        </div>
                    </li>
                    <li>
                        <span aria-hidden="true">2</span>
                        <div><small>Next</small>Add your name</div>
                    </li>
                </ol>
            )}
        </aside>
    );
}

export default SignInPage;
