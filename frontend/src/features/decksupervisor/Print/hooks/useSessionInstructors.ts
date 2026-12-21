import { useMemo } from "react";
import type { SessionRecord } from "../../../../app/hooks/useCurrentSession";

export function useSessionInstructors(active: boolean, session: SessionRecord | null) {
    return useMemo(() => active && session ? session.instructors
        .map(instructor => instructor.name.trim())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })) : [], [active, session]);
}
