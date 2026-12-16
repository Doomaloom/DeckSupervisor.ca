import { useEffect, useState } from 'react';
import { useAuth } from '../../../app/providers/AuthContext';
import { sessionsApi } from '../../../lib/serverApi';
import { resultRequest } from '../../../lib/api/results/results';

type Total = { sessionId: string; sessionInstructorId: string; instructor: string; number_of_report_cards: number };

/** Programmers can compare totals across the selected session's centre and term. */
export function TermReportCardTotals({ sessionId, revision }: { sessionId: string; revision?: number }) {
    const { capabilities } = useAuth();
    const programmer = capabilities?.roles.some(role => role.role === 'programmer') ?? false;
    const [totals, setTotals] = useState<Total[] | null>(null);
    const [error, setError] = useState('');
    useEffect(() => {
        let active = true;
        setTotals(null);
        setError('');
        if (!programmer || !sessionId) return;
        void (async () => {
            try {
                const { session } = await sessionsApi.current(sessionId);
                if (!session.season || !session.year) throw new Error('The selected session has no term.');
                const query = new URLSearchParams({ programId: session.program_id, centreId: session.centre_id, season: session.season, year: String(session.year) });
                const result = await resultRequest<{ totals: Total[] }>(`/api/report-cards/totals?${query}`);
                if (active) setTotals(result.totals);
            } catch {
                if (active) setError('Could not load term report card totals.');
            }
        })();
        return () => { active = false; };
    }, [programmer, sessionId, revision]);
    if (!programmer || !sessionId) return null;
    return <section>
        <h3>Centre and term totals</h3>
        {error ? <p role="alert">{error}</p> : !totals ? <p>Loading term totals…</p> : <>
            <p>Term total: {totals.reduce((sum, entry) => sum + entry.number_of_report_cards, 0)}</p>
            {totals.map(entry => <p key={`${entry.sessionId}:${entry.sessionInstructorId}`}>{entry.instructor}: {entry.number_of_report_cards}</p>)}
            {totals.length === 0 && <p>No saved counts in this term.</p>}
        </>}
    </section>;
}
