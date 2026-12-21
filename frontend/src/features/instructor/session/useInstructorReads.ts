import { useCallback, useMemo } from "react";
import type { InstructorClass, InstructorSchedule } from "../../../lib/serverApi";
import { loadInstructorClasses, loadInstructorSessions, selectInstructorGeneration, StaleInstructorRead } from "../../../state/api/staffing/instructorReads";
import { useAppSelector } from "../../../state/hooks";

/** A read that no longer matters (the identity moved on). The provider ignores it; the new generation starts the view again. */
export const isIgnorableRead = (cause: unknown) => cause instanceof StaleInstructorRead;

export type InstructorReads = {
    /** Changes whenever the reads must start over (the identity generation). "wait": not allowed to read yet. */
    key: string;
    sessions: (accessRevision?: number, classesFor?: string) => Promise<InstructorSchedule>;
    classes: (sessionId: string, accessRevision?: number) => Promise<InstructorClass[]>;
};

/**
 * The provider's two reads, through the shared loader outside the store (`state/api/staffing/instructorReads.ts`),
 * keyed by the identity generation. They wait until identity and selections are resolved and the user is
 * signed in. The instructor's selected session is NOT in the store (`instructor-session:<userId>`): it stays
 * with the provider; the supervisor's selection (none, unrepresentable) does not matter here.
 */
export function useInstructorReads(): InstructorReads {
    const generation = useAppSelector(selectInstructorGeneration);
    const sessions = useCallback(
        (accessRevision?: number, classesFor?: string) => loadInstructorSessions(generation!, accessRevision, classesFor),
        [generation],
    );
    const classes = useCallback(
        (sessionId: string, accessRevision?: number) => loadInstructorClasses(generation!, sessionId, accessRevision).then((r) => r.classes),
        [generation],
    );
    return useMemo(() => ({ key: generation === null ? "wait" : String(generation), sessions, classes }), [generation, sessions, classes]);
}
