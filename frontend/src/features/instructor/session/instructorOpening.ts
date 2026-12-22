import { createContext } from "react";
import type { AccountCapabilities, InstructorSchedule } from "../../../lib/serverApi";
import { loadInstructorSessions } from "../../../state/api/staffing/instructorReads";

export type InstructorOpening = {
    account: AccountCapabilities;
    generation: number;
    sessionId: string;
    imported: boolean;
    schedule: Promise<InstructorSchedule>;
};

export const InstructorOpeningContext = createContext<(() => InstructorOpening | undefined) | null>(null);

// Matching a private roster leaves the schedule unchanged. Start its read now
// so My Classes only waits for the slower of the two operations. Register the
// handoff immediately so a blur, lock or session write during import cancels it.
export function beginInstructorOpening(
    handoff: { offer: (value: InstructorOpening) => void },
    account: AccountCapabilities,
    generation: number,
    sessionId: string,
) {
    const schedule = loadInstructorSessions(generation, 0, sessionId, Symbol());
    // A cancelled import may never reach My Classes. A consumed rejection
    // still goes through the page's usual error and manual retry path.
    void schedule.catch(() => {});
    const opening = { account, generation, sessionId, imported: false, schedule };
    handoff.offer(opening);
    return () => { opening.imported = true; };
}
