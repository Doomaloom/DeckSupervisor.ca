import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../../app/providers/AuthContext";
import { ActionButton, EmptyState, Notice, PageShell } from "../../general-components";
import {
    coverageApi,
    type CoverageHistoryEntry,
    type CoverageFamily,
    type MyCoverageResponse,
    type CoverageRequestItem,
    type SessionShiftsResponse,
    fetchInstructorSessions,
    sessionsApi,
    type SwimmingCentre,
} from "../../lib/serverApi";
import { useOptionalInstructorSession } from "../instructor/session/InstructorSessionContext";
import {
    managesSwimming,
    SWIMMING,
    type WorkflowCapabilities,
} from "../../state/api/accounts/accountCapabilities";
import {
    type SessionOption,
    type DutyOfferDraft,
    isConflictError,
    formatErrorMessage,
    parseShiftDates,
    coverageSessionOptions,
    nextCoverageChange,
} from "./coverageSchedule";
import { IncomingOffersSection, ActiveCoverageSection, OutgoingArrangedSection } from "./CoverageOffers";
import { SessionShiftsSection } from "./SessionShifts";
import { CoverageHistorySection, VacanciesSection } from "./CoverageHistory";

export type CoveragePageProps = {
    userId?: string;
    sessionId?: string;
    workspace?: "instructor";
};

type ActionBanner = {
    tone: "success" | "warning" | "danger" | "info";
    text: string;
    isConflict?: boolean;
};

const requestMessages = {
    accept: {
        success: { tone: "success", text: "Coverage offer accepted." },
        failure: "Could not accept coverage offer.",
    },
    decline: {
        success: { tone: "info", text: "Coverage offer declined." },
        failure: "Could not decline coverage offer.",
    },
    cancel: {
        success: { tone: "info", text: "Coverage request cancelled." },
        failure: "Could not cancel coverage request.",
    },
    revoke: {
        success: { tone: "warning", text: "Coverage revoked by manager." },
        failure: "Could not revoke coverage request.",
    },
} as const;

function CoverageWorkspace({
    userId,
    initialSessionId,
    workflowCapabilities,
    canReviewVacancies,
    workspace,
}: {
    userId: string;
    initialSessionId: string;
    workflowCapabilities: WorkflowCapabilities;
    canReviewVacancies: boolean;
    workspace?: CoveragePageProps["workspace"];
}) {
    const isSupervisor = workspace !== "instructor" && workflowCapabilities.supervisor;
    const isInstructor = workflowCapabilities.instructor;
    const reloadInstructorCoverage = useOptionalInstructorSession()?.reloadCoverage;

    const [banner, setBanner] = useState<ActionBanner | null>(null);
    const [busyKey, setBusyKey] = useState("");

    const [mineData, setMineData] = useState<MyCoverageResponse>();
    const [nowMs, setNowMs] = useState(Date.now);
    const [mineLoading, setMineLoading] = useState(true);
    const [mineError, setMineError] = useState("");
    const [mineTick, setMineTick] = useState(0);

    const [sessions, setSessions] = useState<SessionOption[]>([]);
    const [sessionsError, setSessionsError] = useState("");
    const [centres, setCentres] = useState<SwimmingCentre[]>([]);
    const [selectedSessionId, setSelectedSessionId] = useState(initialSessionId);

    useEffect(() => {
        if (initialSessionId) {
            setSelectedSessionId(initialSessionId);
        }
    }, [initialSessionId]);
    const [sessionDetail, setSessionDetail] = useState<SessionShiftsResponse>();
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState("");
    const [detailTick, setDetailTick] = useState(0);
    const [sessionsTick, setSessionsTick] = useState(-1);
    const accessEpoch = useRef(0);

    const [datesInput, setDatesInput] = useState("");
    const [dutyDrafts, setDutyDrafts] = useState<Record<string, DutyOfferDraft>>({});

    const [historyProgramId, setHistoryProgramId] = useState(SWIMMING);
    const [historyCentreId, setHistoryCentreId] = useState("");
    const [historyFamilies, setHistoryFamilies] = useState<CoverageFamily[]>([]);
    const [historyFamilyId, setHistoryFamilyId] = useState("");
    const [historyFrom, setHistoryFrom] = useState("");
    const [historyTo, setHistoryTo] = useState("");
    const [historyEntries, setHistoryEntries] = useState<CoverageHistoryEntry[]>();
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historyError, setHistoryError] = useState("");
    const [historyTick, setHistoryTick] = useState(0);

    useEffect(() => {
        let active = true;
        setMineLoading(true);
        setMineError("");
        coverageApi
            .mine()
            .then((res) => {
                if (!active) return;
                setMineData({
                    offers: res?.offers ?? [],
                    active: res?.active ?? [],
                    arranged: res?.arranged ?? [],
                });
            })
            .catch((err) => {
                if (!active) return;
                setMineError(formatErrorMessage(err, "Could not load coverage items."));
            })
            .finally(() => {
                if (active) setMineLoading(false);
            });
        return () => {
            active = false;
        };
    }, [userId, mineTick]);

    const reloadSessionAccess = useCallback(() => {
        // Invalidate in-flight responses before clearing expired shift details.
        accessEpoch.current += 1;
        setSessions([]);
        setSessionDetail(undefined);
        setDutyDrafts({});
        setDetailTick((n) => n + 1);
        reloadInstructorCoverage?.();
    }, [reloadInstructorCoverage]);

    useEffect(() => {
        const { accessChangesAt, next } = nextCoverageChange(sessions, mineData, nowMs);
        if (!Number.isFinite(next)) return;
        // Timeouts use a signed 32-bit delay. For later deadlines, wake
        // early and reschedule without making another network request.
        const timer = window.setTimeout(() => {
            const now = Date.now();
            setNowMs(now);
            if (accessChangesAt <= now) reloadSessionAccess();
            if (next <= now) setMineTick((n) => n + 1);
        }, Math.max(0, Math.min(next - Date.now(), 2_147_483_647)));
        return () => window.clearTimeout(timer);
    }, [mineData, nowMs, sessions, reloadSessionAccess]);

    useEffect(() => {
        let active = true;
        const epoch = accessEpoch.current;
        setSessionsError("");
        const loadSessions = async () => {
            const [supervisor, instructor] = await Promise.all([
                isSupervisor ? sessionsApi.mine() : undefined,
                isInstructor ? fetchInstructorSessions() : undefined,
            ]);
            if (!active || accessEpoch.current !== epoch) return;
            const options = coverageSessionOptions(supervisor?.sessions ?? [], instructor?.sessions ?? []);
            setSessions([...options.values()]);
            setSessionsTick(detailTick);
            setCentres(supervisor?.centres ?? []);
            setSelectedSessionId((current) =>
                options.has(current) ? current : (options.keys().next().value ?? "")
            );
        };
        void loadSessions().catch((err) => {
            if (active && accessEpoch.current === epoch) setSessionsError(formatErrorMessage(err, "Could not load sessions."));
        });
        return () => {
            active = false;
        };
    }, [isSupervisor, isInstructor, userId, detailTick]);

    const selectedDeadline = sessions.find((session) => session.id === selectedSessionId)?.windowEnd;
    useEffect(() => {
        // Wait for this refresh to confirm access before reading the selected shift.
        if (!selectedSessionId || sessionsTick !== detailTick) {
            setSessionDetail(undefined);
            setDetailError("");
            setDetailLoading(false);
            return;
        }
        let active = true;
        const epoch = accessEpoch.current;
        setSessionDetail(undefined);
        setDetailLoading(true);
        setDetailError("");
        coverageApi
            .sessionShifts(selectedSessionId)
            .then((res) => {
                const expired = selectedDeadline && Date.now() >= Date.parse(selectedDeadline);
                if (!active || accessEpoch.current !== epoch || expired) return;
                setSessionDetail(res);
            })
            .catch((err) => {
                if (!active || accessEpoch.current !== epoch) return;
                setDetailError(
                    formatErrorMessage(err, "Could not load session shifts."),
                );
            })
            .finally(() => {
                if (active && accessEpoch.current === epoch) setDetailLoading(false);
            });
        return () => {
            active = false;
        };
    }, [selectedSessionId, userId, detailTick, sessionsTick, selectedDeadline]);

    const loadHistory = useCallback(
        async (isStillActive: () => boolean) => {
            if (!isSupervisor || !historyProgramId.trim()) return;
            setHistoryLoading(true);
            setHistoryEntries(undefined);
            setHistoryError("");
            try {
                const res = await coverageApi.history({
                    programId: historyProgramId.trim(),
                    centreId: historyCentreId || undefined,
                    familyId: historyFamilyId || undefined,
                    from: historyFrom || undefined,
                    to: historyTo || undefined,
                });
                if (!isStillActive()) return;
                setHistoryEntries(res?.history ?? []);
                setHistoryFamilies(res?.families ?? []);
            } catch (err) {
                if (!isStillActive()) return;
                setHistoryError(
                    formatErrorMessage(err, "Could not load coverage history."),
                );
            } finally {
                if (isStillActive()) setHistoryLoading(false);
            }
        },
        [isSupervisor, historyProgramId, historyCentreId, historyFamilyId, historyFrom, historyTo],
    );

    useEffect(() => {
        if (!isSupervisor) {
            setHistoryEntries(undefined);
            setHistoryError("");
            return;
        }
        let active = true;
        void loadHistory(() => active);
        return () => {
            active = false;
        };
    }, [isSupervisor, userId, historyTick, loadHistory]);

    const reloadAll = useCallback(() => {
        setMineTick((n) => n + 1);
        setDetailTick((n) => n + 1);
        if (isSupervisor) {
            setHistoryTick((n) => n + 1);
        }
    }, [isSupervisor]);

    const handleRequestFailure = useCallback(
        (err: unknown, fallback: string) => {
            if (isConflictError(err)) {
                setBanner({
                    tone: "warning",
                    text: "This coverage request changed before your action completed (409 stale version). Reloaded latest data — please review and try again.",
                    isConflict: true,
                });
                reloadAll();
                return;
            }
            setBanner({
                tone: "danger",
                text: formatErrorMessage(err, fallback),
            });
        },
        [reloadAll],
    );

    async function respondToRequest(action: keyof typeof requestMessages, item: CoverageRequestItem) {
        const { success, failure } = requestMessages[action];
        setBusyKey(item.id);
        setBanner(null);
        try {
            await coverageApi[action](item.id, item.version);
            setBanner(success);
            // Declining a pending offer leaves existing teaching access unchanged.
            if (action !== "decline") reloadInstructorCoverage?.();
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, failure);
        } finally {
            setBusyKey("");
        }
    }

    const handleMaterialise = async (event: FormEvent) => {
        event.preventDefault();
        if (!selectedSessionId) return;
        const dates = parseShiftDates(datesInput);
        if (dates.length === 0) return;
        setBusyKey("materialise");
        setBanner(null);
        try {
            const res = await coverageApi.materialiseShifts(selectedSessionId, dates);
            setDatesInput("");
            setBanner({
                tone: "success",
                text: `Materialised ${res?.created ?? 0} shift(s).`,
            });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not materialise shifts.");
        } finally {
            setBusyKey("");
        }
    };

    const handleCancelShift = async (shiftId: string) => {
        setBusyKey(`cancel-shift:${shiftId}`);
        setBanner(null);
        try {
            await coverageApi.cancelShift(shiftId);
            setBanner({ tone: "info", text: "Shift cancelled." });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not cancel shift.");
        } finally {
            setBusyKey("");
        }
    };

    const handleOfferCoverage = async (dutyId: string) => {
        const draft = dutyDrafts[dutyId];
        if (!draft || !draft.substituteAccountId.trim()) return;
        setBusyKey(`offer:${dutyId}`);
        setBanner(null);
        try {
            await coverageApi.offer(dutyId, {
                substitute_account_id: draft.substituteAccountId.trim(),
                ...(draft.meetingIds.length > 0
                    ? { meeting_ids: draft.meetingIds }
                    : {}),
                ...(draft.replacesId ? { replaces_id: draft.replacesId } : {}),
            });
            setDutyDrafts((prev) => ({
                ...prev,
                [dutyId]: { substituteAccountId: "", meetingIds: [], replacesId: "" },
            }));
            setBanner({ tone: "success", text: "Coverage offer sent." });
            reloadAll();
        } catch (err) {
            handleRequestFailure(err, "Could not offer coverage.");
        } finally {
            setBusyKey("");
        }
    };

    const handleStartReplacement = (dutyId: string, requestId: string) => {
        setDutyDrafts((prev) => ({
            ...prev,
            [dutyId]: {
                substituteAccountId: prev[dutyId]?.substituteAccountId ?? "",
                meetingIds: sessionDetail?.coverage_meetings
                    .filter((meeting) => meeting.request_id === requestId)
                    .map((meeting) => meeting.meeting_id) ?? [],
                replacesId: requestId,
            },
        }));
    };

    return (
        <PageShell maxWidth="6xl" className="min-w-0 [overflow-wrap:anywhere]" data-testid="coverage-page">
            <header className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-bold text-secondary">
                        Session Sharing &amp; Coverage
                    </h1>
                    <p className="text-sm text-secondary/75">
                        Review coverage offers, 30-minute access windows, shift duties, and audit history.
                    </p>
                </div>
                <ActionButton size="sm" variant="outline" onClick={reloadAll}>
                    Reload
                </ActionButton>
            </header>

            {banner && (
                <Notice tone={banner.tone} role="alert">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>{banner.text}</span>
                        {banner.isConflict && (
                            <ActionButton size="sm" variant="outline" onClick={reloadAll}>
                                Reload latest
                            </ActionButton>
                        )}
                    </div>
                </Notice>
            )}

            <IncomingOffersSection
                offers={mineData?.offers}
                loading={mineLoading}
                error={mineError}
                busyId={busyKey}
                onRetry={() => setMineTick((n) => n + 1)}
                onAccept={(item) => respondToRequest("accept", item)}
                onDecline={(item) => respondToRequest("decline", item)}
                nowMs={nowMs}
            />

            <ActiveCoverageSection
                activeItems={mineData?.active}
                loading={mineLoading}
                busyId={busyKey}
                onCancel={(item) => respondToRequest("cancel", item)}
                nowMs={nowMs}
            />

            <OutgoingArrangedSection
                arranged={mineData?.arranged}
                loading={mineLoading}
                busyId={busyKey}
                onCancel={(item) => respondToRequest("cancel", item)}
                nowMs={nowMs}
            />

            <SessionShiftsSection
                sessions={sessions}
                sessionsError={sessionsError}
                selectedSessionId={selectedSessionId}
                onSelectSession={setSelectedSessionId}
                sessionDetail={sessionDetail}
                loadingDetail={detailLoading}
                detailError={detailError}
                datesInput={datesInput}
                onDatesInputChange={setDatesInput}
                onMaterialise={handleMaterialise}
                onCancelShift={handleCancelShift}
                dutyDrafts={dutyDrafts}
                onDutyDraftChange={(dutyId, next) =>
                    setDutyDrafts((prev) => ({ ...prev, [dutyId]: next }))
                }
                onOfferCoverage={handleOfferCoverage}
                onRevokeRequest={(item) => respondToRequest("revoke", item)}
                onStartReplacement={handleStartReplacement}
                busyKey={busyKey}
            />

            {isSupervisor && (
                <CoverageHistorySection
                    centres={centres}
                    families={historyFamilies}
                    familyId={historyFamilyId}
                    onFamilyIdChange={setHistoryFamilyId}
                    programId={historyProgramId}
                    centreId={historyCentreId}
                    fromDate={historyFrom}
                    toDate={historyTo}
                    onProgramIdChange={setHistoryProgramId}
                    onCentreIdChange={setHistoryCentreId}
                    onFromDateChange={setHistoryFrom}
                    onToDateChange={setHistoryTo}
                    onLoadHistory={(e) => {
                        e.preventDefault();
                        setHistoryTick((n) => n + 1);
                    }}
                    entries={historyEntries}
                    loading={historyLoading}
                    error={historyError}
                />
            )}
            {isSupervisor && canReviewVacancies && (
                <VacanciesSection from={historyFrom} to={historyTo} refresh={historyTick} />
            )}
        </PageShell>
    );
}

export function CoveragePage({
    userId: propUserId,
    sessionId: propSessionId,
    workspace,
}: CoveragePageProps = {}) {
    const { user, capabilities, workflowCapabilities, loading } = useAuth();
    const [searchParams] = useSearchParams();

    const effectiveUserId = propUserId ?? user?.id ?? "";
    const initialSessionId = propSessionId ?? searchParams.get("session") ?? "";

    if (loading && !propUserId) {
        return (
            <PageShell maxWidth="6xl">
                <p role="status">Loading coverage…</p>
            </PageShell>
        );
    }

    if (!effectiveUserId) {
        return (
            <PageShell maxWidth="6xl">
                <EmptyState title="Sign in required">
                    Sign in to view coverage offers, access windows, and shift duties.
                </EmptyState>
            </PageShell>
        );
    }

    if (!capabilities || !(workflowCapabilities.instructor || workflowCapabilities.supervisor)) {
        return (
            <PageShell maxWidth="6xl">
                <EmptyState>Coverage is unavailable for this account.</EmptyState>
            </PageShell>
        );
    }

    return (
        <CoverageWorkspace
            key={effectiveUserId}
            userId={effectiveUserId}
            initialSessionId={initialSessionId}
            workspace={workspace}
            canReviewVacancies={managesSwimming(capabilities)}
            workflowCapabilities={workflowCapabilities}
        />
    );
}

export default CoveragePage;
