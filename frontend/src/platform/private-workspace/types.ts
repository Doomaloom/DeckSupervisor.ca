/** Public vocabulary of the private workspace service. Nothing here carries a private value. */

export type Purpose = "roster" | "pending_edits" | "handoff";

/** Limits from decisions D29-D31 and the privacy chapter. Fixed on purpose: not configurable. */
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const LIMITS = {
    /** Roster working data: at most 8 hours from import or successful claim (D29). */
    roster: 8 * HOUR,
    /** Pending edits: at most 24 hours from the original edit (D30). */
    pending_edits: 24 * HOUR,
    /** Handoff content: claimable within 15 minutes of preparation (D31). */
    handoff: 15 * MINUTE,
} as const satisfies Record<Purpose, number>;
/** Lock after 10 idle minutes (D29). */
export const IDLE_LOCK_MS = 10 * MINUTE;
/** Lock after 15 minutes without connectivity (D29). */
export const OFFLINE_LOCK_MS = 15 * MINUTE;

export type Scope =
    | { readonly kind: "guest" }
    | { readonly kind: "account"; readonly accountId: string };

export type WorkspaceState = "preparing" | "locked" | "unlocked" | "unavailable";

export type LockReason =
    | "roster-expired"
    | "manual"
    | "idle"
    | "offline"
    | "remote" // another tab locked or signed out
    | "sign-out"
    | "scope-change"
    | "dispose";

export type StorageKind = "indexeddb" | "memory" | "none";

/**
 * Opaque reference to a record. Holds no private field; safe to put in shared state, to
 * serialise and to log. Resolve it with `peek` / `load` at render time.
 */
export interface RecordHandle {
    readonly id: string;
    readonly purpose: Purpose;
    /** Opaque work identifier supplied by the caller (never a name). */
    readonly workId: string;
    readonly revision: number;
}

export interface PendingEditInfo {
    readonly handle: RecordHandle;
    readonly workId: string;
    readonly editId: string;
    readonly revision: number;
    readonly expiresAtWall: number;
}

/** Ciphertext handed to the server for a handoff. Contains no plaintext. */
export interface SealedHandoff {
    readonly handoffId: string;
    readonly senderAccountId: string;
    readonly schemaEpoch: string;
    readonly keyRef: string;
    readonly createdAtWall: number;
    readonly expiresAtWall: number;
    readonly iv: string; // base64
    readonly ciphertext: string; // base64
}

export type WarningCode =
    | "storage-unavailable" // IndexedDB could not be used: memory only, nothing written to disk
    | "storage-write-failed"
    | "purge-failed"
    | "cross-tab-unavailable"
    | "locks-unavailable"
    | "clock-rollback"
    | "clock-jump";

export type StorageFailure =
    | "open-error"
    | "blocked"
    | "quota"
    | "private-mode"
    | "unsupported"
    | "io";

export type PurgeReason =
    | "expired"
    | "foreign-epoch"
    | "foreign-scope"
    | "corrupt"
    | "unknown-version"
    | "clock-rollback"
    | "integrity-failure"
    | "key-unavailable"
    | "sign-out"
    | "retired";

export type WorkspaceEvent =
    | { readonly type: "roster-expired" }
    | { readonly type: "state"; readonly state: WorkspaceState }
    | { readonly type: "locked"; readonly reason: LockReason }
    | {
          readonly type: "warning";
          readonly code: WarningCode;
          readonly detail?: StorageFailure | "rollback" | "forward";
      }
    | {
          readonly type: "purged";
          readonly reason: PurgeReason;
          readonly purpose: Purpose | "unknown";
          readonly count: number;
      };

/** Serialisable status for shared state. Contains codes, counts and booleans only. */
export interface WorkspaceSnapshot {
    readonly state: WorkspaceState;
    readonly scopeKind: "guest" | "account" | "none";
    readonly storage: StorageKind;
    readonly crossTab: boolean;
    readonly warnings: readonly WarningCode[];
}

export interface SignOutSummary {
    readonly rosterRecords: number;
    readonly handoffDrafts: number;
    /** Encrypted pending edits that will survive sign-out. */
    readonly pendingEditsRetained: number;
    /** Earliest wall-clock expiry among retained pending edits, or null. */
    readonly pendingEditsExpireAtWall: number | null;
    /** True when the UI should warn: unsaved work or a roster would be discarded or isolated. */
    readonly warn: boolean;
}

export interface SignOutResult {
    readonly rosterDiscarded: number;
    readonly handoffsDiscarded: number;
    readonly pendingEditsRetained: number;
}

export interface Countdowns {
    readonly idleMs: number | null;
    readonly offlineMs: number | null;
    readonly permissionMs: number | null;
}
