import { render, screen } from '@testing-library/react';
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
    mocks.request.mockReset().mockResolvedValue({ revision: 0, counts: [] });
    mocks.roster.mockResolvedValue({ updatedAt: 3, students: [
        { class_id: 'a', waitlist: false }, { class_id: 'b', waitlist: true },
    ] });
});

it('shows zero for the active waitlist instructor and omits inactive instructors', async () => {
    render(<SessionReportCardCounts />);
    expect(await screen.findByRole('heading', { name: 'Total 1' })).toBeVisible();
    expect(screen.queryByText(/Session total|No booked students|Former/)).toBeNull();
    expect(screen.queryByText(/instructors? changed/)).toBeNull();
    expect(screen.getByRole('group', { name: 'Total for Dana: 0' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Total for Jo: 1' })).toBeVisible();
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request).toHaveBeenCalledWith('/api/sessions/s/report-card-counts');
});

it('counts the booked class when the import also covered an empty active class', async () => {
    mocks.roster.mockResolvedValue({ updatedAt: 4, loadedClassIds: ['a', 'b'], students: [{ class_id: 'a', waitlist: false }] });
    render(<SessionReportCardCounts />);
    expect(await screen.findByRole('heading', { name: 'Total 1' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Total for Jo: 1' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Total for Dana: 0' })).toBeVisible();
});

it('withholds totals if the import omitted an active class', async () => {
    mocks.roster.mockResolvedValue({ updatedAt: 4, loadedClassIds: ['a'], students: [{ class_id: 'a', waitlist: false }] });
    render(<SessionReportCardCounts />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The roster does not account for every active class');
    expect(screen.queryByText('Review and save')).toBeNull();
    expect(mocks.request).toHaveBeenCalledTimes(1);
});

it.each([
    { source: 'import', coverage: { loadedClassIds: ['a', 'b'] } },
    { source: 'handoff', coverage: { classes: [{ class_id: 'a' }, { class_id: 'b' }] } },
])('shows zeros for an empty $source', async ({ coverage }) => {
    mocks.roster.mockResolvedValue({ updatedAt: 4, students: [], ...coverage });
    render(<SessionReportCardCounts />);
    expect(await screen.findByRole('heading', { name: 'Total 0' })).toBeVisible();
    expect(screen.getAllByText('No cards needed')).toHaveLength(2);
    expect(screen.queryByRole('button')).toBeNull();
    expect(mocks.request).toHaveBeenCalledTimes(1);
});
