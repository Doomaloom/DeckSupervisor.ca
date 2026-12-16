import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TermReportCardTotals } from './TermReportCardTotals';
const api = vi.hoisted(() => ({ current: vi.fn(), request: vi.fn() }));
vi.mock('../../../app/providers/AuthContext', () => ({ useAuth: () => ({ capabilities: { roles: [{ role: 'programmer' }] } }) }));
vi.mock('../../../lib/serverApi', () => ({ sessionsApi: { current: api.current } }));
vi.mock('../../../lib/api/results/results', () => ({ resultRequest: api.request }));
it('shows the centre and term total across sessions', async () => {
    api.current.mockResolvedValue({ session: { program_id: 'program', centre_id: 'centre', season: 'Winter', year: 2040 } });
    api.request.mockResolvedValue({ totals: [
        { sessionId: 'one', sessionInstructorId: 'a', instructor: 'A', number_of_report_cards: 7 },
        { sessionId: 'two', sessionInstructorId: 'b', instructor: 'B', number_of_report_cards: 5 },
    ] });
    render(<TermReportCardTotals sessionId="one" />);
    expect(await screen.findByText('Term total: 12')).toBeVisible();
    expect(api.request).toHaveBeenCalledWith('/api/report-cards/totals?programId=program&centreId=centre&season=Winter&year=2040');
});
