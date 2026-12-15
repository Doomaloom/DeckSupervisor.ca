import { useEffect, useReducer } from "react";
import type { SwimmingSession, SwimmingSessionAccessSources } from "../../lib/serverApi";

function deadline(value: string | null | undefined): number {
    return value ? Date.parse(value) : NaN;
}

export function getSessionAccess(session: SwimmingSession, now = Date.now()) {
    const responsible = session.access === "responsible";
    const oversight = session.access === "oversight";
    const linked = session.access === "linked" || session.linked === true;
    const supervisorCoverage = deadline(session.supervisorWindowEnd) > now;
    const instructorCoverage = deadline(session.instructorWindowEnd) > now;
    const mode =
        responsible ? "responsible" :
        oversight ? "oversight" :
        supervisorCoverage ? "covering" :
        linked ? "linked" :
        instructorCoverage ? "covering" : "";

    return {
        mode,
        canReadReports: responsible || oversight || supervisorCoverage,
        canSubmitReports: responsible || supervisorCoverage,
        canWriteNotes: responsible || supervisorCoverage || linked || instructorCoverage,
    };
}

// Re-render at the next access boundary and when a suspended tab becomes active again.
export function useSessionAccessTime(rows: readonly SwimmingSessionAccessSources[] | undefined): number {
    const [, refresh] = useReducer((count: number) => count + 1, 0);
    const now = Date.now();
    let next = Infinity;
    for (const row of rows ?? []) {
        for (const value of [row.supervisorWindowEnd, row.instructorWindowEnd, row.windowEnd]) {
            const end = deadline(value);
            if (end > now && end < next) next = end;
        }
    }

    useEffect(() => {
        if (!Number.isFinite(next)) return;
        const timer = window.setTimeout(refresh, Math.min(Math.max(next - Date.now(), 0), 2_147_483_647));
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [next]);

    return now;
}
