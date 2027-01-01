import { request } from "../../http/request";
import type { SchematicAssignment } from "../planning/schematics";
import type { SwimmingClass, SwimmingSession, SwimmingSessionInstructor } from "./sessions";

export type ManagedClass = Pick<SwimmingClass,
    "code" | "level" | "session_instructor_id" | "start_time" | "end_time"
> & {
    id: string;
    // Null indicates no confirmed roster. An empty map means zero booked swimmers.
    levels: Record<string, number> | null;
};

export type ManagedSession = Pick<SwimmingSession,
    "id" | "centre_id" | "season" | "year" | "weekday" | "start_date" | "end_date" | "start_time" | "end_time"
> & {
    centre_name: string;
    supervisor_key?: string;
    supervisor: string | null;
    responsible: boolean;
    instructors: Pick<SwimmingSessionInstructor, "id" | "display_name" | "account_id" | "position">[];
    classes: ManagedClass[];
    // Saved layouts allow empty columns with omitted fields.
    assignments: Partial<SchematicAssignment>[] | null;
};

export function managedReviews(signal: AbortSignal) {
    return request<{ sessions: ManagedSession[] }>("/api/sessions/mine?include=reviews", { signal });
}
