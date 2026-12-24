import type { Path } from "react-router-dom";

export function signInReturnState({ pathname, search, hash }: Path) {
    const path = pathname.toLowerCase().replace(/\/+$/, "");
    if (["/sign-in", "/forgot-password", "/reset-password"].includes(path)) return undefined;
    return { from: { pathname, search, hash } };
}
