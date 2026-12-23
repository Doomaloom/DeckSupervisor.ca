import { useState } from "react";

import { useNavigate, useSearchParams } from "react-router-dom";

import { useAuth } from "../../../app/providers/AuthContext";

export function useSignInLogic() {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const { isGuest, signIn, signUp, user } = useAuth();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [isSignUp, setIsSignUp] = useState(false);
    const isTestSignup = isSignUp && import.meta.env.VITE_SYNTHETIC_AUTH === "true";
    const [errorMessage, setErrorMessage] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Only the local phone build supplies a disposable supervisor fixture.
    const demoPassword = import.meta.env.VITE_SYNTHETIC_AUTH === "true" && !isSignUp
        ? import.meta.env.VITE_PHONE_FIXTURE
        : undefined;
    const fillSupervisor = demoPassword ? () => {
        setErrorMessage("");
        setEmail("pool-supervisor@example.test");
        setPassword(demoPassword);
    } : undefined;

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setErrorMessage("");
        if (isTestSignup) {
            // Match check_email in backend/tests/fake-auth/provider.py.
            const address = email.trim().toLowerCase();
            const domain = address.split("@")[1];
            if (!/^[a-z0-9._+-]{1,64}@[a-z0-9.-]{1,190}$/.test(address) ||
                !(domain === "example.test" || domain.endsWith(".example.test") || domain.endsWith(".invalid"))) {
                setErrorMessage("Use a test email address like alex@example.test.");
                return;
            }
            if (Array.from(password).length < 6) {
                setErrorMessage("Use a test password with at least 6 characters.");
                return;
            }
        }
        setIsSubmitting(true);
        try {
            if (isSignUp) {
                const message = await signUp(email.trim(), password);
                setErrorMessage(
                    message || "Check your email for a confirmation link.",
                );
                return;
            }
            await signIn(email.trim(), password);
            navigate("/");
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

    if (!isGuest && user) {
        return { view: "signedIn" as const };
    }

    return {
        view: "form" as const,
        params,
        handleSubmit,
        fillSupervisor,
        email,
        setEmail,
        password,
        setPassword,
        errorMessage,
        isSubmitting,
        isSignUp,
        isTestSignup,
        toggleSignUp: () => {
            setErrorMessage("");
            setIsSignUp((value) => !value);
        },
    };

}
