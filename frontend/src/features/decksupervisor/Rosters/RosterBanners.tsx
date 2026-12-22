import type { PrivateWorkspaceContextValue } from "../../../app/providers/PrivateWorkspaceContext";
import type { useRostersLogic } from "./Rosters.logic";
import type { EnrolmentReviewBannerItem } from "./types";

type BannerModel = Pick<
    ReturnType<typeof useRostersLogic>,
    "workspace" | "enrolmentReviewItems" | "dismissReviewItem"
>;

export function RosterBanners({ model }: { model: BannerModel }) {
    return (
        <>
            <PrivateWorkspaceStatusBanner workspace={model.workspace} />
            <DuplicateKeyReviewBanner
                items={model.enrolmentReviewItems}
                onDismiss={model.dismissReviewItem}
            />
        </>
    );
}

export function PrivateWorkspaceStatusBanner({ workspace }: { workspace: PrivateWorkspaceContextValue }) {
    if (
        !workspace.isLocked &&
        !workspace.storageFailureWarning &&
        workspace.pendingEditsSummary.count === 0
    ) {
        return null;
    }

    return (
        <div
            data-component="private-workspace-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border-2 border-secondary/30 bg-bg p-4 text-secondary shadow-sm"
        >
            <div className="flex flex-col gap-1 text-sm">
                {workspace.isLocked ? (
                    <p className="font-semibold">
                        {workspace.state === "preparing"
                            ? "Loading rosters…"
                            : "Rosters are currently unavailable."}
                    </p>
                ) : null}
                {workspace.storageFailureWarning ? (
                    <p className="text-xs text-danger">{workspace.storageFailureWarning}</p>
                ) : null}
                {workspace.pendingEditsSummary.count > 0 ? (
                    <p className="text-xs text-secondary/75">
                        {workspace.pendingEditsSummary.count} encrypted pending edit
                        {workspace.pendingEditsSummary.count === 1 ? "" : "s"} retained locally.
                    </p>
                ) : null}
            </div>
        </div>
    );
}

function DuplicateKeyReviewBanner({
    items,
    onDismiss,
}: {
    items: EnrolmentReviewBannerItem[];
    onDismiss: (matchKey: string) => void;
}) {
    if (items.length === 0) {
        return null;
    }
    return (
        <div
            role="status"
            data-component="enrolment-review-banner"
            className="flex flex-col gap-2 rounded-card border-2 border-danger/40 bg-bg p-4 text-secondary shadow-sm"
        >
            <p className="text-sm font-semibold text-danger">
                Manual Review Required: Duplicate Enrolment Match Keys ({items.length})
            </p>
            <ul className="flex flex-col gap-2 text-sm">
                {items.map((item) => (
                    <li
                        key={`${item.classId}-${item.matchKey}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-secondary/20 bg-accent px-3 py-2"
                    >
                        <span>
                            Class <strong>{item.code}</strong> ({item.reason}):{" "}
                            {item.candidateNames.join(", ") || item.matchKey.slice(0, 12)}
                        </span>
                        <button
                            type="button"
                            className="rounded-lg border border-secondary/30 px-2 py-1 text-xs font-semibold"
                            onClick={() => onDismiss(item.matchKey)}
                        >
                            Mark Resolved
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}
