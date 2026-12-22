import { useState } from 'react';
import HandoffPanel from '../../decksupervisor/Rosters/HandoffPanel';
import { PageShell } from '../../../general-components';
import { useAuth } from '../../../app/providers/AuthContext';
import { useInstructorSession } from '../session/InstructorSessionContext';
import { useCsvImportFlow } from '../../../app/csv-import/CsvImportFlowContext';
import { formatSessionDisplayName } from '../../../shared/session/sessionLabels';
import { ResultsView } from '../../results';

export function InstructorResults() {
    const [rosterRevision, setRosterRevision] = useState(0);
    const { session, sessionId, loading, classes } = useInstructorSession();
    const { user, capabilities } = useAuth();
    const { requestCsvFile } = useCsvImportFlow();
    // Both the handoff and Results must use the same assignment list.
    const assignedClassIds = session && !loading ? classes.map(course => course.id) : [];
    const uploadCsv = (done: () => void) => {
        if (!session) return;
        requestCsvFile({
            sessionId: session.id,
            label: formatSessionDisplayName({
                sessionDay: session.session_day,
                sessionSeason: session.session_season,
                sessionYear: session.session_year,
                startDate: session.start_date,
                sessionStartTime24: session.session_start_time24 ?? null,
                sessionEndTime24: session.session_end_time24 ?? null,
                fallback: 'this session',
            }),
            onImported: done,
        });
    };
    return (
        <PageShell>
            {loading ? (
                <p>Loading session…</p>
            ) : session ? (
                <>
                    {capabilities && (
                        <HandoffPanel
                            sessionId={session.id}
                            claimOnly
                            allowedClassIds={assignedClassIds}
                            onClaimedRoster={() => setRosterRevision(n => n + 1)}
                        />
                    )}
                    <ResultsView
                        newMode={!!capabilities}
                        key={`${user?.id}:${sessionId}:${rosterRevision}`}
                        ownClassIds={assignedClassIds}
                        onUploadCsv={capabilities ? undefined : uploadCsv}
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
