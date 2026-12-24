import { useState } from "react";

import { useLocation, useMatch, useNavigate, useSearchParams } from "react-router-dom";

import { useAuth } from "../../../app/providers/AuthContext";

export function useSignInLogic() {
    const navigate = useNavigate();
    const location = useLocation();
    const standalone = useMatch("/sign-in");
    const [params] = useSearchParams();
    const { isGuest, signIn, signUp, user } = useAuth();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [isSignUp, setIsSignUp] = useState(false);
    const isTestSignup = isSignUp && import.meta.env.VITE_SYNTHETIC_AUTH === "true";
    const [confirmation, setConfirmation] = useState("");
    const [errorMessage, setErrorMessage] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);

    const submit = async (address: string, secret: string) => {
        setErrorMessage("");
        setConfirmation("");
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
                const result = await signUp(address, secret);
                if (!result.session) {
                    setConfirmation(result.message || "Check your email for a confirmation link.");
                    return;
                }
            } else {
                await signIn(address, secret);
            }
            // Inline sign-in on a protected route can stay where it is.
            if (standalone) {
                // Home mounts the profile prompt even when the return link opens Instructor View.
                navigate(isSignUp ? "/" : location.state?.from ?? "/", { replace: true });
            }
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
        ? (role: "supervisor" | "instructor") => submit(`pool-${role}@example.test`, demoPassword)
        : undefined;

    if (!isGuest && user) {
        return { view: "signedIn" as const };
    }

    return {
        view: "form" as const,
        params,
        handleSubmit,
        signInAs,
        email,
        setEmail,
        password,
        setPassword,
        errorMessage,
        confirmation,
        isSubmitting,
        isSignUp,
        isTestSignup,
        toggleSignUp: () => {
            setErrorMessage("");
            setConfirmation("");
            setPassword("");
            setIsSignUp((value) => !value);
        },
    };

}
