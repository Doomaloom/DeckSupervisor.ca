// F5 resource 6: the guards on a Results read (account, role, session, dataset, assignment, class), through the real
// component and a mocked fetch. This file started as Results.guards.characterization.test.tsx (commit "characterize ..."):
// the tests named HOLDS pass unchanged; each GAP test was rewritten with the corrected expectation and keeps its scenario.
// The session guard of a full load is the view's key and is pinned by Results.sync.characterization.test.tsx, which is not changed.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResultsView } from '../Results.component';
import { classes, session, students } from '../../../test/deviceExportFixtures';
import { buildCourses, type ExportCourse } from '../../decksupervisor/DeviceExport/services/exportPackage';
import { courseSourceId, privateRoster } from './resultsFixtures';
import { installLocalStorage } from '../../../test/storage';
import { setStorageScope } from '../../../lib/storage/storageScope';
import { sweepOnIdentityChange } from '../../../state/identityCleanup';
import type { ResultConflict, ResultRegistry, Results } from '../../../lib/api/results/results';

const mocks = vi.hoisted(() => ({ roster: vi.fn() }));
vi.mock('../../../shared/rosters/privateRoster', () => ({ loadRostersFromWorkspace: mocks.roster }));

type Call = { method: string; url: string; body?: any };
type Gate = { match: (c: Call) => boolean; open: Promise<void>; once?: boolean; used?: boolean };
const DATE = '2026-09-04';
const DATE2 = '2026-09-11';
const V = '2026-04';
const sourceId = courseSourceId(session.id, '004201');

let course: ExportCourse;
let keys: { h: string; j: string };
let calls: Call[];
let gates: Gate[];
let registryFor: () => ResultRegistry;
let registryReply: (() => { status: number; body: unknown }) | null = null;
let resultsFor: (classId: string) => Results;
let submit: (c: Call) => { status: number; body: unknown };

const gate = () => {
    let open!: () => void;
    const promise = new Promise<void>(resolve => {
        open = resolve;
    });
    return { promise, open };
};
const empty = (): Results => ({ schemaVersion: 1, records: [], conflicts: [], history: [] });
const batches = () => calls.filter(c => c.url.endsWith('/results/read'));
const readsFor = (id: string) =>
    calls.filter(c => c.url.endsWith('classId=' + id) || c.body?.classIds?.includes(id));
const grantGets = () => calls.filter(c => c.url.endsWith('/result-grants'));
const registryGets = () => calls.filter(c => c.method === 'GET' && c.url.endsWith('/result-identities'));
const swimmers = () => [
    { sourceId: 'source-h', enrollmentId: 'enrollment-h', matchKey: keys.h },
    { sourceId: 'source-j', enrollmentId: 'enrollment-j', matchKey: keys.j },
];
const courseOf = (classId: string, withSwimmers = false) => ({
    sourceId: classId === 'class-one' ? sourceId : courseSourceId(session.id, classId),
    classId,
    instructorId: `instructor-${classId}`,
    lessonDates: [DATE, DATE2],
    swimmers: withSwimmers ? swimmers() : [],
});
const registryOf = (...ids: string[]): ResultRegistry => ({
    schemaVersion: 1,
    sessionId: session.id,
    datasetId: 'dataset-1',
    courses: ids.map(id => courseOf(id, id === 'class-one')),
});
const cardIds = () =>
    [...document.querySelectorAll('[data-class-id]')].map(n => n.getAttribute('data-class-id')).sort();
const conflictOf = (classId: string): ResultConflict => ({
    id: `conflict-${classId}`,
    resolved: false,
    current: null,
    operation: {
        operationId: 'op-c',
        sessionId: session.id,
        datasetId: 'dataset-1',
        classId,
        enrollmentId: 'enrollment-h',
        recordId: 'attendance:enrollment-h:2026-09-04',
        kind: 'attendance',
        action: 'upsert',
        baseRevision: 0,
        lessonDate: DATE,
        curriculumVersion: V,
        payload: { status: 'present' },
    },
});
const REVIEW_NOTICE = /Some submissions need supervisor review/;

beforeEach(async () => {
    vi.stubGlobal('crypto', webcrypto);
    installLocalStorage();
    localStorage.clear();
    setStorageScope('results-guards');
    course = buildCourses(session, classes, students).find(c => c.code === '004201')!;
    keys = { h: 'key-harrold', j: 'key-johnny' };
    calls = [];
    gates = [];
    registryFor = () => registryOf('class-one');
    registryReply = null;
    resultsFor = () => empty();
    submit = c => ({
        status: 200,
        body: {
            schemaVersion: 1,
            receipts: c.body.operations.map((o: any) => ({
                operationId: o.operationId,
                status: 'accepted',
                revision: 1,
            })),
        },
    });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const call: Call = {
                method: init?.method ?? 'GET',
                url: String(input),
                body: init?.body ? JSON.parse(String(init.body)) : undefined,
            };
            calls.push(call);
            let reply: { status: number; body: unknown } = { status: 500, body: 'unexpected' };
            if (call.url.endsWith('/result-identities') && call.method === 'GET')
                reply = registryReply ? registryReply() : { status: 200, body: registryFor() };
            else if (call.url.endsWith('/results/read')) {
                const parts = (call.body.classIds as string[]).map(resultsFor);
                reply = {
                    status: 200,
                    body: {
                        ...empty(),
                        records: parts.flatMap(p => p.records),
                        conflicts: parts.flatMap(p => p.conflicts),
                    },
                };
            } else if (call.method === 'GET') {
                const m = /\/results\?classId=([^&]+)$/.exec(call.url);
                if (m) reply = { status: 200, body: resultsFor(decodeURIComponent(m[1])) };
            } else if (call.method === 'POST' && call.url.endsWith('/results')) reply = submit(call);
            for (const g of gates.filter(x => x.match(call) && !(x.once && x.used))) {
                g.used = true;
                await g.open;
            }
            return new Response(JSON.stringify(reply.body), { status: reply.status });
        }),
    );
    mocks.roster.mockReset().mockImplementation(async () => privateRoster(course));
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const view = (props: Partial<React.ComponentProps<typeof ResultsView>> = {}) => (
    <ResultsView session={session} supervisor {...props} />
);
const openMark = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Mark Harrold' }));
    return screen.findByRole('dialog', { name: 'Mark student: Harrold' });
};
const dayBtn = (dialog: HTMLElement, n: number, date: string, s: 'present' | 'absent') =>
    within(dialog).getByRole('button', { name: `Day ${n}, ${date}: ${s}` });

describe('account', () => {
    it('HOLDS in production: the pages key the view by user, so another account remounts and the first load is dropped (pinned further in Results.sync.characterization)', async () => {
        const g = gate();
        resultsFor = () => empty();
        gates.push({ match: c => c.body?.classIds?.includes('class-one'), open: g.promise });
        const first = render(view({ key: 'user-a' } as never));
        await waitFor(() => expect(batches()).toHaveLength(1));
        registryFor = () => registryOf('class-two');
        first.rerender(view({ key: 'user-b' } as never));
        await userEvent.setup().click(await screen.findByRole('button', { name: 'Attendance and skills' }));
        await waitFor(() => expect(cardIds()).toEqual(['class-two']));
        await act(async () => {
            g.open();
        });
        await new Promise(r => setTimeout(r, 30));
        expect(cardIds()).toEqual(['class-two']);
    });

    it("an identity change that does NOT remount the view (the F3 sweep ran) drops the old identity's slower answer and leaves nothing loading", async () => {
        const g = gate();
        resultsFor = id => ({ ...empty(), conflicts: [conflictOf(id)] });
        gates.push({ match: c => c.body?.classIds?.includes('class-one'), open: g.promise });
        render(view());
        await waitFor(() => expect(batches()).toHaveLength(1));
        act(() => sweepOnIdentityChange());
        await act(async () => {
            g.open();
        });
        await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh submissions' })).toBeEnabled());
        expect(screen.queryByText('Current accepted')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('an identity-swept load that rejects does not leak an error into the active view and still clears busy', async () => {
        const g = gate();
        registryReply = () => ({ status: 500, body: 'swept failure' });
        gates.push({ match: c => c.url.endsWith('/result-identities'), open: g.promise });
        render(view());
        await waitFor(() => expect(registryGets()).toHaveLength(1));
        act(() => sweepOnIdentityChange());
        await act(async () => {
            g.open();
        });
        await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh submissions' })).toBeEnabled());
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('role', () => {
    it("switching supervisor to instructor on a mounted view reads again as the instructor and never applies the supervisor's answer", async () => {
        registryFor = () => registryOf('class-one', 'class-two');
        const g = gate();
        gates.push({ match: c => c.body?.classIds?.includes('class-two'), open: g.promise });
        const mounted = render(view());
        await waitFor(() => expect(batches()).toHaveLength(1));
        mounted.rerender(view({ supervisor: false, ownClassIds: ['class-one'] }));
        await waitFor(() => expect(cardIds()).toEqual(['class-one']));
        expect(registryGets().length).toBe(2);
        expect(grantGets()).toHaveLength(0);
        await act(async () => {
            g.open();
        });
        await new Promise(r => setTimeout(r, 30));
        expect(cardIds()).toEqual(['class-one']);
        expect(screen.queryByText('Tablet access grants')).toBeNull();
        await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh submissions' })).toBeEnabled());
    });

    it("when the older role's load rejects BEFORE the newer role's load settles, busy stays true and no stale error appears", async () => {
        const oldGate = gate(),
            newGate = gate();
        let failOld = true;
        registryReply = () =>
            failOld ? { status: 403, body: 'old role denied' } : { status: 200, body: registryOf('class-one') };
        gates.push({ match: c => c.url.endsWith('/result-identities'), open: oldGate.promise, once: true });
        const mounted = render(view());
        await waitFor(() => expect(registryGets()).toHaveLength(1));
        failOld = false;
        gates.push({ match: c => c.url.endsWith('/result-identities'), open: newGate.promise, once: true });
        mounted.rerender(view({ supervisor: false, ownClassIds: ['class-one'] }));
        await waitFor(() => expect(registryGets()).toHaveLength(2));
        await act(async () => {
            oldGate.open();
        });
        await new Promise(r => setTimeout(r, 20));
        expect(screen.getByRole('button', { name: 'Refresh submissions' })).toBeDisabled();
        expect(screen.queryByRole('alert')).toBeNull();
        await act(async () => {
            newGate.open();
        });
        await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh submissions' })).toBeEnabled());
        expect(cardIds()).toEqual(['class-one']);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('does not share data between a supervisor and an instructor', async () => {
        registryFor = () => registryOf('class-one', 'class-two');
        resultsFor = id => ({ ...empty(), conflicts: [conflictOf(id)] });
        const sup = render(view());
        await userEvent.setup().click(await screen.findByRole('button', { name: 'Attendance and skills' }));
        await waitFor(() => expect(cardIds()).toEqual(['class-one', 'class-two']));
        expect(grantGets()).toHaveLength(0);
        sup.unmount();
        calls.length = 0;
        render(view({ supervisor: false, ownClassIds: ['class-two'] }));
        await waitFor(() => expect(cardIds()).toEqual(['class-two']));
        expect(grantGets()).toHaveLength(0);
        expect(registryGets()).toHaveLength(1);
        expect(batches().map(c => c.body.classIds)).toEqual([['class-two']]);
    });
});

describe('dataset', () => {
    it('rejects a registry from another session before loading any private names', async () => {
        registryFor = () => ({ ...registryOf('class-one'), sessionId: 'different' });
        render(view());
        expect(await screen.findByRole('alert')).toHaveTextContent('The session changed');
        expect(mocks.roster).not.toHaveBeenCalled();
        expect(batches()).toHaveLength(0);
        expect(cardIds()).toEqual([]);
    });
});

describe("assignment (the instructor's classes change while the view is open)", () => {
    it('a class that is no longer assigned leaves the screen at once, with its data, and nothing is read', async () => {
        registryFor = () => registryOf('class-one', 'class-two');
        resultsFor = id => ({ ...empty(), conflicts: id === 'class-two' ? [conflictOf(id)] : [] });
        const mounted = render(view({ supervisor: false, ownClassIds: ['class-one', 'class-two'] }));
        await waitFor(() => expect(cardIds()).toEqual(['class-one', 'class-two']));
        await waitFor(() => expect(screen.getByText(REVIEW_NOTICE)).toBeVisible());
        const before = calls.length;
        mounted.rerender(view({ supervisor: false, ownClassIds: ['class-one'] }));
        await waitFor(() => expect(cardIds()).toEqual(['class-one']));
        expect(screen.queryByText(REVIEW_NOTICE)).toBeNull(); // what was read for the revoked class is gone too
        expect(calls.length).toBe(before);
        // the same ids in another order or a new array is not a change
        mounted.rerender(view({ supervisor: false, ownClassIds: ['class-one'] }));
        expect(calls.length).toBe(before);
    });

    it('the answer of a load that began before the revocation is not applied for the revoked class', async () => {
        registryFor = () => registryOf('class-one', 'class-two');
        resultsFor = id => ({ ...empty(), conflicts: id === 'class-two' ? [conflictOf(id)] : [] });
        const g = gate();
        gates.push({ match: c => c.body?.classIds?.includes('class-two'), open: g.promise });
        const mounted = render(view({ supervisor: false, ownClassIds: ['class-one', 'class-two'] }));
        await waitFor(() => expect(batches()).toHaveLength(1));
        mounted.rerender(view({ supervisor: false, ownClassIds: ['class-one'] }));
        await act(async () => {
            g.open();
        });
        await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh submissions' })).toBeEnabled());
        expect(screen.queryByText(REVIEW_NOTICE)).toBeNull();
        expect(cardIds()).toEqual(['class-one']);
    });

    it('revoking classes while a batch print dialog is open narrows the batch and closes it without leaving the page inert', async () => {
        const user = userEvent.setup();
        registryFor = () => registryOf('class-one', 'class-two');
        const mounted = render(view({ supervisor: false, ownClassIds: ['class-one', 'class-two'] }));
        await waitFor(() => expect(cardIds()).toEqual(['class-one', 'class-two']));
        await user.click(screen.getByRole('button', { name: 'Print' }));
        expect(await screen.findByRole('dialog')).toBeVisible();
        expect(document.querySelector('[inert]')).not.toBeNull();

        // Partial revocation keeps the dialog open for the remaining class.
        mounted.rerender(view({ supervisor: false, ownClassIds: ['class-one'] }));
        await waitFor(() => expect(cardIds()).toEqual(['class-one']));
        expect(screen.getByRole('dialog')).toBeVisible();

        // Revoking the last class closes the batch dialog and clears inert.
        mounted.rerender(view({ supervisor: false, ownClassIds: [] }));
        await waitFor(() => expect(cardIds()).toEqual([]));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.querySelector('[inert]')).toBeNull();
    });
});

describe('class (a single-class re-read after a tap that needs review)', () => {
    const tapIntoReread = async (props: Partial<React.ComponentProps<typeof ResultsView>>) => {
        const user = userEvent.setup();
        const mounted = render(view(props));
        const dialog = await openMark(user);
        submit = c => ({
            status: 200,
            body: {
                schemaVersion: 1,
                receipts: c.body.operations.map((o: any) => ({
                    operationId: o.operationId,
                    status: 'pending_review',
                    revision: 0,
                })),
            },
        });
        const g = gate();
        gates.push({
            match: c => c.method === 'GET' && /classId=class-one/.test(c.url),
            open: g.promise,
            once: true,
        });
        resultsFor = id => ({ ...empty(), conflicts: [conflictOf(id)] });
        await user.click(dayBtn(dialog, 1, 'Fri Sep 4', 'present'));
        await waitFor(() => expect(readsFor('class-one')).toHaveLength(2));
        return {
            mounted,
            release: () =>
                act(async () => {
                    g.open();
                }),
        };
    };

    it('HOLDS: the re-read of a class that is still assigned is merged into the page', async () => {
        const { release } = await tapIntoReread({ supervisor: false, ownClassIds: ['class-one'] });
        await release();
        await waitFor(() => expect(screen.getByText(REVIEW_NOTICE)).toBeVisible());
    });

    it('the re-read answer of a class that was revoked meanwhile is not merged', async () => {
        const { mounted, release } = await tapIntoReread({ supervisor: false, ownClassIds: ['class-one'] });
        mounted.rerender(view({ supervisor: false, ownClassIds: [] }));
        await release();
        await new Promise(r => setTimeout(r, 30));
        expect(screen.queryByText(REVIEW_NOTICE)).toBeNull();
        expect(cardIds()).toEqual([]);
    });
});

describe('request counts', () => {
    it.each([false, true])('reads the registry and all three classes once, StrictMode %s', async strict => {
        registryFor = () => registryOf('class-one', 'class-two', 'class-three');
        render(strict ? <StrictMode>{view()}</StrictMode> : view());
        await userEvent.setup().click(await screen.findByRole('button', { name: 'Attendance and skills' }));
        await screen.findByText('Harrold', { selector: 'strong' });
        expect(calls.map(c => c.method)).toEqual(['GET', 'POST']);
        expect(registryGets()).toHaveLength(1);
        expect(batches().map(c => c.body.classIds)).toEqual([['class-one', 'class-two', 'class-three']]);
    });

    it('only reads assigned classes for an instructor', async () => {
        registryFor = () => registryOf('class-one', 'class-two', 'class-three');
        render(view({ supervisor: false, ownClassIds: ['class-one', 'class-three'] }));
        await screen.findByText('Harrold', { selector: 'strong' });
        expect(batches().map(c => c.body.classIds)).toEqual([['class-one', 'class-three']]);
        expect(grantGets()).toHaveLength(0);
    });
});
