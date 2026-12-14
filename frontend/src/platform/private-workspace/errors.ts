/**
 * Typed failures. Errors carry a code only: never a message built from record content,
 * a name, a key or a work identifier.
 */
export type ErrorCode =
    | "not-ready" // prepare() has not resolved (or the scope was cleared)
    | "locked"
    | "unavailable" // no WebCrypto: nothing private can be held at all
    | "guest-not-allowed"
    | "wrong-scope"
    | "handle-revoked"
    | "expired"
    | "integrity-failure" // authentication tag or associated data did not match
    | "key-denied"
    | "key-expired"
    | "key-missing"
    | "offline"
    | "invalid-argument"
    | "storage-failure";

export class WorkspaceError extends Error {
    readonly code: ErrorCode;

    constructor(code: ErrorCode) {
        super(code);
        this.name = "WorkspaceError";
        this.code = code;
    }
}

export function isWorkspaceError(error: unknown, code?: ErrorCode): error is WorkspaceError {
    return error instanceof WorkspaceError && (code === undefined || error.code === code);
}
