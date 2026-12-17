import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { SessionReportCardCounts } from './SessionReportCardCounts';

const mocks = vi.hoisted(() => ({ request: vi.fn(), roster: vi.fn() }));
vi.mock('../../../app/hooks/useCurrentSession', () => ({ useCurrentSession: () => ({ session: { id: 's' } }) }));
vi.mock('../../../app/providers/PrivateWorkspaceContext', () => ({
    usePrivateWorkspace: () => ({ isLocked: false, listRosterHandles: async () => [{ workId: 's' }] }),
}));
vi.mock('../../../lib/serverApi', () => ({
    sessionsApi: { current: async () => ({
        instructors: [
            { id: 'one', display_name: 'Jo', active: true },
            { id: 'two', display_name: 'Dana', active: true },
            { id: 'three', display_name: 'Former', active: false },
        ],
        classes: [{ id: 'a' }, { id: 'b' }],
    }) },
    schematicsV2Api: { get: async () => ({ revision: 2, data: { assignments: [
        { instructorId: 'one', classIds: ['a'] }, { instructorId: 'two', classIds: ['b'] },
    ] } }) },
}));
vi.mock('../../../lib/api/results/results', () => ({ resultRequest: mocks.request }));
vi.mock('../../../shared/rosters/privateRoster', () => ({ loadRostersFromWorkspace: mocks.roster }));
vi.mock('./TermReportCardTotals', () => ({ TermReportCardTotals: () => null }));

beforeEach(() => {
    mocks.request.mockReset().mockResolvedValueOnce({ revision: 0, counts: [] }).mockResolvedValue({ revision: 1 });
    mocks.roster.mockResolvedValue({ updatedAt: 3, students: [
        { class_id: 'a', waitlist: false }, { class_id: 'b', waitlist: true },
    ] });
});

it('shows the first preview separately and saves an explicit zero only for the active waitlist instructor', async () => {
    const user = userEvent.setup();
    render(<SessionReportCardCounts />);
    expect(await screen.findByText('Proposed total: 1')).toBeVisible();
    expect(screen.getByText('No saved counts.')).toBeVisible();
    expect(screen.queryByText(/Session total|No booked students|Former/)).toBeNull();
    expect(screen.getByText('Dana: 0')).toBeVisible();
    await user.click(screen.getByText('Save calculated counts'));
    expect(await screen.findByText('Session total: 1')).toBeVisible();
    expect(screen.getByText('Jo: 1')).toBeVisible();
    expect(screen.getByText('Dana: 0')).toBeVisible();
    expect(mocks.request).toHaveBeenLastCalledWith('/api/sessions/s/report-card-counts', 'PUT', {
        expectedRevision: 0, counts: [{ sessionInstructorId: 'one', count: 1 }, { sessionInstructorId: 'two', count: 0 }],
    });
});

it('requires confirmation and reports no bookings only once the empty replacement is saved', async () => {
    mocks.roster.mockResolvedValue({ updatedAt: 4, students: [], classes: [{ class_id: 'a' }, { class_id: 'b' }] });
    const user = userEvent.setup();
    render(<SessionReportCardCounts />);
    const save = await screen.findByText('Save calculated counts');
    expect(save).toBeDisabled();
    expect(screen.queryByText('No booked students.')).toBeNull();
    await user.click(screen.getByRole('checkbox'));
    await user.click(save);
    expect(await screen.findByText('No booked students.')).toBeVisible();
    expect(screen.getByText('Session total: 0')).toBeVisible();
    expect(mocks.request).toHaveBeenLastCalledWith('/api/sessions/s/report-card-counts', 'PUT', { expectedRevision: 0, counts: [] });
});
