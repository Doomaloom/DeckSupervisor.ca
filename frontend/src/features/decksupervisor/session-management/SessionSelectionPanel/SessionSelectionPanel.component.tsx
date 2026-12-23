import type { StoredSessionEntry } from "../../../../lib/storage/sessionStorage";
import SessionListCard from "../SessionListCard/SessionListCard.component";
import { groupSessionsByTerm } from "../utils/sessionCollections";

type Props = {
    sessions: StoredSessionEntry[];
    currentSessionId: string;
    onSelectSession: (session: StoredSessionEntry) => void;
};

export default function SessionSelectionPanel({ sessions, currentSessionId, onSelectSession }: Props) {
    return (
        <div className="w-full max-w-5xl min-w-0">
            <h2 className="text-2xl font-semibold text-secondary">Select Existing Session</h2>
            {sessions.length === 0 ? (
                <p className="mt-4 font-semibold text-secondary">No existing sessions.</p>
            ) : (
                <div className="mt-3 min-w-0 overflow-hidden rounded-card border-2 border-secondary/20 bg-accent p-4 shadow-md">
                    <div className="min-h-[20rem] max-h-[calc(100vh-14rem)] overflow-y-auto overflow-x-hidden pr-1">
                        <div className="flex min-w-0 flex-col gap-6">
                            {groupSessionsByTerm(sessions).map((group) => (
                                <section key={group.key} className="min-w-0">
                                    <h3 className="mb-3 text-lg font-semibold text-secondary">{group.label}</h3>
                                    <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
                                        {group.items.map((session) => (
                                            <SessionListCard
                                                key={session.id}
                                                session={session}
                                                isCurrent={currentSessionId === session.id}
                                                onClick={() => onSelectSession(session)}
                                            />
                                        ))}
                                    </div>
                                </section>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
