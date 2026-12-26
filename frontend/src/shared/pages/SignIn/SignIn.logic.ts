import { useState } from "react";

import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { signInReturnState } from "./signInReturnState";
import { setGuestVisit } from "./guestTab";
import { useAuth } from "../../../app/providers/AuthContext";

export function useSignInLogic() {
    const navigate = useNavigate();
    const location = useLocation();
    const [params] = useSearchParams();
    const { isGuest, signIn, signUp, user } = useAuth();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [isSignUp, setIsSignUp] = useState(false);
    const isTestSignup = isSignUp && import.meta.env.VITE_SYNTHETIC_AUTH === "true";
    const [confirmationRequired, setConfirmationRequired] = useState(false);
    const [visible, setVisible] = useState(false);
    const [errorMessage, setErrorMessage] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);

    const from = location.state?.from;
    const destination = typeof from?.pathname === "string" && /^\/(?![\/\\])/.test(from.pathname)
        ? signInReturnState(from)?.from ?? "/" : "/";
    function continueAsGuest() {
        setGuestVisit(true);
        navigate(destination, { replace: true, state: { afterGuestChoice: true } });
    }

    const submit = async (address: string, secret: string) => {
        setErrorMessage("");
        setConfirmationRequired(false);
        if (isTestSignup) {
            // Match check_email in backend/tests/fake-auth/provider.py.
            const normalized = address.toLowerCase();
            const domain = normalized.split("@")[1];
            if (!/^[a-z0-9._+-]{1,64}@[a-z0-9.-]{1,190}$/.test(normalized) ||
                !(domain === "example.test" || domain.endsWith(".example.test") || domain.endsWith(".invalid"))) {
                setErrorMessage("Use a test email address like alex@example.test.");
                return;
            }
            if (Array.from(secret).length < 6) {
                setErrorMessage("Use a test password with at least 6 characters.");
                return;
            }
        }
        setIsSubmitting(true);
        try {
            if (isSignUp) {
                if (await signUp(address, secret) === "confirmation_required") {
                    setConfirmationRequired(true);
                    setIsSignUp(false);
                    setPassword("");
                    setVisible(false);
                    return;
                }
            } else {
                await signIn(address, secret);
            }
            // Home mounts the profile prompt even when the return link opens Instructor View.
            navigate(isSignUp ? "/" : destination, {
                replace: true, state: isSignUp ? null : { afterSignIn: true },
            });
        } catch (error) {
            setErrorMessage(
                error instanceof Error
                    ? error.message
                    : "Authentication failed",
            );
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        return submit(email.trim(), password);
    };

    // Only the disposable phone preview supplies both flags.
    const demoPassword = import.meta.env.VITE_SYNTHETIC_AUTH === "true" && !isSignUp
        ? import.meta.env.VITE_PHONE_FIXTURE
        : undefined;
    const signInAs = demoPassword
        ? (role: "supervisor" | "instructor" | "programmer") => submit(`pool-${role}@example.test`, demoPassword)
        : undefined;

    if (!isGuest && user && !isSubmitting) {
        return { view: "signedIn" as const, destination };
    }

    return {
        view: "form" as const,
        params,
        continueAsGuest,
        handleSubmit,
        signInAs,
        email,
        setEmail,
        password,
        setPassword,
        visible, setVisible, confirmationRequired,
        errorMessage,
        isSubmitting,
        isSignUp,
        isTestSignup,
        toggleSignUp: () => {
            setConfirmationRequired(false);
            setErrorMessage("");
            setPassword("");
            setIsSignUp((value) => !value);
        },
    };

}
