import { ArrowRightIcon } from "@heroicons/react/24/outline";
import { useLayoutEffect, useRef } from "react";
import "./SignIn.css";
import { Link, Navigate } from "react-router-dom";

import brandIcon from "../../../../decksupervisor_logo_512.ico";
import { useSignInLogic } from "./SignIn.logic";
function SignInPage() {
    const viewModel = useSignInLogic();
    const heading = useRef<HTMLHeadingElement>(null);
    const focusAfterSwitch = useRef(false);
    useLayoutEffect(() => {
        if (!focusAfterSwitch.current) return;
        focusAfterSwitch.current = false;
        heading.current?.focus();
    }, [viewModel.isSignUp]);

    if (viewModel.view === "signedIn") {
        return <Navigate to={viewModel.destination} replace state={{ afterSignIn: true }} />;
    }
    const {
        params, handleSubmit, signInAs, email, setEmail, password, setPassword,
        visible, setVisible, confirmationRequired,
        errorMessage, isSubmitting, isSignUp, isTestSignup, toggleSignUp,
    } = viewModel;
    const isTestSite = window.location.hostname === "test.decksupervisor.ca" || import.meta.env.VITE_SYNTHETIC_AUTH === "true";
    const showResetSuccess = !confirmationRequired && !isSignUp && params.get("reset") === "success";

    function changeMode() {
        focusAfterSwitch.current = true;
        setVisible(false);
        toggleSignUp();
    }

    return (
        <div id="sign-in-page" data-component="sign-in-page" className="guide-wrap">
            <div className="guide-brand">
                <svg width="34" height="34" aria-hidden="true">
                    <defs>
                        <filter id="sign-in-logo" colorInterpolationFilters="sRGB">
                            {/* Map the favicon's blue background (red below 51) to transparent and white to opaque. */}
                            <feColorMatrix type="matrix" values="
                                0 0 0 0 0
                                0 0 0 0 0
                                0 0 0 0 0
                                1.25 0 0 0 -0.25" result="lines" />
                            <feFlood floodColor="var(--accent)" />
                            <feComposite in2="lines" operator="in" />
                        </filter>
                    </defs>
                    <image href={brandIcon} width="100%" height="100%" filter="url(#sign-in-logo)" />
                </svg>
                DeckSupervisor.ca
            </div>
            <div className="guide-card">
                {isSignUp && <GuidePanel showConfirmationHint={!isTestSignup && !errorMessage} />}
                <section className="guide-fields">
                    <h1 ref={heading} tabIndex={-1}>{isSignUp ? "Create account" : "Sign in"}</h1>
                    {isTestSite && !isSignUp && !confirmationRequired && !showResetSuccess && (
                        <div className="guide-welcome">
                            <strong>
                                <svg width="23" height="23" viewBox="0 0 32 32" fill="none" stroke="currentColor"
                                    strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                                    <path d="M3 13c4 0 5-5 9-5s5 5 9 5 5-5 8-5M3 21c4 0 5-5 9-5s5 5 9 5 5-5 8-5" />
                                </svg>
                                Thanks for helping me test!
                            </strong>
                            Coming from DeckSupervisor.ca? You’ll need to{" "}
                            <button type="button" disabled={isSubmitting} onClick={changeMode}>
                                create a separate account
                            </button> for this test site.
                        </div>
                    )}
                    <form onSubmit={handleSubmit}>
                        {confirmationRequired && <p role="status">Check your email for a confirmation link, then sign in.</p>}
                        {showResetSuccess && (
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
