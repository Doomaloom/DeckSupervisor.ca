import type { StoredSessionEntry } from "../../../../lib/storage/sessionStorage";
import { getSessionListDisplayMeta } from "../utils/sessionCollections";

type Props = {
    session: StoredSessionEntry;
    isCurrent: boolean;
    onClick: () => void;
};

export default function SessionListCard({ session, isCurrent, onClick }: Props) {
    const meta = getSessionListDisplayMeta(session);
    const textClassName = "min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]";
    return (
        <button
            type="button"
            className={`flex w-full min-w-0 flex-col gap-2 overflow-hidden rounded-card border-2 bg-accent p-5 text-left text-secondary shadow-md transition hover:-translate-y-0.5 ${isCurrent ? "border-secondary" : "border-secondary/20"
                }`}
            onClick={onClick}
        >
            <h3 className={`min-w-0 text-lg font-semibold ${textClassName}`}>
                {meta.title}
            </h3>
            <p className={textClassName}>
                {meta.startDate} - {meta.endDate}
            </p>
            <p className={textClassName}>{meta.instructorCount} instructors</p>
            {meta.rosterFileName
                ? <p className={textClassName}>Roster: {meta.rosterFileName}</p>
                : null}
            {meta.location
                ? (
                    <p className={`text-sm text-secondary/70 ${textClassName}`}>
                        {meta.location}
                    </p>
                )
                : null}
            {meta.sourceLocations.length > 1
                ? (
                    <p className={`text-sm text-secondary/70 ${textClassName}`}>
                        Includes: {meta.sourceLocations.join(", ")}
                    </p>
                )
                : null}
            {isCurrent
                ? <p className={textClassName}>Current session</p>
                : null}
        </button>
    );
}
