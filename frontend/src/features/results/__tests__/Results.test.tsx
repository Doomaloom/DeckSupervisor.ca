import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { ResultsView } from '../Results.component';
import { session } from '../../../test/deviceExportFixtures';
import { installLocalStorage } from '../../../test/storage';
import { setStorageScope } from '../../../lib/storage/storageScope';
import { COMPLETED_PRINT_CURRICULUM_VERSION } from '../../../workflows/swimming/print/attendance/completedAttendance';
const mocks = vi.hoisted(() => ({
    registry: vi.fn(),
    results: vi.fn(),
    submit: vi.fn(),
    resolve: vi.fn(),
    roster: vi.fn(),
}));
vi.mock('../../../lib/api/results/results', async original => ({
    ...(await original<typeof import('../../../lib/api/results/results')>()),
    fetchResultRegistry: mocks.registry,
    fetchResults: mocks.results,
    fetchCurrentResults: async () => ({ ...(await mocks.results()), history: [] }),
    submitResults: mocks.submit,
    resolveResultConflict: mocks.resolve,
}));
vi.mock('../../../shared/rosters/privateRoster', () => ({ loadRostersFromWorkspace: mocks.roster }));
const registry = {
    schemaVersion: 1,
    sessionId: session.id,
    datasetId: 'synthetic-dataset',
    courses: [
        {
            sourceId: `session:${session.id}:course:004201`,
            classId: 'class-one',
            instructorId: 'instructor-one',
            lessonDates: ['2026-09-04'],
            swimmers: [{ sourceId: 'student-one', enrollmentId: 'enrollment-one', matchKey: 'a'.repeat(64) }],
        },
    ],
};
const attempt = {
    operationId: 'original-op',
    sessionId: session.id,
    datasetId: 'synthetic-dataset',
    classId: 'class-one',
    enrollmentId: 'enrollment-one',
    recordId: 'attempt-one',
    kind: 'attempt',
    action: 'upsert',
    baseRevision: 0,
    lessonDate: '2026-09-04',
    curriculumVersion: COMPLETED_PRINT_CURRICULUM_VERSION,
    payload: {
        skillId: 'LittleSplash1:1',
        createdAt: '2026-09-04T12:00:00Z',
        submittedAt: '2026-09-04T12:01:00Z',
        results: [
            { subskillId: 'LittleSplash1:1:1', status: 'successful' },
            { subskillId: 'LittleSplash1:1:2', status: 'not_yet' },
        ],
    },
    revision: 3,
    deleted: false,
    success: false,
    updatedAt: '2026-09-04T12:01:00Z',
};
beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    installLocalStorage();
    localStorage.clear();
    setStorageScope('results-test');
    mocks.registry.mockResolvedValue(registry);
    mocks.results.mockResolvedValue({
        schemaVersion: 1,
        records: [attempt],
        history: [{ recordId: 'attempt-one', revision: 2, record: { ...attempt, revision: 2 } }],
        conflicts: [{ id: 'conflict-one', operation: attempt, current: attempt, resolved: false }],
    });
    mocks.submit
        .mockReset()
        .mockImplementation(async (_session, [op]) => ({
            receipts: [{ operationId: op.operationId, status: 'accepted', revision: 4 }],
        }));
    mocks.resolve.mockReset().mockResolvedValue({ resolved: true });
    mocks.roster.mockResolvedValue({
        students: [
            {
                name: 'Synthetic swimmer',
                class_id: 'class-one',
                enrolment_id: 'enrollment-one',
                service_name: 'Little Splash 1',
                code: '004201',
                level: 'LittleSplash1',
                time: '16:00',
                location: 'Synthetic pool',
                instructor: 'Synthetic instructor',
            },
        ],
    });
});
it('resolves local names and submits audited corrections with accepted base revision', async () => {
    const user = userEvent.setup();
    render(<ResultsView session={session} supervisor />);
    await user.click(await screen.findByRole('button', { name: 'Attendance and skills' }));
    await screen.findByText('Synthetic swimmer', { selector: 'strong' });
    await user.click(screen.getByRole('button', { name: 'Open skill progress for Synthetic swimmer' }));
    await user.click(screen.getByText('Correct submitted assessment'));
    const select = screen.getAllByRole('combobox').find(e => (e as HTMLSelectElement).value === 'not_yet')!;
    await user.selectOptions(select, 'successful');
    await user.click(screen.getByRole('button', { name: 'Save correction as a new revision' }));
    await waitFor(() => expect(mocks.submit).toHaveBeenCalled());
    const op = mocks.submit.mock.calls[0][1][0];
    expect(op.baseRevision).toBe(3);
    expect(op.recordId).toBe('attempt-one');
    expect(op.operationId).not.toBe('original-op');
    expect(op.payload.results[1].status).toBe('successful');
    expect(JSON.stringify(op)).not.toContain('Synthetic swimmer');
});
it('lets supervisors choose conflict resolution against the current revision', async () => {
    const user = userEvent.setup();
    render(<ResultsView session={session} supervisor />);
    await user.click(await screen.findByRole('button', { name: 'Keep current' }));
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledWith(session.id, 'conflict-one', 'current', 3));
});
it('blocks completed printing while identities or conflicts remain unresolved', async () => {
    mocks.roster.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<ResultsView session={session} supervisor />);
    await user.click(await screen.findByRole('button', { name: 'Attendance and skills' }));
    await screen.findByText('Conflicts requiring review');
    const printSheet = async () => {
        await user.click(screen.getByRole('button', { name: 'Print for 004201' }));
        const dialog = within(await screen.findByRole('dialog', { name: /^Print: / }));
        await user.click(dialog.getByRole('tab', { name: 'Attendance' }));
        await user.click(dialog.getByRole('button', { name: 'Print attendance sheet' }));
    };
    await printSheet();
    expect(await screen.findByRole('alert')).toHaveTextContent('Resolve this class');
    await user.click(screen.getByRole('button', { name: 'Close print options' }));
    mocks.results.mockResolvedValue({ schemaVersion: 1, records: [attempt], history: [], conflicts: [] });
    await user.click(screen.getByRole('button', { name: 'Refresh submissions' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Print for 004201' })).toBeEnabled());
    await printSheet();
    expect(await screen.findByRole('alert')).toHaveTextContent('reconcile every student');
});
it('shows named historical results after a transfer while excluding inactive enrollment from current attendance', async () => {
    mocks.registry.mockResolvedValue({
        ...registry,
        courses: [
            { ...registry.courses[0], swimmers: [{ ...registry.courses[0].swimmers[0], active: false }] },
        ],
    });
    mocks.results.mockResolvedValue({
        schemaVersion: 1,
        records: [attempt],
        history: [{ recordId: 'attempt-one', revision: 2, record: { ...attempt, revision: 2 } }],
        conflicts: [],
    });
    const user = userEvent.setup();
    render(<ResultsView session={session} supervisor />);
    await user.click(await screen.findByRole('button', { name: 'Attendance and skills' }));
    await screen.findByText('Synthetic swimmer', { selector: 'strong' });
    await user.selectOptions(screen.getByLabelText('Lesson date for 004201'), '2026-09-04');
    expect(screen.getByText('Synthetic swimmer', { selector: 'strong' })).toBeVisible();
    expect(screen.queryByLabelText('Attendance for Synthetic swimmer')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open skill progress for Synthetic swimmer' }));
    expect(screen.getByText(/no longer active in this class/)).toBeVisible();
    await user.click(screen.getByText('Revision history'));
    expect(screen.getByText('Revision 2 · 2026-09-04')).toBeVisible();
});
