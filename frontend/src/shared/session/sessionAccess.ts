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

// Oversight grants management access, but only active supervision outranks a teaching assignment.
export function getSessionRole(session: SwimmingSession, now = Date.now()): "Supervisor" | "Instructor" | "Oversight" | undefined {
    const access = getSessionAccess(session, now);
    if (access.canSubmitReports) return "Supervisor";
    if (access.canWriteNotes) return "Instructor";
    if (access.canReadReports) return "Oversight";
}

// Re-render at the next access boundary and when a suspended tab becomes active again.
export function useSessionAccessTime(rows: readonly SwimmingSessionAccessSources[] | undefined): number {
    const [revision, refresh] = useReducer((count: number) => count + 1, 0);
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
    }, [next, revision]);

    return now;
}
