import { type ReactNode, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useNavigationDrawer } from "../../../../app/layout/useNavigationDrawer";
import { useAuth } from "../../../../app/providers/AuthContext";
import { useInstructorSession } from "../../session/InstructorSessionContext";

export function useInstructorWorkspaceLogic({ children }: { children: ReactNode }) {
    const { user, capabilities, workflowCapabilities, signOut } = useAuth();
    const navigate = useNavigate();
    const [dirty, setDirty] = useState(false);
    const state = useInstructorSession();
    const location = useLocation();
    const session = state.session;
    const { menuOpen, setMenuOpen, menuButtonRef, panelRef } = useNavigationDrawer(location.pathname, !!capabilities);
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

