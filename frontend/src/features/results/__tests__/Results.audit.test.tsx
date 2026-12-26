// Exercise the page against real request functions and synthetic server replies.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { ResultsView } from '../Results.component';
import curriculum from '../../../workflows/swimming/curriculum/results/curriculum.json';
import { session, classes, students } from '../../../test/deviceExportFixtures';
import { buildCourses, type ExportCourse } from '../../decksupervisor/DeviceExport/services/exportPackage';
import { courseSourceId, privateRoster, programId, reportCardForms, currentPage } from './resultsFixtures';
import { installLocalStorage } from '../../../test/storage';
import { setStorageScope } from '../../../lib/storage/storageScope';
import { COMPLETED_PRINT_CURRICULUM_VERSION } from '../../../workflows/swimming/print/attendance/completedAttendance';
import { CURRENT_CURRICULUM_VERSION } from '../../../workflows/swimming/curriculum/results/translate';
import type { ResultRecord, ResultRegistry, Results } from '../../../lib/api/results/results';

const mocks = vi.hoisted(() => ({ roster: vi.fn(), popup: vi.fn(), print: vi.fn(), cards: vi.fn() }));
vi.mock('../../../shared/rosters/privateRoster', () => ({ loadRostersFromWorkspace: mocks.roster }));
vi.mock('../../../workflows/swimming/print/attendance/openAttendancePrintWindow', () => ({
    openAttendancePrintWindow: mocks.popup,
}));
vi.mock('../../../workflows/swimming/print/attendance/printAttendanceHtml', () => ({
    printAttendanceHtml: mocks.print,
}));
// Report cards use the real page builder with one synthetic card map; only the print dialog is replaced.
vi.mock('../../../workflows/swimming/report-cards/reportCards', async original => {
    const real = await original<typeof import('../../../workflows/swimming/report-cards/reportCards')>();
    const map = {
        level: 'Splash1',
        images: { outside: 's1-outside.jpg', inside: 's1-inside.jpg' },
        fields: { participant: { page: 'outside', x: 70, y: 72 } },
        nextLevel: [
            { level: 'Splash1', page: 'outside', x: 36, y: 20 },
            { level: 'Splash2A', page: 'outside', x: 36, y: 24 },
        ],
        criteria: { 'Splash1:1:1': { page: 'inside', x: 4, y: 13 } },
    };
    return {
        ...real,
        reportCardMap: (id: string) => (id === 'Splash1' ? map : undefined),
        printReportCards: mocks.cards,
    };
});

type Call = { method: string; url: string; body?: any };
type Reply = { status: number; body?: unknown; text?: string };
const DATE = '2026-09-04',
    V = CURRENT_CURRICULUM_VERSION;
const sourceId = courseSourceId(session.id, '004201');
let course: ExportCourse, harroldKey: string;
let calls: Call[],
    server: {
        registry: ResultRegistry | null;
        results: Results;
        submit: (c: Call) => Reply;
        resolve: (c: Call) => Reply;
    };
const sent = (method: string, suffix: string) =>
    calls.filter(c => c.method === method && c.url.endsWith(suffix));
const attempt = (over: Partial<ResultRecord> = {}): ResultRecord => ({
    operationId: 'original-op',
    sessionId: session.id,
    datasetId: 'synthetic-dataset',
    classId: 'class-one',
    enrollmentId: 'enrollment-h',
    recordId: 'attempt-one',
    kind: 'attempt',
    action: 'upsert',
    baseRevision: 0,
    lessonDate: DATE,
    curriculumVersion: V,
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
    ...over,
});
const results = (records: ResultRecord[], over: Partial<Results> = {}): Results => ({
    schemaVersion: 1,
    records,
    history: [],
    conflicts: [],
    ...over,
});
const json = (r: Reply) =>
    new Response(r.status === 204 ? null : (r.text ?? JSON.stringify(r.body ?? {})), { status: r.status });

beforeEach(async () => {
    vi.stubGlobal('crypto', webcrypto);
    installLocalStorage();
    localStorage.clear();
    setStorageScope('results-audit');
    course = buildCourses(session, classes, students).find(c => c.code === '004201')!;
    harroldKey = 'key-harrold';
    calls = [];
    server = {
        registry: {
            schemaVersion: 1,
            sessionId: session.id,
            datasetId: 'synthetic-dataset',
            courses: [
                {
                    sourceId,
                    classId: 'class-one',
                    instructorId: 'instructor-one',
                    lessonDates: [DATE, '2026-09-11'],
                    swimmers: [
                        { sourceId: 'source-h', enrollmentId: 'enrollment-h', matchKey: harroldKey },
                        { sourceId: 'source-j', enrollmentId: 'enrollment-j', matchKey: 'key-johnny' },
                    ],
                },
            ],
        },
        results: results([attempt()]),
        submit: c => ({
            status: 200,
            body: {
                schemaVersion: 1,
                receipts: [{ operationId: c.body.operations[0].operationId, status: 'accepted', revision: 4 }],
            },
        }),
        resolve: () => ({ status: 200, body: { resolved: true } }),
    };
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const call: Call = {
                method: init?.method ?? 'GET',
                url: String(input),
                body: init?.body ? JSON.parse(String(init.body)) : undefined,
            };
            calls.push(call);
            const { method, url } = call;
            if (url.endsWith('/result-identities') && method === 'GET')
                return json(
                    server.registry
                        ? { status: 200, body: server.registry }
                        : { status: 404, text: 'not registered' },
                );
            if (url.endsWith('/results/read'))
                return json({ status: 200, body: currentPage(server.results, call.body.classIds) });
            if (url.includes('/sessions/current/'))
                return json({ status: 200, body: { session: { id: session.id, program_id: programId } } });
            if (url.endsWith('/report-card-forms/' + programId))
                return json({ status: 200, body: reportCardForms() });
            const byClass = /\/results\?classId=([^&]+)$/.exec(url);
            if (byClass && method === 'GET') {
                const c = decodeURIComponent(byClass[1]),
                    all = server.results;
                return json({
                    status: 200,
                    body: {
                        ...all,
                        records: all.records.filter(r => r.classId === c),
                        conflicts: all.conflicts.filter(x => x.operation.classId === c),
                        history: all.history.filter(h => h.record.classId === c),
                    },
                });
            }
            if (url.endsWith('/results') && method === 'POST') return json(server.submit(call));
            if (url.endsWith('/resolve')) return json(server.resolve(call));
            return json({ status: 500, text: `unexpected ${method} ${url}` });
        }),
    );
    mocks.roster.mockReset().mockImplementation(async () => privateRoster(course));
    mocks.popup.mockReset().mockReturnValue({ close: vi.fn() });
    mocks.print.mockReset().mockResolvedValue({ status: 'printed' });
});
const show = (supervisor = true) => render(<ResultsView session={session} supervisor={supervisor} />);
async function showAttendance() {
    show();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Attendance and skills' }));
}
/** Opens the print popup from a page button, optionally switches tab and toggles boxes, and clicks the popup's Print. The page disables its buttons until the first load has finished. */
async function printVia(
    user: ReturnType<typeof userEvent.setup>,
    open: string,
    tab: 'report' | 'attendance',
    toggles: string[] = [],
    paper?: string,
) {
    const b = await screen.findByRole('button', { name: open });
    await waitFor(() => expect(b).toBeEnabled());
    await user.click(b);
    const dialog = within(await screen.findByRole('dialog', { name: /^Print: / }));
    if (tab === 'attendance') await user.click(dialog.getByRole('tab', { name: 'Attendance' }));
    for (const t of toggles) await user.click(dialog.getByLabelText(t));
    if (paper) await user.selectOptions(dialog.getByLabelText('Report card paper'), paper);
    await user.click(dialog.getByRole('button', { name: /^Print (report card|attendance sheet)/ }));
}
const personal = () => [...course.students.flatMap(s => [s.name, s.phone]), 'Jonny'];
function expectNoPersonalData() {
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
        const wire = `${c.url} ${JSON.stringify(c.body ?? null)}`;
        for (const value of personal()) expect(wire, `${c.method} ${c.url}`).not.toContain(value);
        expect(wire).not.toMatch(/"(name|phone|email|contact)"/i);
    }
}

it('never uses a matching name from a different class or sends private data to resolve it', async () => {
    const roster = privateRoster(course);
    roster.students[1].class_id = 'unassigned';
    mocks.roster.mockResolvedValue(roster);
    await showAttendance();
    expect(await screen.findByText('Harrold', { selector: 'strong' })).toBeVisible();
    expect(screen.getByText('Unresolved student (enrollme)', { selector: 'strong' })).toBeVisible();
    expect(screen.queryByText('Johnny')).toBeNull();
    expectNoPersonalData();
});

it('shows server-derived success rather than recomputing it from criteria, and displays timed benchmark totals', async () => {
    const allCriteria = attempt({
        recordId: 'all-successful-but-not-accepted',
        payload: {
            ...attempt().payload,
            results: attempt().payload.results!.map(c => ({ ...c, status: 'successful' as const })),
        },
        success: false,
    });
    const timed = attempt({
        recordId: 'timed',
        payload: {
            skillId: 'Splash7:10',
            createdAt: '2026-09-04T12:00:00Z',
            submittedAt: '2026-09-04T12:01:00Z',
            results: [{ subskillId: 'Splash7:10:1', status: 'not_yet' }],
            timed: { lapsRequired: 4, lapsCompleted: 4, elapsedMs: 170000 },
        },
        success: true,
    });
    server.results = results([allCriteria, timed]);
    const skills = curriculum.skills as Record<string, string>;
    const user = userEvent.setup();
    await showAttendance();
    await user.click(await screen.findByRole('button', { name: 'Open skill progress for Harrold' }));
    expect(await screen.findByText(`${skills['LittleSplash1:1']}: 0 / 3 successful attempts`)).toBeVisible();
    expect(screen.getByText(`${skills['Splash7:10']}: 1 / 3 successful attempts`)).toBeVisible();
    const article = screen.getByText('4 of 4 laps in 170.0 seconds').closest('article')!;
    await user.click(within(article).getByText('Correct submitted assessment'));
    const elapsed = within(article).getByLabelText('Elapsed milliseconds');
    await user.clear(elapsed);
    await user.type(elapsed, '185000');
    await user.click(within(article).getByRole('button', { name: 'Save correction as a new revision' }));
    await waitFor(() => expect(sent('POST', '/results')).toHaveLength(1));
    const body = sent('POST', '/results')[0].body,
        op = body.operations[0];
    expect(body.schemaVersion).toBe(1);
    expect(body.operations).toHaveLength(1);
    expect(Object.keys(op).sort()).toEqual([
        'action',
        'baseRevision',
        'classId',
        'curriculumVersion',
        'datasetId',
        'enrollmentId',
        'kind',
        'lessonDate',
        'operationId',
        'payload',
        'recordId',
        'sessionId',
    ]);
    expect(op).toMatchObject({
        recordId: 'timed',
        action: 'upsert',
        baseRevision: 3,
        curriculumVersion: V,
        payload: {
            skillId: 'Splash7:10',
            createdAt: '2026-09-04T12:00:00Z',
            timed: { lapsRequired: 4, lapsCompleted: 4, elapsedMs: 185000 },
        },
    });
    expect(JSON.stringify(body)).not.toMatch(/"success"|"revision"|"deleted"|"updatedAt"/);
});

it('retains the reviewer’s unsaved correction and reports the reason when the server rejects or fails the save', async () => {
    server.submit = c => ({
        status: 200,
        body: {
            schemaVersion: 1,
            receipts: [
                {
                    operationId: c.body.operations[0].operationId,
                    status: 'rejected',
                    revision: 3,
                    reason: 'changed operation reuse',
                },
            ],
        },
    });
    const user = userEvent.setup();
    await showAttendance();
    await user.click(await screen.findByRole('button', { name: 'Open skill progress for Harrold' }));
    await user.click(await screen.findByText('Correct submitted assessment'));
    const select = () =>
        screen.getByLabelText(
            new RegExp(
                (curriculum.criteria as Record<string, string>)['LittleSplash1:1:2'].replace(
                    /[.*+?^${}()|[\]\\]/g,
                    '\\$&',
                ),
            ),
        ) as HTMLSelectElement;
    await user.selectOptions(select(), 'successful');
    await user.click(screen.getByRole('button', { name: 'Save correction as a new revision' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('changed operation reuse');
    expect(select().value).toBe('successful');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    server.submit = () => ({ status: 503, text: 'results service unavailable' });
    await user.click(screen.getByRole('button', { name: 'Save correction as a new revision' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('results service unavailable'));
    expect(select().value).toBe('successful');
    server.submit = c => ({
        status: 200,
        body: {
            schemaVersion: 1,
            receipts: [
                { operationId: c.body.operations[0].operationId, status: 'pending_review', revision: 3 },
            ],
        },
    });
    await user.click(screen.getByRole('button', { name: 'Save correction as a new revision' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Correction requires supervisor review.');
    const operations = sent('POST', '/results').map(c => c.body.operations[0]);
    expect(operations).toHaveLength(3);
    expect(operations[1].operationId).not.toBe(operations[0].operationId);
    // The service may have accepted the second attempt before the outage.
    expect(operations[2].operationId).toBe(operations[1].operationId);
    expect(operations.every(o => o.baseRevision === 3 && o.payload.results[1].status === 'successful')).toBe(
        true,
    );
});

it('sends the displayed revision when resolving a conflict and surfaces a stale-revision rejection without hiding the conflict', async () => {
    const incoming = { ...attempt(), operationId: 'incoming-op', baseRevision: 1 };
    server.results = results([attempt()], {
        conflicts: [
            { id: 'conflict-one', operation: incoming, current: attempt(), resolved: false },
            {
                id: 'conflict-new',
                operation: { ...incoming, recordId: 'never-accepted', operationId: 'incoming-two' },
                current: null,
                resolved: false,
            },
            { id: 'conflict-done', operation: incoming, current: attempt(), resolved: true },
        ],
    });
    server.resolve = () => ({ status: 409, text: 'expected revision is stale' });
    const user = userEvent.setup();
    await showAttendance();
    expect(await screen.findAllByRole('button', { name: 'Accept incoming' })).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: 'Accept incoming' })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('expected revision is stale');
    expect(sent('POST', '/results/conflicts/conflict-one/resolve')[0].body).toEqual({
        choice: 'incoming',
        expectedRevision: 3,
    });
    expect(screen.getAllByRole('button', { name: 'Accept incoming' })).toHaveLength(2);
    server.results = {
        ...server.results,
        records: [attempt({ revision: 4 })],
        conflicts: server.results.conflicts.map(c =>
            c.current ? { ...c, current: attempt({ revision: 4 }) } : c,
        ),
    };
    server.resolve = () => ({ status: 200, body: { resolved: true } });
    await user.click(screen.getByRole('button', { name: 'Refresh submissions' }));
    await user.click(await screen.findByRole('button', { name: 'Open skill progress for Harrold' }));
    await screen.findByText(/revision 4/);
    await user.click(screen.getByRole('button', { name: 'Close skill progress' }));
    await user.click(screen.getAllByRole('button', { name: 'Keep current' })[0]);
    await waitFor(() => expect(sent('POST', '/results/conflicts/conflict-one/resolve')).toHaveLength(2));
    expect(sent('POST', '/results/conflicts/conflict-one/resolve')[1].body).toEqual({
        choice: 'current',
        expectedRevision: 4,
    });
    await user.click(screen.getAllByRole('button', { name: 'Accept incoming' })[1]);
    await waitFor(() => expect(sent('POST', '/results/conflicts/conflict-new/resolve')).toHaveLength(1));
    expect(sent('POST', '/results/conflicts/conflict-new/resolve')[0].body).toEqual({
        choice: 'incoming',
        expectedRevision: 0,
    });
});

it('cuts heat times to a tenth of a second like the tablet instead of rounding them', async () => {
    const heat = (recordId: string, elapsedMs: number) =>
        attempt({
            recordId,
            payload: {
                skillId: 'Splash7:10',
                createdAt: '2026-09-04T12:00:00Z',
                submittedAt: '2026-09-04T12:01:00Z',
                results: [{ subskillId: 'Splash7:10:1', status: 'not_yet' }],
                timed: { lapsRequired: 4, lapsCompleted: 4, elapsedMs },
            },
        });
    server.results = results([heat('heat-a', 7784), heat('heat-b', 4665)]);
    const user = userEvent.setup();
    await showAttendance();
    await user.click(await screen.findByRole('button', { name: 'Open skill progress for Harrold' }));
    expect(await screen.findByText('4 of 4 laps in 7.7 seconds')).toBeVisible();
    expect(screen.getByText('4 of 4 laps in 4.6 seconds')).toBeVisible();
});

it('shows the plain "already changed" message when another reviewer resolved the conflict, and reloads the list', async () => {
    const incoming = { ...attempt(), operationId: 'incoming-op', baseRevision: 1 };
    server.results = results([attempt()], {
        conflicts: [{ id: 'conflict-one', operation: incoming, current: attempt(), resolved: false }],
    });
    server.resolve = () => {
        server.results = {
            ...server.results,
            conflicts: [{ id: 'conflict-one', operation: incoming, current: attempt(), resolved: true }],
        };
        return {
            status: 409,
            text: 'This conflict changed or was already resolved. Reload the page to see the latest.',
        };
    };
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Keep current' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'This conflict changed or was already resolved. Reload the page to see the latest.',
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('Invalid request');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Keep current' })).not.toBeInTheDocument());
});

it('displays tombstones as deleted, keeps them out of progress, and deletes through an audited delete operation', async () => {
    server.results = results(
        [
            attempt({
                recordId: 'tombstone',
                action: 'delete',
                payload: {},
                deleted: true,
                success: false,
                revision: 5,
            }),
            attempt({
                recordId: 'attendance:enrollment-h:2026-09-04',
                kind: 'attendance',
                payload: { status: 'present' },
                revision: 2,
            }),
        ],
        {
            history: [
                {
                    recordId: 'tombstone',
                    revision: 4,
                    record: attempt({ recordId: 'tombstone', revision: 4, success: true }),
                },
            ],
        },
    );
    const user = userEvent.setup();
    await showAttendance();
    await user.click(await screen.findByRole('button', { name: 'Open skill progress for Harrold' }));
    const tombstone = (await screen.findByText(/revision 5 · deleted/)).closest('article')!;
    expect(within(tombstone).getByText('Deleted')).toBeVisible();
    expect(within(tombstone).getByRole('button', { name: 'Delete record with audit history' })).toBeDisabled();
    expect(within(tombstone).queryByText('Correct submitted assessment')).not.toBeInTheDocument();
    expect(within(tombstone).getByText(`Revision 4 · ${DATE}`)).toBeInTheDocument();
    expect(screen.getByText('No current curriculum assessments submitted.')).toBeVisible();
    const live = screen.getByText('Attendance: present').closest('article')!;
    await user.click(within(live).getByRole('button', { name: 'Delete record with audit history' }));
    await waitFor(() => expect(sent('POST', '/results')).toHaveLength(1));
    expect(sent('POST', '/results')[0].body.operations[0]).toMatchObject({
        recordId: 'attendance:enrollment-h:2026-09-04',
        kind: 'attendance',
        action: 'delete',
        baseRevision: 2,
        payload: {},
    });
    expect(sent('POST', '/results')[0].body.operations[0].operationId).not.toBe('original-op');
});

it('marks attendance with the contract record ID and first-revision base, then corrects against the accepted revision', async () => {
    server.results = results([]);
    const user = userEvent.setup();
    await showAttendance();
    await user.selectOptions(await screen.findByLabelText('Lesson date for 004201'), DATE);
    await user.selectOptions(screen.getByLabelText('Attendance for Johnny'), 'absent');
    await waitFor(() => expect(sent('POST', '/results')).toHaveLength(1));
    expect(sent('POST', '/results')[0].body.operations[0]).toMatchObject({
        sessionId: session.id,
        datasetId: 'synthetic-dataset',
        classId: 'class-one',
        enrollmentId: 'enrollment-j',
        recordId: `attendance:enrollment-j:${DATE}`,
        kind: 'attendance',
        action: 'upsert',
        baseRevision: 0,
        lessonDate: DATE,
        payload: { status: 'absent' },
    });
    server.results = results([
        attempt({
            recordId: `attendance:enrollment-j:${DATE}`,
            enrollmentId: 'enrollment-j',
            kind: 'attendance',
            payload: { status: 'absent' },
            revision: 7,
        }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Refresh submissions' }));
    await waitFor(() =>
        expect((screen.getByLabelText('Attendance for Johnny') as HTMLSelectElement).value).toBe('absent'),
    );
    await user.selectOptions(screen.getByLabelText('Attendance for Johnny'), 'present');
    await waitFor(() => expect(sent('POST', '/results')).toHaveLength(2));
    expect(sent('POST', '/results')[1].body.operations[0]).toMatchObject({
        recordId: `attendance:enrollment-j:${DATE}`,
        baseRevision: 7,
        payload: { status: 'present' },
    });
    expectNoPersonalData();
});

const DATE2 = '2026-09-11';
/** The fake server keeps what it accepts (upsert by record id) and answers with the revision it assigned; works for attendance and attempts. */
const storeOne = (op: any) => {
    const prev = server.results.records.find(r => r.recordId === op.recordId),
        revision = (prev?.revision ?? 0) + 1;
    server.results = {
        ...server.results,
        records: [
            ...server.results.records.filter(r => r.recordId !== op.recordId),
            {
                ...op,
                revision,
                deleted: op.action === 'delete',
                success: (op.payload.results ?? []).every((x: any) => x.status === 'successful'),
                updatedAt: op.payload.submittedAt ?? '2026-09-04T13:00:00Z',
            },
        ],
    };
    return { operationId: op.operationId, status: 'accepted', revision };
};
// Like the server: every operation of the request is stored and answered with its own receipt.
const store = (c: Call) => ({
    status: 200,
    body: { schemaVersion: 1, receipts: c.body.operations.map(storeOne) },
});
const markDialog = (name: string) => screen.getByRole('dialog', { name: `Mark student: ${name}` });
const openMark = async (user: ReturnType<typeof userEvent.setup>, name = 'Harrold') => {
    await user.click(await screen.findByRole('button', { name: `Mark ${name}` }));
    return screen.findByRole('dialog', { name: `Mark student: ${name}` });
};
const dayBtn = (dialog: HTMLElement, n: number, date: string, s: 'present' | 'absent') =>
    within(dialog).getByRole('button', { name: `Day ${n}, ${date}: ${s}` });
const getsOfResults = () => calls.filter(c => c.method === 'GET' && /\/results\?classId=/.test(c.url)).length;
const cardRow = (n: string) => screen.getByText(n, { selector: 'strong' }).closest('li')!;

describe('per-student popup: attendance', () => {
    const setup = () => {
        server.results = results([
            attempt({
                recordId: `attendance:enrollment-h:${DATE}`,
                kind: 'attendance',
                payload: { status: 'present' },
                revision: 3,
            }),
        ]);
        server.submit = store;
    };
    it('opens on Attendance with one row per lesson day; each tap sends one small request (new record at base 0, correction at the current revision) and reloads nothing', async () => {
        setup();
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        expect(within(dialog).getByRole('tab', { name: 'Attendance' })).toHaveAttribute(
            'aria-selected',
            'true',
        );
        expect(within(dialog).getByText('Day 1')).toBeVisible();
        expect(within(dialog).getByText('Day 2')).toBeVisible();
        expect(dayBtn(dialog, 1, 'Fri Sep 4', 'present')).toHaveAttribute('aria-pressed', 'true');
        const before = calls.length;
        await user.click(dayBtn(dialog, 2, 'Fri Sep 11', 'absent'));
        await waitFor(() => expect(sent('POST', '/results')).toHaveLength(1));
        expect(sent('POST', '/results')[0].body.operations).toHaveLength(1);
        expect(sent('POST', '/results')[0].body.operations[0]).toMatchObject({
            sessionId: session.id,
            datasetId: 'synthetic-dataset',
            classId: 'class-one',
            enrollmentId: 'enrollment-h',
            recordId: `attendance:enrollment-h:${DATE2}`,
            kind: 'attendance',
            action: 'upsert',
            baseRevision: 0,
            lessonDate: DATE2,
            payload: { status: 'absent' },
        });
        await user.click(dayBtn(dialog, 1, 'Fri Sep 4', 'absent'));
        await waitFor(() => expect(sent('POST', '/results')).toHaveLength(2));
        expect(sent('POST', '/results')[1].body.operations[0]).toMatchObject({
            recordId: `attendance:enrollment-h:${DATE}`,
            action: 'upsert',
            baseRevision: 3,
            payload: { status: 'absent' },
        });
        await waitFor(() => expect(within(dialog).getAllByText('Saved')).toHaveLength(2));
        expect(calls.slice(before).filter(c => c.method !== 'POST')).toHaveLength(0); // no reload of anything
        expect(getsOfResults()).toBe(0);
        expect(dayBtn(dialog, 1, 'Fri Sep 4', 'absent')).toHaveAttribute('aria-pressed', 'true');
        expect(within(dialog).getByText('Present 0 · Absent 2 · Unmarked 0')).toBeVisible();
        // The class card and the inline select agree without a reload.
        await user.click(within(dialog).getByRole('button', { name: 'Close marking' }));
        expect(within(cardRow('Harrold')).getByText(/Present 0 · Absent 2/)).toBeVisible();
        await user.selectOptions(screen.getByLabelText('Lesson date for 004201'), DATE2);
        expect((screen.getByLabelText('Attendance for Harrold') as HTMLSelectElement).value).toBe('absent');
        expectNoPersonalData();
    });
    it('tapping the pressed toggle sends unmarked', async () => {
        setup();
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        await user.click(dayBtn(dialog, 1, 'Fri Sep 4', 'present'));
        await waitFor(() => expect(sent('POST', '/results')).toHaveLength(1));
        expect(sent('POST', '/results')[0].body.operations[0]).toMatchObject({
            recordId: `attendance:enrollment-h:${DATE}`,
            baseRevision: 3,
            payload: { status: 'unmarked' },
        });
        await waitFor(() =>
            expect(dayBtn(dialog, 1, 'Fri Sep 4', 'present')).toHaveAttribute('aria-pressed', 'false'),
        );
    });
    it('puts the row back and shows the error when the request fails', async () => {
        setup();
        server.submit = () => ({ status: 500, text: '' });
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        await user.click(dayBtn(dialog, 2, 'Fri Sep 11', 'present'));
        expect(await within(dialog).findByRole('alert')).toHaveTextContent(
            'Not saved: Results could not be reached right now',
        );
        expect(dayBtn(dialog, 2, 'Fri Sep 11', 'present')).toHaveAttribute('aria-pressed', 'false');
        expect(sent('POST', '/results')).toHaveLength(1);
    });
    it('serialises rapid taps on one day: the second is sent after the first with the revision it produced, and the latest tap wins', async () => {
        setup();
        const realFetch = globalThis.fetch;
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                if ((init?.method ?? 'GET') === 'POST') await new Promise(r => setTimeout(r, 120));
                return realFetch(input, init);
            }),
        );
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        await user.click(dayBtn(dialog, 2, 'Fri Sep 11', 'present'));
        await user.click(dayBtn(dialog, 2, 'Fri Sep 11', 'present'));
        expect(dayBtn(dialog, 2, 'Fri Sep 11', 'present')).toHaveAttribute('aria-pressed', 'false');
        await waitFor(() => expect(sent('POST', '/results')).toHaveLength(2), { timeout: 3000 });
        const ops = sent('POST', '/results').map(c => c.body.operations[0]);
        expect(ops[0]).toMatchObject({ baseRevision: 0, payload: { status: 'present' } });
        expect(ops[1]).toMatchObject({ baseRevision: 1, payload: { status: 'unmarked' } });
        await waitFor(() => expect(within(dialog).getByText('Saved')).toBeVisible());
        expect(
            server.results.records.find(r => r.recordId === `attendance:enrollment-h:${DATE2}`),
        ).toMatchObject({ revision: 2, payload: { status: 'unmarked' } });
        expect(dayBtn(dialog, 2, 'Fri Sep 11', 'present')).toHaveAttribute('aria-pressed', 'false');
    });
    it('reloads that class and says so when the change needs supervisor review', async () => {
        setup();
        server.submit = c => ({
            status: 200,
            body: {
                schemaVersion: 1,
                receipts: [
                    { operationId: c.body.operations[0].operationId, status: 'pending_review', revision: 0 },
                ],
            },
        });
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        const gets = getsOfResults();
        await user.click(dayBtn(dialog, 2, 'Fri Sep 11', 'present'));
        expect(await within(dialog).findByText(/Needs supervisor review/)).toBeVisible();
        expect(getsOfResults()).toBe(gets + 1);
        expect(sent('GET', '/results?classId=class-one')).toHaveLength(1);
        expect(dayBtn(dialog, 2, 'Fri Sep 11', 'present')).toHaveAttribute('aria-pressed', 'false');
    });
    it('blocks marks and attendance for an unresolved enrolment', async () => {
        setup();
        mocks.roster.mockResolvedValue(privateRoster(course, false));
        const user = userEvent.setup();
        show(false);
        const label = 'Unresolved student (enrollme)';
        expect(await screen.findByRole('button', { name: 'Mark ' + label })).toBeDisabled();
        await user.selectOptions(screen.getByLabelText('Lesson date for 004201'), DATE);
        expect(screen.getByLabelText('Attendance for ' + label)).toBeDisabled();
        expect(sent('POST', '/results')).toHaveLength(0);
    });
    it('finishes a tap whose save is still on its way when the popup moves to the next swimmer', async () => {
        setup();
        const realFetch = globalThis.fetch;
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                if ((init?.method ?? 'GET') === 'POST') await new Promise(r => setTimeout(r, 150));
                return realFetch(input, init);
            }),
        );
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        await user.click(dayBtn(dialog, 2, 'Fri Sep 11', 'absent'));
        await user.click(within(dialog).getByRole('button', { name: /^Next student/ }));
        await screen.findByRole('dialog', { name: 'Mark student: Johnny' });
        await waitFor(() =>
            expect(server.results.records.some(r => r.recordId === `attendance:enrollment-h:${DATE2}`)).toBe(
                true,
            ),
        );
        expect(sent('POST', '/results')).toHaveLength(1);
    });
});
describe('per-student popup: who is in it', () => {
    it('offers Mark to every active swimmer, walks all of them with Last and Next, and a class-level Mark opens the first', async () => {
        server.results = results([]);
        const user = userEvent.setup();
        show(false);
        await screen.findByRole('button', { name: 'Mark Harrold' });
        expect(screen.getByRole('button', { name: 'Mark Johnny' })).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Mark class 004201' }));
        let dialog = await screen.findByRole('dialog', { name: 'Mark student: Harrold' });
        expect(within(dialog).getByText('Student 1 of 2')).toBeVisible();
        expect(within(dialog).getByRole('button', { name: 'Previous student: none' })).toBeDisabled();
        await user.click(within(dialog).getByRole('button', { name: 'Next student: Johnny' }));
        dialog = await screen.findByRole('dialog', { name: 'Mark student: Johnny' });
        expect(within(dialog).getByText('Student 2 of 2')).toBeVisible();
        expect(within(dialog).getByRole('button', { name: 'Next student: none' })).toBeDisabled();
        await user.click(within(dialog).getByRole('button', { name: 'Previous student: Harrold' }));
        await screen.findByRole('dialog', { name: 'Mark student: Harrold' });
        expect(sent('POST', '/results')).toHaveLength(0);
    });
    it('gives no Mark button to a swimmer who left the class, and no class-level Mark with nobody active', async () => {
        server.registry!.courses[0].swimmers[0].active = false;
        server.results = results([]);
        await showAttendance();
        await screen.findByRole('region', { name: /004201/ });
        expect(screen.queryByRole('button', { name: 'Mark Harrold' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Mark Johnny' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Take attendance for 004201' })).not.toBeInTheDocument();
    });
    it('shows the Progress button in the card (hidden below 768px by class) and no per-student progress in the popup', async () => {
        server.results = results([]);
        show(false);
        const progress = await screen.findByRole('button', { name: 'Open skill progress for Harrold' });
        expect(progress.className).toContain('max-md:hidden');
        expect(screen.queryByRole('button', { name: /Take attendance/ })).not.toBeInTheDocument();
    });
    it('makes the page behind the popup unreachable: card buttons neither replace it nor lose its ticks', async () => {
        markableTwo();
        const user = userEvent.setup();
        show(false);
        const dialog = await openMark(user);
        await user.click(within(dialog).getByRole('tab', { name: 'Skills' }));
        await user.click(within(dialog).getByRole('checkbox', { name: SK['Splash1:1'] }));
        const behind = screen.getByRole('button', { name: 'Open skill progress for Johnny' });
        expect(behind.closest('[inert]')).not.toBeNull();
        expect(dialog.closest('[inert]')).toBeNull();
        act(() => {
            behind.click();
        });
        act(() => {
            screen.getByRole('button', { name: 'Mark Johnny' }).click();
        });
        act(() => {
            screen.getByRole('button', { name: 'Mark class 004201' }).click();
        });
        expect(screen.getByRole('dialog', { name: 'Mark student: Harrold' })).toBeVisible();
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
        expect(
            within(screen.getByRole('dialog', { name: 'Mark student: Harrold' })).getByRole('checkbox', {
                name: SK['Splash1:1'],
            }),
        ).toBeChecked();
    });
    it('lets a swimmer who left the class be seen but not changed once a refresh shows it', async () => {
        server.results = results([]);
        const user = userEvent.setup();
        show(false);
        await openMark(user);
        server.registry!.courses[0].swimmers[0].active = false;
        await user.click(screen.getByRole('button', { name: 'Refresh submissions' }));
        await waitFor(() => expect(dayBtn(markDialog('Harrold'), 1, 'Fri Sep 4', 'present')).toBeDisabled());
        await user.click(within(markDialog('Harrold')).getByRole('tab', { name: 'Skills' }));
        expect(
            within(markDialog('Harrold')).getByText(
                'Harrold is no longer in this class, so their report card cannot be marked here.',
            ),
        ).toBeVisible();
    });
});

it('gives instructors the scoped classes only, without grants, reconciliation or conflict-resolution controls', async () => {
    server.results = results([attempt()], {
        conflicts: [{ id: 'conflict-one', operation: attempt(), current: attempt(), resolved: false }],
    });
    show(false);
    expect(
        await screen.findByText(
            'Some submissions need supervisor review. Accepted results remain displayed until those conflicts are resolved.',
        ),
    ).toBeVisible();
    expect(
        [...document.querySelectorAll('[data-component="results-class-card"]')].map(e =>
            e.getAttribute('data-class-id'),
        ),
    ).toEqual(['class-one']);
    for (const heading of ['Identity reconciliation', 'Conflicts requiring review', 'Tablet access grants'])
        expect(screen.queryByText(heading)).not.toBeInTheDocument();
    for (const name of ['Keep current', 'Accept incoming', 'Revoke access', 'Confirm reconciliation'])
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(calls.some(c => c.url.includes('result-grants') || c.url.includes('result-classes'))).toBe(false);
    expect(calls.every(c => c.method === 'GET' || c.url.endsWith('/results/read'))).toBe(true);
    expect(mocks.roster).toHaveBeenCalledWith(expect.objectContaining({ sessionId: session.id }));
});

it('builds completed sheets from accepted server-successful records only and ignores records of unknown curriculum versions', async () => {
    server.registry!.courses[0].swimmers.push({
        sourceId: 'source-gone',
        enrollmentId: 'enrollment-gone',
        matchKey: 'c'.repeat(64),
        active: false,
    });
    server.registry!.courses.push({
        sourceId: courseSourceId(session.id, 'other'),
        classId: 'class-two',
        instructorId: 'instructor-two',
        lessonDates: [DATE],
        swimmers: [],
    });
    const skill = (recordId: string, over: Partial<ResultRecord> = {}) =>
        attempt({ recordId, payload: { ...attempt().payload, skillId: 'Splash1:2' }, success: true, ...over });
    const good = [
        skill('a'),
        skill('b'),
        skill('c', { success: false }),
        skill('d', { deleted: true, action: 'delete' }),
        skill('e', { classId: 'class-two' }),
        skill('f', { enrollmentId: 'enrollment-gone' }),
        attempt({
            recordId: `attendance:enrollment-h:${DATE}`,
            kind: 'attendance',
            payload: { status: 'present' },
        }),
        attempt({
            recordId: `attendance:enrollment-j:${DATE}`,
            enrollmentId: 'enrollment-j',
            kind: 'attendance',
            payload: { status: 'absent' },
        }),
    ];
    server.results = results([...good, skill('old', { curriculumVersion: 'templates-older' })], {
        conflicts: [
            {
                id: 'elsewhere',
                operation: skill('x', { classId: 'class-two' }),
                current: null,
                resolved: false,
            },
        ],
    });
    const user = userEvent.setup();
    await showAttendance();
    await screen.findByRole('button', { name: 'Open skill progress for Harrold' });
    await printVia(user, 'Print for 004201', 'attendance');
    await waitFor(() => expect(mocks.print).toHaveBeenCalledTimes(1));
    const request = mocks.print.mock.calls[0][0];
    expect(request.rosters).toHaveLength(1);
    expect(request.rosters[0].template).toBe('Splash1');
    const roster = request.rosters[0].roster;
    // The sheet's columns are the previous curriculum's skills; results are computed in the current one.
    expect(roster.completed).toEqual({
        curriculumVersion: COMPLETED_PRINT_CURRICULUM_VERSION,
        lessonDates: [DATE, '2026-09-11'],
        options: { attendance: true, skillChecks: true, highlights: false, completion: true },
    });
    expect(roster.students).toEqual([
        {
            name: 'Harrold',
            enrollmentId: 'enrollment-h',
            results: {
                attendance: { [DATE]: 'present' },
                successfulAttempts: { 'Splash1:2': 2 },
                currentAttempts: { 'Splash1:2': 2 },
            },
        },
        {
            name: 'Johnny',
            enrollmentId: 'enrollment-j',
            results: { attendance: { [DATE]: 'absent' }, successfulAttempts: {}, currentAttempts: {} },
        },
    ]);
});

it('lists swimmers in blank-sheet name order on the completed sheet and the class card, not in database order', async () => {
    server.registry!.courses[0].swimmers.reverse();
    server.results = results([attempt({ recordId: 'attempt-j', enrollmentId: 'enrollment-j' }), attempt()]);
    const user = userEvent.setup();
    await showAttendance();
    const card = await screen.findByRole('region', { name: /\(004201\)/ });
    await within(card).findByRole('button', { name: 'Open skill progress for Johnny' });
    expect(
        within(card)
            .getAllByRole('button', { name: /^Open skill progress for / })
            .map(b => b.getAttribute('aria-label')),
    ).toEqual(['Open skill progress for Harrold', 'Open skill progress for Johnny']);
    await printVia(user, 'Print for 004201', 'attendance');
    await waitFor(() => expect(mocks.print).toHaveBeenCalledTimes(1));
    expect(
        mocks.print.mock.calls[0][0].rosters[0].roster.students.map((s: { name: string }) => s.name),
    ).toEqual(['Harrold', 'Johnny']);
});

it('batches registered classes and only reads history for the opened class', async () => {
    server.registry!.courses.push({
        sourceId: courseSourceId(session.id, 'other'),
        classId: 'class-two',
        instructorId: 'instructor-two',
        lessonDates: [DATE],
        swimmers: [],
    });
    server.results = results([attempt(), attempt({ recordId: 'other-attempt', classId: 'class-two' })]);
    const user = userEvent.setup();
    await showAttendance();
    await user.click(await screen.findByRole('button', { name: 'Open skill progress for Harrold' }));
    await screen.findByText('Submitted records and revision history');
    await waitFor(() => expect(sent('GET', '/results?classId=class-one')).toHaveLength(1));
    expect(getsOfResults()).toBe(1);
    expect(sent('POST', '/results/read').map(c => c.body.classIds)).toEqual([['class-one', 'class-two']]);
});

it('prints one instructor or every instructor in one job from the page-level Print popup, skipping classes that are not ready and saying why', async () => {
    server.registry!.courses.push({
        sourceId: courseSourceId(session.id, 'other'),
        classId: 'class-two',
        instructorId: 'instructor-two',
        lessonDates: [DATE],
        swimmers: [],
    });
    server.results = results([
        attempt({ payload: { ...attempt().payload, skillId: 'Splash1:2' }, success: true }),
    ]);
    const user = userEvent.setup();
    await showAttendance();
    // One page-level Print button replaces the per-instructor and all-instructors buttons.
    await screen.findByRole('button', { name: 'Print' });
    expect(
        screen.queryByRole('button', { name: /^Print (all|completed|report cards for)/ }),
    ).not.toBeInTheDocument();
    await printVia(user, 'Print', 'attendance');
    await waitFor(() => expect(mocks.print).toHaveBeenCalledTimes(1));
    expect(
        mocks.print.mock.calls[0][0].rosters.map((r: { roster: { code: string } }) => r.roster.code),
    ).toEqual(['004201']);
    expect(screen.queryByRole('dialog', { name: /^Print: / })).not.toBeInTheDocument();
    expect(screen.getByText('Printed 1 of 2 classes.')).toBeVisible();
    expect(
        screen.getByText(
            /other Class other \(Unassigned\): Load and reconcile every student name before printing/,
        ),
    ).toBeVisible();
    // Printing changes nothing on the server, so it does not reload every class afterwards.
    expect(sent('POST', '/results/read')).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText('Instructor'), course.instructor);
    expect(document.querySelectorAll('[data-component="results-class-card"]')).toHaveLength(1);
    await printVia(user, 'Print', 'attendance');
    await waitFor(() => expect(mocks.print).toHaveBeenCalledTimes(2));
    expect(mocks.print.mock.calls[1][0].rosters).toHaveLength(1);
    expect(screen.getByText('Printed 1 of 1 classes.')).toBeVisible();
    await user.selectOptions(screen.getByLabelText('Instructor'), 'Unassigned');
    await printVia(user, 'Print', 'attendance');
    expect(await screen.findByRole('alert')).toHaveTextContent('None of these classes can print yet');
    expect(screen.getByRole('dialog', { name: 'Print: Unassigned (1 class)' })).toBeVisible();
    expect(mocks.print).toHaveBeenCalledTimes(2);
});

it('prints filled report cards for a class, one swimmer, or every instructor, on blank or pre-printed paper, and keeps the last choices', async () => {
    server.registry!.courses.push({
        sourceId: courseSourceId(session.id, 'other'),
        classId: 'class-two',
        instructorId: 'instructor-two',
        lessonDates: [DATE],
        swimmers: [],
    });
    server.results = results(
        [1, 2, 3].map(i =>
            attempt({
                recordId: `ok-${i}`,
                payload: {
                    ...attempt().payload,
                    skillId: 'Splash1:1',
                    results: [{ subskillId: 'Splash1:1:1', status: 'successful' }],
                },
                success: true,
            }),
        ),
    );
    mocks.cards.mockReset().mockResolvedValue(undefined);
    const user = userEvent.setup();
    await showAttendance();
    await printVia(user, 'Print for 004201', 'report');
    await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
    const doc = new DOMParser().parseFromString(mocks.cards.mock.calls[0][0], 'text/html');
    expect([...doc.querySelectorAll('[data-field="participant"]')].map(f => f.textContent)).toEqual([
        'Harrold',
        'Johnny',
    ]);
    expect(doc.querySelectorAll('.rc-page')).toHaveLength(4);
    expect(doc.querySelectorAll('img.rc-scan')).toHaveLength(4);
    const harrold = doc.querySelectorAll('.rc-page[data-side="inside"]')[0],
        johnny = doc.querySelectorAll('.rc-page[data-side="inside"]')[1];
    expect(harrold.querySelector('[data-criterion="Splash1:1:1"]')).not.toBeNull();
    expect(johnny.querySelector('[data-criterion]')).toBeNull();
    expect(doc.querySelector('style')!.textContent).toContain('.rc-hl');
    // One swimmer from the progress popup: the print popup opens for that swimmer, report card only, and starts from the last choices.
    await user.click(screen.getByRole('button', { name: 'Open skill progress for Johnny' }));
    await user.click(screen.getByRole('button', { name: 'Print report card' }));
    const one = within(await screen.findByRole('dialog', { name: 'Print: Johnny' }));
    expect(screen.queryByRole('tab', { name: 'Attendance' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Johnny' })).not.toBeInTheDocument();
    await user.selectOptions(one.getByLabelText('Report card paper'), 'preprinted');
    await user.click(one.getByRole('button', { name: 'Print report card' }));
    await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(2));
    const single = new DOMParser().parseFromString(mocks.cards.mock.calls[1][0], 'text/html');
    expect([...single.querySelectorAll('[data-field="participant"]')].map(f => f.textContent)).toEqual([
        'Johnny',
    ]);
    expect(single.querySelectorAll('img')).toHaveLength(0);
    // The page-level Print remembers the paper chosen above and prints every ready class.
    await printVia(user, 'Print', 'report');
    await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(3));
    expect(
        new DOMParser().parseFromString(mocks.cards.mock.calls[2][0], 'text/html').querySelectorAll('img'),
    ).toHaveLength(0);
    expect(screen.getByText('Printed 1 of 2 classes.')).toBeVisible();
    expect(calls.every(c => c.method === 'GET' || c.url.endsWith('/results/read'))).toBe(true);
});

it('leaves out the check marks and the front page, and prints a single swimmer from the row Print button', async () => {
    server.results = results(
        [1, 2, 3].map(i =>
            attempt({
                recordId: `ok-${i}`,
                payload: {
                    ...attempt().payload,
                    skillId: 'Splash1:1',
                    results: [{ subskillId: 'Splash1:1:1', status: 'successful' }],
                },
                success: true,
            }),
        ),
    );
    mocks.cards.mockReset().mockResolvedValue(undefined);
    const user = userEvent.setup();
    await showAttendance();
    await printVia(user, 'Print for 004201', 'report', ['Check marks', 'Front page']);
    await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
    const doc = new DOMParser().parseFromString(mocks.cards.mock.calls[0][0], 'text/html');
    expect(doc.querySelectorAll('.rc-tick')).toHaveLength(0);
    expect(doc.querySelectorAll('.rc-page[data-side="outside"]')).toHaveLength(0);
    expect(doc.querySelectorAll('.rc-page[data-side="inside"]')).toHaveLength(2);
    // The row button: one swimmer, starting from the last choices (check marks and front page off); both are switched back on here.
    await printVia(user, 'Print report card for Harrold', 'report', ['Check marks', 'Front page']);
    await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(2));
    const one = new DOMParser().parseFromString(mocks.cards.mock.calls[1][0], 'text/html');
    expect([...one.querySelectorAll('[data-field="participant"]')].map(f => f.textContent)).toEqual([
        'Harrold',
    ]);
    expect(one.querySelectorAll('.rc-tick').length).toBeGreaterThan(0);
    expect(one.querySelectorAll('.rc-page[data-side="outside"]')).toHaveLength(1);
    expect(screen.queryByRole('dialog', { name: /^Print: / })).not.toBeInTheDocument();
});

it('prints the attendance sheet with the chosen options', async () => {
    server.results = results([
        attempt({ payload: { ...attempt().payload, skillId: 'Splash1:2' }, success: true }),
    ]);
    const user = userEvent.setup();
    await showAttendance();
    await printVia(user, 'Print for 004201', 'attendance', [
        'Highlights for skills not fully complete',
        'Skill checks',
    ]);
    await waitFor(() => expect(mocks.print).toHaveBeenCalledTimes(1));
    expect(mocks.print.mock.calls[0][0].rosters[0].roster.completed.options).toEqual({
        attendance: true,
        skillChecks: false,
        highlights: true,
        completion: true,
    });
});

/** The fake server keeps what it accepts (upsert by record id), like the other marking tests. */
// Accepts every operation of the request, each with its own receipt (the server reports revision 1 for a new record).
const keepAccepted = (c: Call) => ({
    status: 200,
    body: {
        schemaVersion: 1,
        receipts: c.body.operations.map((op: any) => {
            const prev = server.results.records.find(r => r.recordId === op.recordId);
            server.results = {
                ...server.results,
                records: [
                    ...server.results.records.filter(r => r.recordId !== op.recordId),
                    {
                        ...op,
                        revision: (prev?.revision ?? 0) + 1,
                        deleted: false,
                        success: op.payload.results.every((x: any) => x.status === 'successful'),
                        updatedAt: op.payload.submittedAt,
                    },
                ],
            };
            return { operationId: op.operationId, status: 'accepted', revision: 1 };
        }),
    },
});

it('prints the report cards of everyone who can be printed, lists who was skipped, and still blocks on unresolved conflicts', async () => {
    mocks.cards.mockReset().mockResolvedValue(undefined);
    mocks.roster.mockResolvedValue(privateRoster(course, false));
    server.results = results([]);
    const user = userEvent.setup();
    await showAttendance();
    await printVia(user, 'Print for 004201', 'report');
    await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
    const doc = new DOMParser().parseFromString(mocks.cards.mock.calls[0][0], 'text/html');
    expect([...doc.querySelectorAll('[data-field="participant"]')].map(f => f.textContent)).toEqual([
        'Harrold',
    ]);
    const notice = screen.getByText('Swimmers not printed:').closest('div')!;
    expect(
        within(notice).getByText(
            /^004201 Splash1 : 4:00 PM - 4:30 PM \(.+\): Unresolved student \(enrollme\) \(name not resolved yet\)$/,
        ),
    ).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The unresolved swimmer has no row Print button to use.
    expect(
        screen.getByRole('button', { name: 'Print report card for Unresolved student (enrollme)' }),
    ).toBeDisabled();
    // The page-level Print lists the skipped swimmers per class as well.
    await printVia(user, 'Print', 'report');
    await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Printed 1 of 1 classes.')).toBeVisible();
    expect(screen.getByText(/Unresolved student \(enrollme\) \(name not resolved yet\)/)).toBeVisible();
    expect(
        screen.getByRole('button', { name: 'Open skill progress for Unresolved student (enrollme)' }),
    ).toBeDisabled();
    // Unresolved conflicts still refuse the class.
    server.results = results([], {
        conflicts: [
            {
                id: 'conflict-one',
                operation: { ...attempt(), operationId: 'incoming-op' },
                current: null,
                resolved: false,
            },
        ],
    });
    await user.click(screen.getByRole('button', { name: 'Refresh submissions' }));
    await screen.findByText('Conflicts requiring review');
    await screen.findAllByRole('button', { name: 'Accept incoming' });
    await printVia(user, 'Print for 004201', 'report');
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'Resolve this class’s conflicts before printing.',
    );
    expect(mocks.cards).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'Close print options' }));
    // Completed sheets keep their rule: every swimmer must resolve.
    await printVia(user, 'Print for 004201', 'attendance');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Resolve this class|reconcile every student/);
});

// Two swimmers who can be marked in the same class: Johnny's name resolves too and he already has skill 1 ticked on his card.
function markableTwo() {
    const ids = Object.keys(curriculum.criteria as Record<string, string>).filter(id =>
        id.startsWith('Splash1:1:'),
    );
    server.results = results(
        [1, 2, 3].map(i =>
            attempt({
                operationId: `op-j${i}`,
                recordId: `attempt-j${i}`,
                enrollmentId: 'enrollment-j',
                payload: {
                    skillId: 'Splash1:1',
                    createdAt: '2026-09-04T12:00:00Z',
                    submittedAt: '2026-09-04T12:01:00Z',
                    results: ids.map(subskillId => ({ subskillId, status: 'successful' as const })),
                },
                success: true,
            }),
        ),
    );
    server.submit = keepAccepted;
}
const SK = curriculum.skills as Record<string, string>;
it('keeps the supervisor page without an Upload CSV button', async () => {
    show();
    await screen.findByRole('button', { name: 'Refresh submissions' });
    expect(screen.queryByRole('button', { name: 'Upload CSV' })).not.toBeInTheDocument();
});
describe('per-student popup: skills save by themselves', () => {
    const skillsTab = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
        await user.click(within(dialog).getByRole('tab', { name: 'Skills' }));
        return dialog;
    };
    it('saves ticks as three valid, fully successful attempts for the right swimmer when pressing Next, then shows the other swimmer on the same tab; Last shows the saved ticks', async () => {
        markableTwo();
        const user = userEvent.setup();
        show(false);
        const dialog = await skillsTab(user, await openMark(user));
        await user.click(within(dialog).getByRole('checkbox', { name: SK['Splash1:2'] }));
        expect(sent('POST', '/results')).toHaveLength(0);
        await user.click(within(dialog).getByRole('button', { name: 'Next student: Johnny' }));
        const next = await screen.findByRole('dialog', { name: 'Mark student: Johnny' });
        expect(sent('POST', '/results')).toHaveLength(1); // one request for all of the swimmer's changes
        const ops = sent('POST', '/results').flatMap(c => c.body.operations);
        expect(ops).toHaveLength(3);
        for (const op of ops)
            expect(op).toMatchObject({
                classId: 'class-one',
                enrollmentId: 'enrollment-h',
                kind: 'attempt',
                action: 'upsert',
                baseRevision: 0,
                lessonDate: DATE2,
                curriculumVersion: V,
                payload: { skillId: 'Splash1:2' },
            });
        expect(new Set(ops.map(o => o.recordId)).size).toBe(3);
        expect(within(next).getByRole('tab', { name: 'Skills' })).toHaveAttribute('aria-selected', 'true');
        expect(within(next).getByRole('checkbox', { name: SK['Splash1:1'] })).toBeChecked();
        expect(within(next).getByRole('checkbox', { name: SK['Splash1:2'] })).not.toBeChecked();
        await user.click(within(next).getByRole('button', { name: 'Previous student: Harrold' }));
        const back = await screen.findByRole('dialog', { name: 'Mark student: Harrold' });
        await waitFor(() =>
            expect(within(back).getByRole('checkbox', { name: SK['Splash1:2'] })).toBeChecked(),
        );
        expect(sent('POST', '/results')).toHaveLength(1);
        expect(within(back).getByText(/No pending changes/)).toBeVisible();
        await user.click(within(back).getByRole('button', { name: 'Close marking' }));
        expect(within(cardRow('Harrold')).getByText(/1 skill at 3 \/ 3/)).toBeVisible();
        expectNoPersonalData();
    });
    it('saves when switching to the Attendance tab, and saves for the swimmer on screen when stepping back', async () => {
        markableTwo();
        const user = userEvent.setup();
        show(false);
        const dialog = await skillsTab(user, await openMark(user, 'Johnny'));
        await user.click(within(dialog).getByRole('checkbox', { name: SK['Splash1:2'] }));
        await user.click(within(dialog).getByRole('tab', { name: 'Attendance' }));
        await waitFor(() =>
            expect(within(markDialog('Johnny')).getByRole('tab', { name: 'Attendance' })).toHaveAttribute(
                'aria-selected',
                'true',
            ),
        );
        expect(sent('POST', '/results')).toHaveLength(1);
        expect(sent('POST', '/results')[0].body.operations).toHaveLength(3);
        for (const op of sent('POST', '/results')[0].body.operations)
            expect(op).toMatchObject({ enrollmentId: 'enrollment-j', payload: { skillId: 'Splash1:2' } });
        await user.click(within(markDialog('Johnny')).getByRole('tab', { name: 'Skills' }));
        await user.click(within(markDialog('Johnny')).getByRole('checkbox', { name: SK['Splash1:3'] }));
        await user.click(
            within(markDialog('Johnny')).getByRole('button', { name: 'Previous student: Harrold' }),
        );
        await screen.findByRole('dialog', { name: 'Mark student: Harrold' });
        expect(sent('POST', '/results')).toHaveLength(2);
        expect(sent('POST', '/results')[1].body.operations).toHaveLength(3);
        for (const op of sent('POST', '/results')[1].body.operations)
            expect(op).toMatchObject({ enrollmentId: 'enrollment-j', payload: { skillId: 'Splash1:3' } });
    });
    it('saves pending ticks when the popup is closed (X, Escape or the backdrop) and then closes, without asking', async () => {
        markableTwo();
        const user = userEvent.setup();
        show(false);
        const dialog = await skillsTab(user, await openMark(user));
        await user.click(within(dialog).getByRole('checkbox', { name: SK['Splash1:2'] }));
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(sent('POST', '/results')).toHaveLength(1);
        for (const op of sent('POST', '/results')[0].body.operations)
            expect(op).toMatchObject({ enrollmentId: 'enrollment-h', payload: { skillId: 'Splash1:2' } });
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        await waitFor(() => expect(within(cardRow('Harrold')).getByText(/1 skill at 3 \/ 3/)).toBeVisible());
    });
    it('stays on the swimmer and tab with the error and the edits when the save fails (Skills), and reloads what saved after a partial failure', async () => {
        markableTwo();
        // The second operation of the request is refused; the others are saved.
        server.submit = c => ({
            status: 200,
            body: {
                schemaVersion: 1,
                receipts: c.body.operations.map((op: any, i: number) =>
                    i === 1
                        ? {
                              operationId: op.operationId,
                              status: 'rejected',
                              revision: 0,
                              reason: 'The class is locked',
                          }
                        : storeOne(op),
                ),
            },
        });
        const user = userEvent.setup();
        show(false);
        const dialog = await skillsTab(user, await openMark(user));
        await user.click(within(dialog).getByRole('checkbox', { name: SK['Splash1:2'] }));
        await user.click(within(dialog).getByRole('button', { name: 'Next student: Johnny' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('The class is locked');
        await waitFor(() =>
            expect(
                within(markDialog('Harrold')).getByRole('button', { name: 'Next student: Johnny' }),
            ).toBeEnabled(),
        );
        expect(screen.queryByRole('dialog', { name: 'Mark student: Johnny' })).not.toBeInTheDocument();
        expect(within(markDialog('Harrold')).getByRole('tab', { name: 'Skills' })).toHaveAttribute(
            'aria-selected',
            'true',
        );
        expect(within(markDialog('Harrold')).getByRole('checkbox', { name: SK['Splash1:2'] })).toBeChecked(); // the edits are kept even though only part of them was accepted
        expect(sent('POST', '/results')).toHaveLength(1);
        expect(
            server.results.records.filter(
                r => r.enrollmentId === 'enrollment-h' && r.payload.skillId === 'Splash1:2',
            ),
        ).toHaveLength(2);
        expect(
            calls
                .slice(calls.findIndex(c => c.method === 'POST'))
                .some(c => c.method === 'GET' && /\/results\?classId=/.test(c.url)),
        ).toBe(true);
    });
    it('stays with the error and every edit when the whole request fails (500), on the Skills tab', async () => {
        markableTwo();
        server.submit = () => ({ status: 500, text: '' });
        const user = userEvent.setup();
        show(false);
        const dialog = await skillsTab(user, await openMark(user));
        await user.click(within(dialog).getByRole('checkbox', { name: SK['Splash1:2'] }));
        await user.click(within(dialog).getByRole('tab', { name: 'Attendance' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Results could not be reached right now');
        await waitFor(() =>
            expect(within(markDialog('Harrold')).getByRole('tab', { name: 'Skills' })).toBeEnabled(),
        );
        expect(within(markDialog('Harrold')).getByRole('tab', { name: 'Skills' })).toHaveAttribute(
            'aria-selected',
            'true',
        );
        expect(within(markDialog('Harrold')).getByRole('checkbox', { name: SK['Splash1:2'] })).toBeChecked();
        expect(within(markDialog('Harrold')).getByText(/pending change/)).toBeVisible();
    });
    describe('per-student popup: completion overrides', () => {
        const skillsTab = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
            await user.click(within(dialog).getByRole('tab', { name: 'Skills' }));
            return dialog;
        };
        const passBox = (dialog: HTMLElement) =>
            within(within(dialog).getByRole('region', { name: 'Completion' })).getByRole('checkbox', {
                name: 'Pass this level even though some skills are not complete',
            });
        const nextLevel = (dialog: HTMLElement) =>
            within(within(dialog).getByRole('region', { name: 'Completion' })).getByRole('combobox', {
                name: 'Recommended next level',
            });
        it('saves a pass and a next level with the ticks in the one request, shows it on the class card and prints it on the report card without ticking unearned boxes', async () => {
            markableTwo();
            server.submit = store;
            mocks.cards.mockReset().mockResolvedValue(undefined);
            const user = userEvent.setup();
            show(false);
            const dialog = await skillsTab(user, await openMark(user));
            await user.click(within(dialog).getByRole('checkbox', { name: SK['Splash1:2'] }));
            await user.click(passBox(dialog));
            await user.selectOptions(nextLevel(dialog), 'Splash3');
            await user.click(within(dialog).getByRole('button', { name: 'Next student: Johnny' }));
            await screen.findByRole('dialog', { name: 'Mark student: Johnny' });
            expect(sent('POST', '/results')).toHaveLength(1);
            const ops = sent('POST', '/results')[0].body.operations;
            expect(ops.map((o: any) => o.kind)).toEqual(['attempt', 'attempt', 'attempt', 'outcome']);
            expect(ops[3]).toEqual({
                operationId: expect.any(String),
                sessionId: session.id,
                datasetId: 'synthetic-dataset',
                classId: 'class-one',
                enrollmentId: 'enrollment-h',
                recordId: 'outcome:enrollment-h',
                kind: 'outcome',
                action: 'upsert',
                baseRevision: 0,
                lessonDate: DATE,
                curriculumVersion: V,
                payload: { pass: true, nextLevel: 'Splash3' },
            });
            await user.click(within(markDialog('Johnny')).getByRole('button', { name: 'Close marking' }));
            expect(
                within(cardRow('Harrold')).getByText(
                    /Passed by the instructor · Recommended next level: Splash 3/,
                ),
            ).toBeVisible();
            await printVia(user, 'Print report card for Harrold', 'report');
            await waitFor(() => expect(mocks.cards).toHaveBeenCalledTimes(1));
            const doc = new DOMParser().parseFromString(mocks.cards.mock.calls[0][0], 'text/html');
            // Splash 3 has no box on this (Splash 1) card: written as text, no next level box ticked, and the only skill box is the earned one.
            expect([...doc.querySelectorAll('[data-next-level]')]).toHaveLength(0);
            expect(doc.querySelector('[data-next-level-text]')?.textContent).toBe('Splash 3');
            expect(
                [...doc.querySelectorAll('[data-criterion]')].map(e => e.getAttribute('data-criterion')),
            ).toEqual([]);
            expectNoPersonalData();
        });
        it('before the server accepts overrides: saves the ticks, explains in plain words, puts the override back and then lets the swimmer go', async () => {
            markableTwo();
            // What the current database does: every outcome operation is refused on its own, the other operations are saved.
            server.submit = c => ({
                status: 200,
                body: {
                    schemaVersion: 1,
                    receipts: c.body.operations.map((op: any) =>
                        op.kind === 'outcome'
                            ? {
                                  operationId: op.operationId,
                                  status: 'rejected',
                                  revision: 0,
                                  reason: 'invalid_operation',
                              }
                            : storeOne(op),
                    ),
                },
            });
            const user = userEvent.setup();
            show(false);
            const dialog = await skillsTab(user, await openMark(user));
            await user.click(within(dialog).getByRole('checkbox', { name: SK['Splash1:2'] }));
            await user.click(passBox(dialog));
            await user.click(within(dialog).getByRole('button', { name: 'Next student: Johnny' }));
            expect(await within(markDialog('Harrold')).findByRole('alert')).toHaveTextContent(
                'Saved the skill ticks for Harrold, but not the pass or next level choice: the server does not accept these choices yet.',
            );
            await waitFor(() => expect(passBox(markDialog('Harrold'))).not.toBeChecked());
            expect(
                within(markDialog('Harrold')).getByRole('checkbox', { name: SK['Splash1:2'] }),
            ).toBeChecked();
            expect(within(markDialog('Harrold')).getByText(/No pending changes/)).toBeVisible();
            expect(
                server.results.records.filter(
                    r => r.enrollmentId === 'enrollment-h' && r.payload.skillId === 'Splash1:2',
                ),
            ).toHaveLength(3);
            expect(server.results.records.some(r => r.kind === 'outcome')).toBe(false);
            await user.click(
                within(markDialog('Harrold')).getByRole('button', { name: 'Next student: Johnny' }),
            );
            await screen.findByRole('dialog', { name: 'Mark student: Johnny' });
            expect(sent('POST', '/results')).toHaveLength(1);
            // An override alone gets its own sentence; attendance taps are unaffected.
            await user.click(passBox(markDialog('Johnny')));
            await user.click(within(markDialog('Johnny')).getByRole('tab', { name: 'Attendance' }));
            expect(await within(markDialog('Johnny')).findByRole('alert')).toHaveTextContent(
                'The pass or next level choice for Johnny was not saved: the server does not accept these choices yet.',
            );
            await waitFor(() => expect(passBox(markDialog('Johnny'))).not.toBeChecked());
            await user.click(within(markDialog('Johnny')).getByRole('tab', { name: 'Attendance' }));
            await waitFor(() =>
                expect(within(markDialog('Johnny')).getByRole('tab', { name: 'Attendance' })).toHaveAttribute(
                    'aria-selected',
                    'true',
                ),
            );
            await user.click(dayBtn(markDialog('Johnny'), 1, 'Fri Sep 4', 'present'));
            await waitFor(() => expect(sent('POST', '/results')).toHaveLength(3));
            expect(sent('POST', '/results')[2].body.operations).toEqual([
                expect.objectContaining({
                    kind: 'attendance',
                    enrollmentId: 'enrollment-j',
                    payload: { status: 'present' },
                }),
            ]);
        });
    });
    it('shows only the classes linked to the signed-in account in the Instructor view', async () => {
        server.registry!.courses.push({
            sourceId: courseSourceId(session.id, 'other'),
            classId: 'class-two',
            instructorId: 'instructor-two',
            lessonDates: [DATE],
            swimmers: [],
        });
        const ids = () =>
            [...document.querySelectorAll('[data-component="results-class-card"]')].map(e =>
                e.getAttribute('data-class-id'),
            );
        const all = render(<ResultsView session={session} />);
        await waitFor(() => expect(ids()).toEqual(['class-one', 'class-two']));
        all.unmount();
        render(<ResultsView session={session} ownClassIds={['class-two']} />);
        await waitFor(() => expect(ids()).toEqual(['class-two']));
    });
});
it.each(['accepted', 'already_accepted'])(
    'reconciles %s attendance against an open conflict and loads its history on progress',
    async status => {
        const recordId = `attendance:enrollment-h:${DATE}`;
        const original = attempt({ recordId, kind: 'attendance', payload: { status: 'present' } });
        const conflict = { id: 'pending', operation: original, current: original, resolved: false };
        server.results = results([original], { conflicts: [conflict] });
        server.submit = c => {
            const receipt = storeOne(c.body.operations[0]);
            const saved = server.results.records[0];
            server.results.history = [{ recordId, revision: 4, record: saved }];
            server.results.conflicts = [{ ...conflict, current: saved }];
            return { status: 200, body: { receipts: [{ ...receipt, status }] } };
        };
        const user = userEvent.setup();
        await showAttendance();
        const dialog = await openMark(user);
        await user.click(dayBtn(dialog, 1, 'Fri Sep 4', 'absent'));
        await within(dialog).findByText('Saved');
        await user.click(within(dialog).getByRole('button', { name: 'Close marking' }));
        expect(screen.getByText('Current accepted').parentElement).toHaveTextContent('Attendance: absent');
        expect(getsOfResults()).toBe(0);
        await user.click(screen.getByRole('button', { name: 'Open skill progress for Harrold' }));
        expect(await screen.findAllByText('Revision 4 · ' + DATE)).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: 'Close skill progress' }));
        await user.click(screen.getByRole('button', { name: 'Keep current' }));
        expect(sent('POST', '/results/conflicts/pending/resolve')[0].body.expectedRevision).toBe(4);
    },
);
