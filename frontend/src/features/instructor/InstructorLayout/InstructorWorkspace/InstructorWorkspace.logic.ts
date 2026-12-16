import { type ReactNode, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../../../app/providers/AuthContext";
import { useInstructorSession } from "../../session/InstructorSessionContext";
export function useInstructorWorkspaceLogic({ children }: { children: ReactNode }) {
    const { user, legacyAccount, capabilities, workflowCapabilities, signOut } = useAuth();
    const navigate = useNavigate();
    const [dirty, setDirty] = useState(false);
    const state = useInstructorSession();
    const location = useLocation();
    const session = state.session;
    const [menuOpen, setMenuOpen] = useState(false);
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLElement>(null);
    useEffect(() => {
        setMenuOpen(false);
    }, [location.pathname]);
    useEffect(() => {
        if (!menuOpen) return;
        panelRef.current?.querySelector<HTMLElement>(
            "a[href], button:not([disabled])",
        )?.focus();
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                setMenuOpen(false);
                menuButtonRef.current?.focus();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [menuOpen]);
    useEffect(() => {
        const listener = (e: Event) =>
            setDirty((e as CustomEvent<boolean>).detail);
        window.addEventListener("instructor-draft", listener);
        return () => window.removeEventListener("instructor-draft", listener);
    }, []);
    return {
        view: "ready" as const,
        state,
        session,
        location,
        dirty,
        setDirty,
        legacyAccount,
        capabilities,
        workflowCapabilities,
        signOut,
        navigate,
        user,
        children,
        menuOpen,
        setMenuOpen,
        menuButtonRef,
        panelRef,
    };

}

