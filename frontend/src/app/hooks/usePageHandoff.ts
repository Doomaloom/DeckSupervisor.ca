import { useEffect, useState } from "react";
import { onSessionDataWritten } from "../../lib/sessionDataEvents";

// Carry one authorized response across the automatic navigation after a
// successful action. Never put private data in history or restore it on Back.
export function usePageHandoff<T>() {
    const [pending] = useState(() => handoff<T>());
    useEffect(() => pending.clear, [pending]);
    return pending;
}

function handoff<T>() {
    let value: T | undefined;
    let release: (() => void) | undefined;
    let expires = 0;

    function clear() {
        value = undefined;
        release?.();
        release = undefined;
    }
    function offer(data: T) {
        clear();
        if (document.hidden) return;
        value = data;
        expires = Date.now() + 5000;
        const timer = window.setTimeout(clear, 5000);
        const unsubscribe = onSessionDataWritten(clear);
        window.addEventListener("popstate", clear);
        window.addEventListener("blur", clear);
        document.addEventListener("visibilitychange", clear);
        release = () => {
            window.clearTimeout(timer);
            unsubscribe();
            window.removeEventListener("popstate", clear);
            window.removeEventListener("blur", clear);
            document.removeEventListener("visibilitychange", clear);
        };
    }
    function take() {
        const data = Date.now() < expires ? value : undefined;
        clear();
        return data;
    }
    return { offer, take, clear };
}
