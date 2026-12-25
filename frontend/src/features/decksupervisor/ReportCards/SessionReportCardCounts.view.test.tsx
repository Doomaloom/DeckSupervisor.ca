import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { SessionReportCardCounts } from './SessionReportCardCounts';

const mocks = vi.hoisted(() => ({ request: vi.fn(), roster: vi.fn(), detail: {
        instructors: [
            { id: 'one', display_name: 'Jo', active: true },
            { id: 'two', display_name: 'Dana', active: true },
            { id: 'three', display_name: 'Former', active: false },
        ],
        classes: [{ id: 'a' }, { id: 'b' }],
    } }));
vi.mock('../../../app/hooks/useCurrentSession', () => ({ useCurrentSession: () => ({ session: { id: 's' }, detail: mocks.detail }) }));
vi.mock('../../../app/providers/PrivateWorkspaceContext', () => ({
    usePrivateWorkspace: () => ({ isLocked: false, listRosterHandles: async () => [{ workId: 's' }] }),
}));
vi.mock('../../../lib/serverApi', () => ({
    rosterEditsApi: { list: async () => ({ classes: [], enrolments: [] }) },
    schematicsApi: { get: async () => ({ revision: 2, data: { assignments: [
        { instructorId: 'one', classIds: ['a'] }, { instructorId: 'two', classIds: ['b'] },
    ] } }) },
}));
vi.mock(import('../../../lib/api/results/results'), async original => ({
    ...await original(), resultRequest: mocks.request,
}));
vi.mock(import('../../../shared/rosters/privateRoster'), async original => ({
    ...await original(), loadRostersFromWorkspace: mocks.roster,
}));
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
    expect(await screen.findByRole('heading', { name: 'Payroll total 1' })).toBeVisible();
    expect(screen.queryByText(/Session total|No booked students|Former/)).toBeNull();
    expect(screen.queryByText(/instructors? changed/)).toBeNull();
    expect(screen.getByRole('group', { name: 'Payroll total for Dana: 0' })).toBeVisible();
    await user.click(await screen.findByText('Review and save'));
    expect(screen.getByText('No saved counts.')).toBeVisible();
    expect(screen.queryByRole('columnheader', { name: 'Saved' })).toBeNull();
    expect(screen.getByRole('row', { name: 'Jo 1' })).toBeVisible();
    expect(screen.getByRole('row', { name: 'Total 1' })).toBeVisible();
    await user.click(screen.getByText('Save calculated counts'));
    expect(await screen.findByText('Counts saved')).toBeVisible();
    expect(screen.getByRole('group', { name: 'Payroll total for Jo: 1' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Payroll total for Dana: 0' })).toBeVisible();
    expect(mocks.request).toHaveBeenLastCalledWith('/api/sessions/s/report-card-counts', 'PUT', {
        expectedRevision: 0, counts: [{ sessionInstructorId: 'one', count: 1 }, { sessionInstructorId: 'two', count: 0 }],
    });
});

it('distinguishes saved zero counts from instructors without a saved entry', async () => {
    mocks.request.mockReset().mockResolvedValueOnce({ revision: 2, counts: [{ sessionInstructorId: 'two', count: 0 }] });
    render(<SessionReportCardCounts />);
    expect(await screen.findByText('1 instructor changed')).toBeVisible();
    await userEvent.click(screen.getByText('Review and save'));
    expect(screen.getByRole('columnheader', { name: 'Saved' })).toBeVisible();
    expect(screen.getByRole('row', { name: 'Jo Unsaved 1' })).toBeVisible();
    expect(screen.getByRole('row', { name: 'Dana 0 0' })).toBeVisible();
    expect(screen.getByRole('row', { name: 'Total 0 1' })).toBeVisible();
});

it('counts the booked class when the import also covered an empty active class', async () => {
    mocks.roster.mockResolvedValue({ updatedAt: 4, loadedClassIds: ['a', 'b'], students: [{ class_id: 'a', waitlist: false }] });
    render(<SessionReportCardCounts />);
    expect(await screen.findByText('Review and save')).toBeVisible();
    expect(screen.getByRole('group', { name: 'Payroll total for Jo: 1' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Payroll total for Dana: 0' })).toBeVisible();
});

it('blocks review if the import omitted an active class', async () => {
    mocks.roster.mockResolvedValue({ updatedAt: 4, loadedClassIds: ['a'], students: [{ class_id: 'a', waitlist: false }] });
    render(<SessionReportCardCounts />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The roster does not account for every active class');
    expect(screen.queryByText('Review and save')).toBeNull();
    expect(mocks.request).toHaveBeenCalledTimes(1);
});

it.each([
    { source: 'import', coverage: { loadedClassIds: ['a', 'b'] } },
    { source: 'handoff', coverage: { classes: [{ class_id: 'a' }, { class_id: 'b' }] } },
])('requires confirmation before saving an empty $source and only then reports no bookings', async ({ coverage }) => {
    mocks.roster.mockResolvedValue({ updatedAt: 4, students: [], ...coverage });
    const user = userEvent.setup();
    render(<SessionReportCardCounts />);
    await user.click(await screen.findByText('Review and save'));
    const save = await screen.findByText('Save calculated counts');
    expect(save).toBeDisabled();
    expect(screen.getByRole('row', { name: 'Dana 0' })).toBeVisible();
    expect(screen.getByRole('row', { name: 'Jo 0' })).toBeVisible();
    expect(screen.queryByText('No booked students.')).toBeNull();
    await user.click(screen.getByRole('checkbox'));
    await user.click(save);
    expect(await screen.findByText('No booked students.')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Payroll total 0' })).toBeVisible();
    expect(mocks.request).toHaveBeenLastCalledWith('/api/sessions/s/report-card-counts', 'PUT', { expectedRevision: 0, counts: [] });
});
