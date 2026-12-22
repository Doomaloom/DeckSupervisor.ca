import { Link } from "react-router-dom";
import { ActionButton, Card, EmptyState, Notice } from "../../general-components";
import { type CoverageMineItem, type CoverageRequestItem } from "../../lib/serverApi";
import { formatRoleLabel } from "./coverageSchedule";

function computeAccessPreview(item: CoverageRequestItem): {
    start: string;
    end: string;
} {
    if (item.access_start && item.access_end) {
        return { start: item.access_start, end: item.access_end };
    }
    const startMs = Date.parse(item.shift_starts_at);
    const endMs = Date.parse(item.shift_ends_at);
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
        const previewStartMs = Math.max(Date.now(), startMs - 30 * 60_000);
        const previewEndMs = endMs + 30 * 60_000;
        return {
            start: new Date(previewStartMs).toISOString(),
            end: new Date(previewEndMs).toISOString(),
        };
    }
    return {
        start: item.shift_starts_at,
        end: item.shift_ends_at,
    };
}

function getAccessWindowStatus(
    item: CoverageRequestItem,
    nowMs: number,
): { label: string; badgeClass: string } {
    const startRaw = item.access_start ?? item.shift_starts_at;
    const endRaw = item.access_end ?? item.shift_ends_at;
    const startMs = Date.parse(startRaw);
    const endMs = Date.parse(endRaw);
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
        if (nowMs >= startMs && nowMs < endMs) {
            return {
                label: "In window",
                badgeClass: "border-primary/40 bg-primary/10 text-primary",
            };
        }
        if (nowMs < startMs) {
            return {
                label: `Opens at ${startRaw}`,
                badgeClass: "border-secondary/30 bg-bg text-secondary",
            };
        }
        return {
            label: "Window ended",
            badgeClass: "border-header/40 bg-bg text-header",
        };
    }
    return {
        label: `Opens at ${startRaw}`,
        badgeClass: "border-secondary/30 bg-bg text-secondary",
    };
}

function getCoveredWorkLinks(item: CoverageMineItem) {
    const supervisor = item.role_code === "supervisor";
    const workPath = supervisor ? "/manage-sessions" : "/instructor/my-classes";
    const label = supervisor ? "Open covered supervisor work" : "Open covered instructor work";
    return item.sessions.map((session, index) => ({
        to: `${workPath}?session=${encodeURIComponent(session.id)}`,
        label: item.sessions.length === 1 ? label : `${label} (${session.start_time.slice(0, 5)}, session ${index + 1})`,
    }));
}

function describeContext(item: CoverageMineItem): string {
    const parts = [item.centre_name, item.program_name].filter(Boolean);
    return parts.length > 0 ? parts.join(" · ") : formatRoleLabel(item.role_code);
}

function CoveredClasses({ item }: { item: CoverageMineItem }) {
    if (item.classes.length === 0) return null;
    return (
        <ul className="list-disc pl-5 text-sm text-secondary">
            {item.classes.map((cls) => (
                <li key={cls.id}>
                    {cls.code} · {cls.level} · {cls.start_time.slice(0, 5)}–{cls.end_time.slice(0, 5)}
                </li>
            ))}
        </ul>
    );
}

export function IncomingOffersSection({
    offers,
    loading,
    error,
    busyId,
    onRetry,
    onAccept,
    onDecline,
    nowMs,
}: {
    offers: CoverageMineItem[] | undefined;
    nowMs: number;
    loading: boolean;
    error: string;
    busyId: string;
    onRetry: () => void;
    onAccept: (item: CoverageRequestItem) => void;
    onDecline: (item: CoverageRequestItem) => void;
}) {
    const pendingOffers = (offers ?? []).filter((offer) =>
        offer.status === "pending" && nowMs < Date.parse(offer.expires_at)
    );
    return (
        <section aria-labelledby="incoming-offers-heading" className="flex flex-col gap-3">
            <h2 id="incoming-offers-heading" className="text-xl font-semibold text-secondary">
                Incoming Offers
            </h2>
            {loading && <p role="status">Loading coverage offers…</p>}
            {error && (
                <Notice tone="danger" role="alert">
                    {error}{" "}
                    <ActionButton size="sm" variant="outline" onClick={onRetry}>
                        Retry
                    </ActionButton>
                </Notice>
            )}
            {!loading && !error && pendingOffers.length === 0 && (
                <EmptyState>No pending incoming coverage offers.</EmptyState>
            )}
            {pendingOffers.length > 0 && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {pendingOffers.map((offer) => {
                        const preview = computeAccessPreview(offer);
                        const isBusy = busyId === offer.id;
                        return (
                            <Card key={offer.id} className="flex flex-col gap-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="rounded-full border border-secondary/30 bg-bg px-3 py-1 text-xs font-semibold text-secondary">
                                        {formatRoleLabel(offer.role_code)}
                                    </span>
                                    <span className="text-xs font-semibold text-secondary/75">
                                        v{offer.version}
                                    </span>
                                </div>
                                <p className="text-sm font-semibold text-secondary">
                                    {describeContext(offer)}
                                </p>
                                <CoveredClasses item={offer} />
                                <div className="flex flex-col gap-1 text-xs text-secondary/80">
                                    <span>
                                        Shift: {offer.shift_starts_at} – {offer.shift_ends_at}
                                    </span>
                                    <span>
                                        Access window preview: {preview.start} – {preview.end}
                                    </span>
                                    <span>Expires: {offer.expires_at}</span>
                                    {offer.replaces_id && (
                                        <span>Replacement for request {offer.replaces_id}</span>
                                    )}
                                </div>
                                <div className="flex flex-wrap gap-2 pt-1">
                                    <ActionButton
                                        size="sm"
                                        variant="primary"
                                        disabled={isBusy}
                                        onClick={() => onAccept(offer)}
                                    >
                                        Accept
                                    </ActionButton>
                                    <ActionButton
                                        size="sm"
                                        variant="outline"
                                        disabled={isBusy}
                                        onClick={() => onDecline(offer)}
                                    >
                                        Decline
                                    </ActionButton>
                                </div>
                            </Card>
                        );
                    })}
                </div>
            )}
        </section>
    );
}

export function ActiveCoverageSection({
    activeItems,
    loading,
    busyId,
    onCancel,
    nowMs,
}: {
    activeItems: CoverageMineItem[] | undefined;
    nowMs: number;
    loading: boolean;
    busyId: string;
    onCancel: (item: CoverageRequestItem) => void;
}) {
    const items = (activeItems ?? []).filter((item) =>
        item.access_end && nowMs < Date.parse(item.access_end)
    );
    return (
        <section aria-labelledby="active-coverage-heading" className="flex flex-col gap-3">
            <h2 id="active-coverage-heading" className="text-xl font-semibold text-secondary">
                Active Coverage &amp; 30-Minute Access Window
            </h2>
            {!loading && items.length === 0 && (
                <EmptyState>No active or upcoming accepted coverage.</EmptyState>
            )}
            {items.length > 0 && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {items.map((item) => {
                        const windowStatus = getAccessWindowStatus(item, nowMs);
                        const workLinks = nowMs >= Date.parse(item.access_start ?? "")
                            ? getCoveredWorkLinks(item)
                            : [];
                        const cancellable = nowMs < Date.parse(item.shift_starts_at);
                        const accessStart = item.access_start ?? item.shift_starts_at;
                        const accessEnd = item.access_end ?? item.shift_ends_at;
                        const isBusy = busyId === item.id;
                        return (
                            <Card key={item.id} className="flex flex-col gap-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="rounded-full border border-secondary/30 bg-bg px-3 py-1 text-xs font-semibold text-secondary">
                                        {formatRoleLabel(item.role_code)}
                                    </span>
                                    <span
                                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${windowStatus.badgeClass}`}
                                    >
                                        {windowStatus.label}
                                    </span>
                                </div>
                                <p className="text-sm font-semibold text-secondary">
                                    {describeContext(item)}
                                </p>
                                <CoveredClasses item={item} />
                                <div className="flex flex-col gap-1 text-xs text-secondary/80">
                                    <span>
                                        Access window: {accessStart} – {accessEnd}
                                    </span>
                                    <span>
                                        Shift: {item.shift_starts_at} – {item.shift_ends_at} (v{item.version})
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-3 pt-1">
                                    {workLinks.map((link) => (
                                        <Link
                                            key={link.to}
                                            to={link.to}
                                            className="rounded-2xl bg-primary px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-secondary"
                                        >
                                            {link.label}
                                        </Link>
                                    ))}
                                    {cancellable && (
                                        <ActionButton
                                            size="sm"
                                            variant="outline"
                                            disabled={isBusy}
                                            onClick={() => onCancel(item)}
                                        >
                                            Cancel before start
                                        </ActionButton>
                                    )}
                                </div>
                            </Card>
                        );
                    })}
                </div>
            )}
        </section>
    );
}

export function OutgoingArrangedSection({
    arranged,
    loading,
    busyId,
    onCancel,
    nowMs,
}: {
    arranged: CoverageMineItem[] | undefined;
    nowMs: number;
    loading: boolean;
    busyId: string;
    onCancel: (item: CoverageRequestItem) => void;
}) {
    const items = arranged ?? [];
    return (
        <section aria-labelledby="outgoing-arranged-heading" className="flex flex-col gap-3">
            <h2 id="outgoing-arranged-heading" className="text-xl font-semibold text-secondary">
                Outgoing Arranged Offers
            </h2>
            {!loading && items.length === 0 && (
                <EmptyState>No outgoing arranged coverage offers.</EmptyState>
            )}
            {items.length > 0 && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {items.map((item) => {
                        const cancellable =
                            (item.status === "pending" || item.status === "accepted") &&
                            nowMs < Date.parse(item.shift_starts_at);
                        const isBusy = busyId === item.id;
                        return (
                            <Card key={item.id} className="flex flex-col gap-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-sm font-semibold text-secondary">
                                        {formatRoleLabel(item.role_code)} · {item.status}
                                    </span>
                                    <span className="text-xs font-semibold text-secondary/75">
                                        v{item.version}
                                    </span>
                                </div>
                                <p className="text-xs text-secondary/80">
                                    Substitute: {item.substitute_account_id}
                                </p>
                                <p className="text-xs text-secondary/80">
                                    Shift: {item.shift_starts_at} – {item.shift_ends_at}
                                </p>
                                {cancellable && (
                                    <div className="pt-1">
                                        <ActionButton
                                            size="sm"
                                            variant="outline"
                                            disabled={isBusy}
                                            onClick={() => onCancel(item)}
                                        >
                                            Cancel
                                        </ActionButton>
                                    </div>
                                )}
                            </Card>
                        );
                    })}
                </div>
            )}
        </section>
    );
}
