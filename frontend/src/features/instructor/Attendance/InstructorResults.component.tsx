import { useState } from 'react';
import HandoffPanel from '../../decksupervisor/Rosters/HandoffPanel';
import { PageShell } from '../../../general-components';
import { useAuth } from '../../../app/providers/AuthContext';
import { useInstructorSession } from '../session/InstructorSessionContext';
import { ResultsView } from '../../results';

export function InstructorResults() {
    const [rosterRevision, setRosterRevision] = useState(0);
    const { session, sessionId, loading, classes } = useInstructorSession();
    const { user } = useAuth();
    // Both the handoff and Results must use the same assignment list.
    const assignedClassIds = session && !loading ? classes.map(course => course.id) : [];
    return (
        <PageShell>
            {loading ? (
                <p>Loading session…</p>
            ) : session ? (
                <>
                    <HandoffPanel
                        sessionId={session.id}
                        claimOnly
                        allowedClassIds={assignedClassIds}
                        onClaimedRoster={() => setRosterRevision(n => n + 1)}
                    />
                    <ResultsView
                        key={`${user?.id}:${sessionId}:${rosterRevision}`}
                        ownClassIds={assignedClassIds}
                        session={{
                            ...session,
                            team_id: null,
                            created_by: '',
                            source_locations: [],
                            instructors: [],
                            session_start_time24: session.session_start_time24 ?? null,
                            session_end_time24: session.session_end_time24 ?? null,
                        }}
                    />
                </>
            ) : (
                <p>Select an instructor session to view attendance and results.</p>
            )}
        </PageShell>
    );
}
