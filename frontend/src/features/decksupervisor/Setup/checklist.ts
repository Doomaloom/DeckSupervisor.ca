import type { SetupProgress } from "../../../lib/api/sessions/setup";
import type { SchematicRecord } from "../../../lib/serverApi";
import type { LoadedSchematicSession } from "../Schematic/SwimmingSchematic";
import { reviewAssignments } from "../Schematic/utils/teachingAssignments";

export type SetupState = {
    detail: LoadedSchematicSession;
    record: SchematicRecord | null;
    progress: SetupProgress;
};

export function checklist({ detail, record, progress }: SetupState) {
    const instructors = detail.instructors.filter(row => row.active !== false)
        .sort((a, b) => a.position - b.position);
    const named = instructors.filter(row => row.display_name.trim());
    const staffed = named.length > 0;
    const { rows, changes, gaps, lockError } = reviewAssignments(
        detail.classes, instructors, record?.data.assignments ?? [],
    );
    const confirmed = !!record && record.revision === progress.acceptedRevision;
    const complete = staffed && rows.length > 0 && !!record &&
        !lockError && !changes.length && (!gaps || confirmed);

    return {
        instructors, named, staffed, complete, confirmed,
        count: rows.length,
        warning: record && !lockError ? gaps : "",
        differences: changes,
        next: !staffed ? "instructors" : "schematic",
    } as const;
}
