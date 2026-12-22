import type { usePlannerHeaderLogic } from "./PlannerHeader.logic";
import { DisplayNameField, SharedCallFields } from "./PlannerSharingFields";

type Props = { model: ReturnType<typeof usePlannerHeaderLogic> };

export function StartSharing({ model }: Props) {
    const { onStartSharing, isSharingBusy } = model;
    return (
        <div className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border border-secondary/20 bg-bg p-4">
            <DisplayNameField model={model} label="Shared session name" />
            <SharedCallFields model={model} mode="start" />
            <button
                type="button"
                className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60 max-lg:min-h-11"
                onClick={() => void onStartSharing()}
                disabled={isSharingBusy}
            >
                {isSharingBusy ? "Starting..." : "Start Sharing"}
            </button>
        </div>
    );
}

export function SharedPlanner({ model }: Props) {
    const {
        isSharedMode,
        canManageCallRecords,
        shareCode,
        isSharingBusy,
        onJoinSharedPlanner,
        shareSession,
        shareNotice,
        isShareHost,
        onStopSharing,
        onLeaveSharedPlannerSession,
        onSaveSharedDetails,
    } = model;
    if (!isSharedMode) {
        return (
            <div className="mt-5 rounded-2xl border border-secondary/20 bg-bg p-5">
                <h3 className="text-lg font-semibold text-secondary">Join Shared Planner</h3>
                <p className="mt-2 text-sm text-secondary/70">
                    Enter a display name to join share code{" "}
                    <span className="font-semibold text-secondary">{shareCode}</span>.
                </p>
                <div className="mt-4 flex flex-wrap items-end gap-3">
                    <DisplayNameField model={model} label="Display name" />
                    <button
                        type="button"
                        className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60 max-lg:min-h-11"
                        onClick={() => void onJoinSharedPlanner()}
                        disabled={isSharingBusy}
                    >
                        {isSharingBusy ? "Joining..." : "Join Shared Planner"}
                    </button>
                </div>
            </div>
        );
    }
    if (!shareSession) return null;

    return (
        <div className="mt-5 rounded-2xl border border-secondary/20 bg-bg p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-secondary/70">
                        Shared Session
                    </p>
                    <p className="mt-2 text-lg font-semibold text-secondary">
                        Code {shareSession.code} • v{shareSession.version}
                    </p>
                    <p className="mt-1 text-sm text-secondary/70">
                        {shareSession.expiresAt
                            ? `Expires ${new Date(shareSession.expiresAt).toLocaleString()}`
                            : "Expiry unavailable"}
                    </p>
                    {shareNotice ? <p className="mt-2 text-sm text-secondary/80">{shareNotice}</p> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                    <button
                        type="button"
                        className="rounded-2xl border border-secondary/30 px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-accent max-lg:min-h-11"
                        onClick={() => void navigator.clipboard.writeText(shareSession.shareUrl)}
                    >
                        Copy Share Link
                    </button>
                    {isShareHost ? (
                        <button
                            type="button"
                            className="rounded-2xl bg-danger/10 px-4 py-2 text-sm font-semibold text-danger transition hover:-translate-y-0.5 max-lg:min-h-11"
                            onClick={() => void onStopSharing()}
                            disabled={isSharingBusy}
                        >
                            Stop Sharing
                        </button>
                    ) : (
                        <button
                            type="button"
                            className="rounded-2xl border border-secondary/30 px-4 py-2 text-sm font-semibold text-secondary transition hover:-translate-y-0.5 hover:bg-accent max-lg:min-h-11"
                            onClick={() => void onLeaveSharedPlannerSession()}
                            disabled={isSharingBusy}
                        >
                            Leave Shared Planner
                        </button>
                    )}
                </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
                {shareSession.participants.map((participant) => (
                    <span
                        key={participant.id}
                        className={`rounded-full border px-3 py-1 text-sm font-semibold ${
                            participant.isHost
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-secondary/20 bg-accent text-secondary"
                        }`}
                    >
                        {participant.displayName}
                        {participant.isHost ? " • Host" : ""}
                    </span>
                ))}
            </div>
            <div className="mt-4 rounded-2xl border border-secondary/20 bg-accent p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-secondary/70">
                    Shared Call Details
                </p>
                {isShareHost ? (
                    <div className="mt-3 flex flex-wrap items-end gap-3">
                        <SharedCallFields model={model} mode="edit" />
                        <button
                            type="button"
                            className="rounded-2xl bg-primary px-4 py-2 text-sm font-semibold text-accent transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60 max-lg:min-h-11"
                            onClick={() => void onSaveSharedDetails()}
                            disabled={isSharingBusy}
                        >
                            {isSharingBusy ? "Saving..." : "Update Shared Info"}
                        </button>
                    </div>
                ) : (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <div className="rounded-xl border border-secondary/20 bg-bg px-3 py-3 text-sm text-secondary">
                            <span className="font-semibold">Location overrides:</span>{" "}
                            {Object.keys(shareSession.locationOverrides ?? {}).length > 0
                                ? Object.entries(shareSession.locationOverrides)
                                      .map(([facility, name]) => `${facility}: ${name}`)
                                      .join(" | ")
                                : "Not provided"}
                        </div>
                        {canManageCallRecords ? (
                            <div className="rounded-xl border border-secondary/20 bg-bg px-3 py-3 text-sm text-secondary">
                                <span className="font-semibold">Callback phone:</span>{" "}
                                {shareSession.callbackPhoneNumber || "Not provided"}
                            </div>
                        ) : null}
                        {canManageCallRecords ? (
                            <div className="rounded-xl border border-secondary/20 bg-bg px-3 py-3 text-sm text-secondary">
                                <span className="font-semibold">CC email:</span>{" "}
                                {shareSession.ccEmail || "Not provided"}
                            </div>
                        ) : null}
                    </div>
                )}
            </div>
        </div>
    );
}
