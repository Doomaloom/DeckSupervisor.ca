import type { usePlannerHeaderLogic } from "./PlannerHeader.logic";

type Model = ReturnType<typeof usePlannerHeaderLogic>;

export function DisplayNameField({ model, label }: { model: Model; label: string }) {
    const { shareDisplayName, onSetShareDisplayName } = model;
    return (
        <label className="flex min-w-[220px] flex-1 flex-col gap-2 text-sm font-semibold text-secondary max-sm:min-w-0 max-sm:basis-full">
            {label}
            <input
                className="rounded-xl border border-secondary/30 bg-accent px-3 py-2 text-sm text-secondary max-lg:text-base max-lg:min-h-11"
                value={shareDisplayName}
                onChange={(event) => onSetShareDisplayName(event.target.value)}
                placeholder="Your name"
            />
        </label>
    );
}

// The host edits the same call details after sharing starts. The account
// allowlist is only part of starting a new share.
export function SharedCallFields({ model, mode }: { model: Model; mode: "start" | "edit" }) {
    const {
        isV2,
        canManageCallRecords,
        shareAllowedAccountIds,
        onSetShareAllowedAccountIds,
        facilities,
        shareLocationOverrides,
        onSetShareLocationOverride,
        sharePhoneNumber,
        onSetSharePhoneNumber,
        shareCcEmail,
        onSetShareCcEmail,
    } = model;
    const starting = mode === "start";
    const suffix = starting ? " (optional)" : "";
    const fieldClass = starting
        ? "rounded-xl border border-secondary/30 bg-accent px-3 py-2 text-sm text-secondary max-lg:text-base max-lg:min-h-11"
        : "rounded-xl border border-secondary/30 bg-bg px-3 py-2 text-sm text-secondary max-lg:text-base max-lg:min-h-11";

    return (
        <>
            {(!starting || facilities.length > 0) && (
                <div className="flex min-w-[280px] flex-[1.4] flex-col gap-2 max-sm:min-w-0 max-sm:basis-full">
                    <p className="text-sm font-semibold text-secondary">Location overrides{suffix}</p>
                    <div className="grid gap-2">
                        {facilities.map((facility) => (
                            <label
                                key={facility}
                                className="grid gap-2 text-sm font-semibold text-secondary md:grid-cols-[minmax(0,180px)_minmax(0,1fr)] md:items-center"
                            >
                                <span className="break-words">{facility}</span>
                                <input
                                    className={fieldClass}
                                    value={shareLocationOverrides[facility] ?? ""}
                                    onChange={(event) =>
                                        onSetShareLocationOverride(facility, event.target.value)
                                    }
                                    placeholder="Recreation centre name"
                                />
                            </label>
                        ))}
                    </div>
                </div>
            )}
            {canManageCallRecords ? (
                <label className="flex min-w-[220px] flex-1 flex-col gap-2 text-sm font-semibold text-secondary max-sm:min-w-0 max-sm:basis-full">
                    Callback phone{suffix}
                    <input
                        className={fieldClass}
                        value={sharePhoneNumber}
                        onChange={(event) => onSetSharePhoneNumber(event.target.value)}
                        placeholder="905-555-1234"
                    />
                </label>
            ) : null}
            {starting && isV2 && onSetShareAllowedAccountIds ? (
                <label className="flex min-w-[240px] flex-1 flex-col gap-2 text-sm font-semibold text-secondary max-sm:min-w-0 max-sm:basis-full">
                    Allowed account IDs (optional)
                    <input
                        aria-label="Allowed account IDs"
                        className={fieldClass}
                        value={shareAllowedAccountIds.join(", ")}
                        onChange={(event) =>
                            onSetShareAllowedAccountIds(
                                event.target.value
                                    .split(/[,\s]+/)
                                    .map((id) => id.trim())
                                    .filter(Boolean),
                            )
                        }
                        placeholder="account-uuid-1, account-uuid-2"
                    />
                </label>
            ) : null}
            {canManageCallRecords ? (
                <label className="flex min-w-[240px] flex-1 flex-col gap-2 text-sm font-semibold text-secondary max-sm:min-w-0 max-sm:basis-full">
                    CC email{suffix}
                    <input
                        className={fieldClass}
                        value={shareCcEmail}
                        onChange={(event) => onSetShareCcEmail(event.target.value)}
                        placeholder="staff@centre.ca"
                    />
                </label>
            ) : null}
        </>
    );
}
