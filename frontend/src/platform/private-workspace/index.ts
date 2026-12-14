export { PrivateWorkspace, createPrivateWorkspace, type WorkspaceOptions } from "./workspace";
export { WorkspaceError, isWorkspaceError, type ErrorCode } from "./errors";
export { type KeyProvider, type KeyRequest, type ReleasedKey, MemoryKeyProvider } from "./keys";
export { type Clock, browserClock } from "./clock";
export type { ChannelFactory, ChannelLike, CryptoLike, Environment, PageEventKind, PageEvents, WebLocksLike } from "./env";
export { browserEnvironment } from "./env";
export {
    HOUR,
    IDLE_LOCK_MS,
    LIMITS,
    MINUTE,
    OFFLINE_LOCK_MS,
    type Countdowns,
    type LockReason,
    type PendingEditInfo,
    type Purpose,
    type PurgeReason,
    type RecordHandle,
    type Scope,
    type SealedHandoff,
    type SignOutResult,
    type SignOutSummary,
    type StorageFailure,
    type StorageKind,
    type WarningCode,
    type WorkspaceEvent,
    type WorkspaceSnapshot,
    type WorkspaceState,
} from "./types";
