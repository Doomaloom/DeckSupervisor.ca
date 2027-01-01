import { useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "./AuthContext";
import "./TestSiteInvitation.css";

const key = "cob:testSiteInvitation";
type StorageName = "sessionStorage" | "localStorage";

function isDismissed(storage: StorageName) {
    try {
        return window[storage].getItem(key) === "dismissed";
    } catch {
        return false;
    }
}

export default function TestSiteInvitation() {
    const { loading, needsProfile } = useAuth();
    const { pathname, search } = useLocation();
    const dialog = useRef<HTMLDialogElement>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const [dismissed, setDismissed] = useState(() =>
        isDismissed("sessionStorage") || isDismissed("localStorage")
    );
    const visible = !dismissed && !loading && !needsProfile &&
        window.location.hostname !== "test.decksupervisor.ca" &&
        !/^\/(forgot|reset)-password\/?$/i.test(pathname) &&
        new URLSearchParams(search).get("popout") !== "1";

    useLayoutEffect(() => {
        const element = dialog.current;
        if (!visible || !element?.showModal) return;
        element.showModal();
        heading.current?.focus({ preventScroll: true });
        return () => {
            if (element.open) element.close();
        };
    }, [visible]);

    if (!visible) return null;

    function dismiss(storage: StorageName = "sessionStorage") {
        try {
            window[storage].setItem(key, "dismissed");
        } catch {
            // Still dismiss for this page when storage is blocked or full.
        }
        dialog.current?.close();
        setDismissed(true);
    }

    function openTestSite() {
        window.open("https://test.decksupervisor.ca/", "_blank", "noopener,noreferrer");
        dismiss();
    }

    return (
        <dialog
            ref={dialog}
            className="test-invitation"
            aria-labelledby="invite-title"
            aria-describedby="invite-text invite-destination"
            onCancel={(event) => {
                event.preventDefault();
                dismiss();
            }}
            onClick={(event) => {
                if (event.target === event.currentTarget) dismiss();
            }}
        >
            <article className="invite-card">
                <svg
                    className="wave" width="32" height="32" viewBox="0 0 32 32"
                    fill="none" stroke="currentColor" strokeWidth="2.4"
                    strokeLinecap="round" aria-hidden="true"
                >
                    <path d="M3 13c4 0 5-5 9-5s5 5 9 5 5-5 8-5M3 21c4 0 5-5 9-5s5 5 9 5 5-5 8-5" />
                </svg>
                <h2 ref={heading} id="invite-title" tabIndex={-1}>
                    Help test the new DeckSupervisor
                </h2>
                <p id="invite-text">Try the new version and let me know what you think.</p>
                <p className="destination" id="invite-destination">
                    <strong>test.decksupervisor.ca</strong> opens in a new tab.
                </p>
                <footer>
                    <button type="button" data-action="never" onClick={() => dismiss("localStorage")}>
                        Don’t show again
                    </button>
                    <button type="button" onClick={() => dismiss()}>Dismiss</button>
                    <button type="button" data-action="go" onClick={openTestSite}>
                        Go to test site
                    </button>
                </footer>
            </article>
        </dialog>
    );
}
