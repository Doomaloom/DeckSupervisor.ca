import type { StoredSessionEntry } from "../../../../lib/storage/sessionStorage";
import { getSessionListDisplayMeta } from "../utils/sessionCollections";

export default function SessionSummaryCard({ currentSession }: { currentSession: StoredSessionEntry }) {
    const meta = getSessionListDisplayMeta(currentSession);
    return (
        <div className="mb-4">
            <h3 className="text-lg font-semibold">{meta.title}</h3>
            <p>{meta.startDate} - {meta.endDate}</p>
            <p>{meta.instructorCount} instructors</p>
            {meta.rosterFileName && <p>Roster: {meta.rosterFileName}</p>}
            {meta.location && <p>Location: {meta.location}</p>}
            {meta.sourceLocations.length > 1 && (
                <p className="text-sm text-secondary/70">
                    Includes: {meta.sourceLocations.join(", ")}
                </p>
            )}
        </div>
    );
}
