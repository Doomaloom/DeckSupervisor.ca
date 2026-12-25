import { useEffect, useState } from 'react';
import { useAuth } from '../../../app/providers/AuthContext';
import type { SwimmingSession } from '../../../lib/serverApi';
import { resultRequest } from '../../../lib/api/results/results';

type Total = { sessionId: string; sessionInstructorId: string; instructor: string; number_of_report_cards: number };

/** Programmers can compare totals across the selected session's centre and term. */
export function TermReportCardTotals({ session, revision }: {
    session: Pick<SwimmingSession, "program_id" | "centre_id" | "season" | "year">;
    revision: number;
}) {
    const { capabilities } = useAuth();
    const programmer = capabilities?.roles.some(role => role.role === 'programmer') ?? false;
    const [totals, setTotals] = useState<Total[] | null>(null);
    const [error, setError] = useState('');
    useEffect(() => {
        let active = true;
        setTotals(null);
        setError('');
        if (!programmer) return;
        void (async () => {
            try {
                if (!session.season || !session.year) throw new Error('The selected session has no term.');
                // Skip superseded mounts before starting the separately authorized read.
                await Promise.resolve();
                if (!active) return;
                const query = new URLSearchParams({ programId: session.program_id, centreId: session.centre_id, season: session.season, year: String(session.year) });
                const result = await resultRequest<{ totals: Total[] | null }>(`/api/report-cards/totals?${query}`);
                if (active) setTotals(result.totals ?? []);
            } catch {
                if (active) setError('Could not load term report card totals.');
            }
        })();
        return () => { active = false; };
    }, [programmer, session, revision]);
    if (!programmer) return null;
    if (error) return <p role="alert">{error}</p>;
    if (!totals) return <p>Loading term totals…</p>;
    const total = totals.reduce((sum, entry) => sum + entry.number_of_report_cards, 0);
    return <details className="rounded-card border border-line bg-accent p-4">
        <summary className="cursor-pointer font-medium">Centre and term totals · {total} saved</summary>
        <dl className="mt-3 grid gap-1 tabular-nums">
            {totals.map(entry => <div className="flex justify-between gap-3 odd:bg-hover/65 px-2 py-1"
                key={`${entry.sessionId}:${entry.sessionInstructorId}`}>
                <dt className="[overflow-wrap:anywhere]">{entry.instructor}</dt>
                <dd>{entry.number_of_report_cards}</dd>
            </div>)}
        </dl>
        {totals.length === 0 && <p>No saved counts in this term.</p>}
    </details>;
}
