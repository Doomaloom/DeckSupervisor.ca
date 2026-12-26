import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { ResultsView } from '../Results.component';
import { session } from '../../../test/deviceExportFixtures';
import { installLocalStorage } from '../../../test/storage';
import { setStorageScope } from '../../../lib/storage/storageScope';
import { CURRENT_CURRICULUM_VERSION } from '../../../workflows/swimming/curriculum/results/translate';
import type { Oddity, FixPlan } from '../assessment/oddities';
const mocks = vi.hoisted(() => ({
    registry: vi.fn(),
    results: vi.fn(),
    submit: vi.fn(),
    roster: vi.fn(),
    find: vi.fn(),
    plan: vi.fn(),
    load: vi.fn(),
    save: vi.fn(),
}));
vi.mock('../../../lib/api/results/results', async original => ({
    ...(await original<typeof import('../../../lib/api/results/results')>()),
    fetchResultRegistry: mocks.registry,
    fetchResults: mocks.results,
    fetchCurrentResults: mocks.results,
    submitResults: mocks.submit,
}));
vi.mock('../../../shared/rosters/privateRoster', () => ({
    loadRostersFromWorkspace: mocks.roster,
}));
vi.mock('../assessment/oddities', () => ({
    findOddities: mocks.find,
    planOddityFix: mocks.plan,
    loadIgnoredOddities: mocks.load,
    saveIgnoredOddities: mocks.save,
}));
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
const V = CURRENT_CURRICULUM_VERSION;
const attempt = {
    operationId: 'original-op',
    sessionId: session.id,
    datasetId: 'synthetic-dataset',
    classId: 'class-one',
    enrollmentId: 'enrollment-one',
    recordId: 'attempt-one',
    kind: 'attempt' as const,
    action: 'upsert' as const,
    baseRevision: 0,
    lessonDate: '2026-09-04',
    curriculumVersion: V,
    payload: { skillId: 'LittleSplash1:1', results: [] },
    revision: 3,
    deleted: false,
    success: false,
    updatedAt: '2026-09-04T12:01:00Z',
};
const oddity: Oddity = {
    id: 'class-one:enrollment-one:Splash2A:rhythmic kick',
    classId: 'class-one',
    enrollmentId: 'enrollment-one',
    level: 'Splash2A',
    key: 'rhythmic kick',
    label: 'Rhythmic kick',
    criteria: [
        {
            criterionId: 'a',
            skillId: 'Splash2A:1',
            skillName: 'Flutter kick on front',
            ticked: true,
            successfulMarks: 3,
            skillSuccesses: 3,
            skillComplete: true,
            attempts: 3,
        },
        {
            criterionId: 'b',
            skillId: 'Splash2A:2',
            skillName: 'Front crawl',
            ticked: false,
            successfulMarks: 1,
            skillSuccesses: 1,
            skillComplete: false,
            attempts: 1,
        },
    ],
    skills: [
        {
            skillId: 'Splash2A:1',
            skillName: 'Flutter kick on front',
            successes: 3,
            complete: true,
            attempts: 3,
            criteria: [
                {
                    criterionId: 'Splash2A:1:1',
                    label: 'Rhythmic kick',
                    ticked: true,
                    successfulMarks: 3,
                    matched: true,
                },
                {
                    criterionId: 'Splash2A:1:2',
                    label: 'Body on front',
                    ticked: true,
                    successfulMarks: 3,
                    matched: false,
                },
            ],
        },
        {
            skillId: 'Splash2A:2',
            skillName: 'Front crawl',
            successes: 1,
            complete: false,
            attempts: 3,
            criteria: [
                {
                    criterionId: 'Splash2A:2:1',
                    label: 'Rhythmic kick',
                    ticked: false,
                    successfulMarks: 1,
                    matched: true,
                },
                {
                    criterionId: 'Splash2A:2:2',
                    label: 'Alternate arm action',
                    ticked: false,
                    successfulMarks: 2,
                    matched: false,
                },
            ],
        },
    ],
};
const op = (n: number) => ({ ...attempt, operationId: `fix-${n}`, recordId: `r${n}`, baseRevision: n });
beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    installLocalStorage();
    localStorage.clear();
    setStorageScope('results-oddities');
    mocks.registry.mockResolvedValue(registry);
    mocks.results.mockResolvedValue({ schemaVersion: 1, records: [attempt], history: [], conflicts: [] });
    mocks.submit
        .mockReset()
        .mockImplementation(async (_session, [operation]) => ({
            receipts: [{ operationId: operation.operationId, status: 'accepted', revision: 4 }],
        }));
    mocks.roster.mockResolvedValue(null);
    mocks.find.mockReset().mockReturnValue([oddity]);
    mocks.load.mockReset().mockReturnValue(new Set());
    mocks.save.mockReset();
    mocks.plan
        .mockReset()
        .mockImplementation((_o: Oddity, _r: unknown, direction: 'tick'): FixPlan => ({
            direction,
            possible: true,
            operations: [op(1), op(2)],
            changes: ['Front crawl: Rhythmic kick'],
            warnings: [],
        }));
});
const button = (name: string) => screen.getByRole('button', { name });
const openReview = async () => {
    render(<ResultsView session={session} supervisor />);
    await screen.findByRole('article', { name: 'Rhythmic kick' });
};
it('starts with report card inconsistencies and lets supervisors return from attendance', async () => {
    const user = userEvent.setup();
    await openReview();
    expect(screen.getByRole('heading', { name: 'Report card inconsistencies' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Front crawl' })).toBeVisible();
    expect(mocks.find).toHaveBeenCalledWith(expect.any(Array), {
        classId: 'class-one',
        enrollmentId: 'enrollment-one',
        curriculumVersion: V,
    });
    await user.click(button('Attendance and skills'));
    const review = button('Report card inconsistencies (1)');
    expect(button('Print').nextElementSibling).toBe(review);
    await user.click(review);
    expect(screen.getByRole('article', { name: 'Rhythmic kick' })).toBeVisible();
});
it('keeps the original oddities workflow for instructors', async () => {
    const user = userEvent.setup();
    render(<ResultsView session={session} ownClassIds={['class-one']} />);
    await user.click(await screen.findByRole('button', { name: 'Review report card oddities (1)' }));
    expect(screen.getByRole('dialog', { name: 'Report card oddities' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Front crawl' })).toBeVisible();
});
it('submits the plan operations in order and reports the fix', async () => {
    const user = userEvent.setup();
    await openReview();
    await user.click(button('Tick everywhere'));
    expect(mocks.plan).toHaveBeenCalledWith(
        oddity,
        [attempt],
        'tick',
        expect.objectContaining({
            sessionId: session.id,
            datasetId: 'synthetic-dataset',
            lessonDates: ['2026-09-04'],
            curriculumVersion: V,
        }),
    );
    await user.click(button('Apply correction'));
    await waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(2));
    expect(mocks.submit.mock.calls.map(c => c[1][0].operationId)).toEqual(['fix-1', 'fix-2']);
    expect(await screen.findByRole('status')).toHaveTextContent(/Fixed: Rhythmic kick for .* \(2 changes\)/);
});
it('persists ignored oddities and excludes them from the count', async () => {
    const user = userEvent.setup();
    await openReview();
    await user.click(button('Ignore'));
    expect(mocks.save).toHaveBeenCalledWith(
        expect.stringContaining(`results-oddities-ignored:${session.id}`),
        new Set([oddity.id]),
    );
    expect(button('Ignored (1)')).toBeVisible();
    expect(screen.queryByRole('article')).toBeNull();
    await user.click(button('Undo'));
    expect(button('Ignored (0)')).toBeVisible();
    expect(mocks.submit).not.toHaveBeenCalled();
});
it('keeps keyboard focus in swimmer progress until Escape returns to the review', async () => {
    const user = userEvent.setup();
    render(<StrictMode><ResultsView session={session} supervisor /></StrictMode>);
    const opener = await screen.findByRole('button', { name: 'View progress' });
    opener.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('Skill progress')).toBeVisible();
    expect(opener.closest('[inert]')).not.toBeNull();
    const close = button('Close skill progress');
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByText('Revision history')).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab();
    expect(button('Print report card')).toHaveFocus();
    button('Tick everywhere').click();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(mocks.plan).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener.closest('[inert]')).toBeNull();
    expect(opener).toHaveFocus();
});
it('waits for refresh before opening progress and fetching class history', async () => {
    const user = userEvent.setup();
    await openReview();
    let finishRefresh!: () => void;
    const pending = new Promise<void>(resolve => { finishRefresh = resolve; });
    mocks.results.mockImplementationOnce(async () => {
        await pending;
        return { schemaVersion: 1, records: [attempt], history: [], conflicts: [] };
    });
    await user.click(button('Refresh submissions'));
    const opener = button('View progress');
    expect(opener).toHaveAttribute('aria-disabled', 'true');
    await user.click(opener);
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => finishRefresh());
    await waitFor(() => expect(opener).toHaveAttribute('aria-disabled', 'false'));
    mocks.results.mockResolvedValueOnce({
        schemaVersion: 1, records: [attempt], conflicts: [],
        history: [{ recordId: attempt.recordId, revision: attempt.revision, record: attempt }],
    });
    await user.click(opener);
    expect(await screen.findByText('Revision 3 · 2026-09-04')).toBeInTheDocument();
    expect(mocks.results).toHaveBeenLastCalledWith(session.id, 'class-one');
});
it('returns focus to the opener even while the history read is pending', async () => {
    const user = userEvent.setup();
    await openReview();
    let finishRead!: () => void;
    const pending = new Promise<void>(resolve => { finishRead = resolve; });
    mocks.results.mockImplementationOnce(async () => {
        await pending;
        return { schemaVersion: 1, records: [attempt], history: [], conflicts: [] };
    });
    const opener = button('View progress');
    await user.click(opener);
    await user.keyboard('{Escape}');
    expect(opener).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => finishRead());
    expect(opener).toHaveFocus();
});
it.each([false, true])(
    'replans only unsaved attempts after a partial refusal (reload fails = %s)',
    async reloadFails => {
        const user = userEvent.setup();
        const saved = { schemaVersion: 1, records: [attempt, op(1)], history: [], conflicts: [] };
        mocks.plan.mockImplementation((_o: Oddity, records: typeof saved.records, direction: 'tick') => ({
            direction,
            possible: true,
            operations: [op(1), op(2)].filter(x => !records.some(r => r.recordId === x.recordId)),
            changes: [],
            warnings: [],
        }));
        mocks.submit
            .mockResolvedValueOnce({ receipts: [{ operationId: 'fix-1', status: 'accepted' }] })
            .mockResolvedValueOnce({
                receipts: [{ operationId: 'fix-2', status: 'rejected', reason: 'Invalid attempt' }],
            });
        await openReview();
        const tick = () => button('Tick everywhere');
        const apply = () => user.click(button('Apply correction'));
        await user.click(tick());
        if (reloadFails) mocks.results.mockRejectedValueOnce(new Error('Offline'));
        mocks.results.mockResolvedValue(saved);
        await apply();
        expect(await screen.findByRole('alert')).toHaveTextContent('Invalid attempt');
        expect(mocks.results).toHaveBeenLastCalledWith(session.id, 'class-one');
        if (reloadFails) {
            expect(tick()).toBeDisabled();
            await user.click(button('Attendance and skills'));
            await user.click(button('Report card inconsistencies (1)'));
            expect(tick()).toBeDisabled();
            await user.click(button('Refresh submissions'));
        }
        await waitFor(() => expect(tick()).toBeEnabled());
        await user.click(tick());
        await apply();
        await waitFor(() =>
            expect(mocks.submit.mock.calls.map(c => c[1][0].operationId)).toEqual(['fix-1', 'fix-2', 'fix-2']),
        );
    },
);

it.each(['waitlisted', 'inactive', 'removed', 'dataset changed'])(
    'forgets correction undo when the swimmer leaves the admitted roster (%s)',
    async change => {
        const user = userEvent.setup();
        const edit = { ...attempt, operationId: 'edit', baseRevision: attempt.revision };
        mocks.plan.mockReturnValue({
            direction: 'tick', possible: true, operations: [edit], changes: [], warnings: [],
        });
        await openReview();
        await user.click(button('Tick everywhere'));
        const saved = { schemaVersion: 1, history: [], conflicts: [], records: [{ ...edit, revision: 4 }] };
        mocks.results.mockResolvedValue(saved);
        mocks.find.mockReturnValue([]);
        await user.click(button('Apply correction'));
        await waitFor(() => expect(button('Undo')).toBeEnabled());

        const course = registry.courses[0];
        if (change === 'waitlisted') {
            mocks.roster.mockResolvedValueOnce({
                students: [{ class_id: course.classId, enrolment_id: attempt.enrollmentId, waitlist: true }],
            });
        } else if (change === 'dataset changed') {
            const datasetId = 'new-dataset';
            mocks.registry.mockResolvedValueOnce({ ...registry, datasetId });
            mocks.results.mockResolvedValueOnce({ ...saved, records: [{ ...saved.records[0], datasetId }] });
        } else {
            const swimmers = change === 'removed' ? [] : [{ ...course.swimmers[0], active: false }];
            mocks.registry.mockResolvedValueOnce({ ...registry, courses: [{ ...course, swimmers }] });
        }
        await user.click(button('Refresh submissions'));
        await waitFor(() => expect(button('Refresh submissions')).toBeEnabled());
        expect(button('Undo')).toBeDisabled();
        await user.click(button('Undo'));
        expect(screen.queryByRole('dialog')).toBeNull();

        // Reinstating the original roster must not bring the discarded preview back.
        await user.click(button('Refresh submissions'));
        await waitFor(() => expect(button('Refresh submissions')).toBeEnabled());
        expect(button('Undo')).toBeDisabled();
        expect(mocks.submit).toHaveBeenCalledOnce();
    },
);

it.each([false, true])('only undoes the accepted correction while its revisions are current (later edit = %s)', async laterEdit => {
    const user = userEvent.setup();
    const edit = { ...attempt, operationId: 'edit', baseRevision: attempt.revision, payload: {
        ...attempt.payload, results: [{ subskillId: 'a', status: 'successful' }],
    } };
    const added = { ...edit, operationId: 'add', recordId: 'added-attempt', baseRevision: 0 };
    mocks.plan.mockReturnValue({
        direction: 'tick', possible: true, operations: [edit, added], changes: [], warnings: [],
    });
    await openReview();
    await user.click(button('Tick everywhere'));
    mocks.results.mockResolvedValue({
        schemaVersion: 1, history: [], conflicts: [],
        records: [
            { ...edit, revision: 4 },
            { ...added, revision: laterEdit ? 2 : 1, operationId: laterEdit ? 'later' : 'add' },
        ],
    });
    mocks.find.mockReturnValue([]);
    await user.click(button('Apply correction'));
    await screen.findByText('Review complete');
    if (laterEdit) {
        expect(button('Undo')).toBeDisabled();
        return;
    }
    await user.click(button('Undo'));
    expect(screen.getByText('Ticked → Blank')).toBeVisible();
    await user.click(button('Undo correction'));
    await waitFor(() => expect(mocks.submit).toHaveBeenCalledTimes(4));
    const reverted = mocks.submit.mock.calls.slice(2).map(call => call[1][0]);
    expect(reverted[0]).toMatchObject({
        baseRevision: 4, action: 'upsert', recordId: attempt.recordId, payload: attempt.payload,
    });
    expect(reverted[1]).toMatchObject({
        baseRevision: 1, action: 'delete', recordId: added.recordId, payload: {},
    });
    expect(reverted[0].operationId).not.toBe(edit.operationId);
    expect(reverted[1].operationId).not.toBe(added.operationId);
});
