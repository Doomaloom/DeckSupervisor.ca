import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setCurrentSessionId } from '../../../lib/storage/sessionStorage';
import { gate, installFakeBackend, jsonResponse, textResponse } from '../../../test/fakeBackend';
import ReportCardsPage from './ReportCards.component';

const mocks = vi.hoisted(() => ({
    auth: {
        isGuest: false, loading: false, user: { id: 'a' },
        capabilities: { accountId: 'a', roles: [] as { role: string }[] },
    },
    workspace: {
        isLocked: false, listRosterHandles: async (sessionId: string) => [{ workId: sessionId }],
        loadRoster: vi.fn(),
    },
}));
vi.mock('../../../app/providers/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('../../../app/providers/PrivateWorkspaceContext', () => ({ usePrivateWorkspace: () => mocks.workspace }));

const opening = 'GET /api/sessions/current/s?include=report-cards';
const counts = 'GET /api/sessions/s/report-card-counts';
const schematic = 'GET /api/schematics/s';
const edits = 'GET /api/roster-edits?sessionId=s';
const write = 'PUT /api/sessions/s/report-card-counts';
const totals = 'GET /api/report-cards/totals?programId=p&centreId=c&season=Winter&year=2040';
const detail = {
    session: { id: 's', program_id: 'p', centre_id: 'c', season: 'Winter', year: 2040, weekday: 1 },
    access: { mode: 'responsible' }, instructors: [{ id: 'i', display_name: 'Jo', active: true }],
    classes: [{ id: 'a', active: true }], pools: [],
};
const saved = { revision: 7, counts: [{ sessionInstructorId: 'i', count: 2 }] };
const record = {
    session_id: 's', revision: 3,
    data: { version: 1, assignments: [{ instructorId: 'i', classIds: ['a'], lane: 1, order: 1 }], spaces: [] },
};
const page = { ...detail, edits: { classes: [], enrolments: [] }, report_cards: { snapshot: saved, record } };
const roster = { sessionId: 's', updatedAt: 8, students: [{ class_id: 'a', waitlist: false }] };
let backend: ReturnType<typeof installFakeBackend>;
const requests = () => backend.calls.map(c => c.method + ' ' + c.path);
const show = () => render(<ReportCardsPage />, { wrapper: StrictMode });

beforeEach(() => {
    window.sessionStorage.clear();
    setCurrentSessionId('s');
    mocks.auth.user.id = 'a';
    mocks.auth.capabilities = { accountId: 'a', roles: [] };
    mocks.workspace.isLocked = false;
    mocks.workspace.loadRoster.mockReset().mockResolvedValue(roster);
    backend = installFakeBackend();
    backend.route(opening, () => jsonResponse(page));
    backend.route(schematic, () => jsonResponse(record));
    backend.route(edits, () => jsonResponse(page.edits));
    backend.route(write, () => jsonResponse({ revision: 8 }));
});
afterEach(() => vi.unstubAllGlobals());

it('opens in one request and checks both sources before a single revisioned save', async () => {
    const user = userEvent.setup();
    const view = show();
    expect(await screen.findByRole('heading', { name: 'Payroll total 1' })).toBeVisible();
    await userEvent.click(await screen.findByText('Review and save'));
    expect(screen.getByRole('row', { name: 'Jo 2 1' })).toBeVisible();
    await userEvent.click(screen.getByText('Cancel'));
    view.rerender(<ReportCardsPage />);
    expect(requests()).toEqual([opening]);
    await user.click(await screen.findByText('Review and save'));
    await user.click(screen.getByText('Save calculated counts'));
    expect(await screen.findByText('Counts saved')).toBeVisible();
    expect(mocks.workspace.loadRoster).toHaveBeenCalledTimes(2);
    expect(requests()).toEqual([opening, schematic, write]);
    expect(backend.callsTo(write)[0].body).toEqual({ expectedRevision: 7, counts: [{ sessionInstructorId: 'i', count: 1 }] });
});

it('keeps programmer totals separate and reloads them after saving', async () => {
    mocks.auth.capabilities.roles = [{ role: 'programmer' }];
    backend.route(totals, () => jsonResponse({ totals: [{ sessionId: 's', sessionInstructorId: 'i', instructor: 'Jo', number_of_report_cards: 2 }] }),
        () => jsonResponse({ totals: [] }));
    const user = userEvent.setup();
    show();
    expect(await screen.findByText('Centre and term totals · 2 saved')).toBeVisible();
    expect(requests()).toEqual([opening, totals]);
    await user.click(await screen.findByText('Review and save'));
    await user.click(await screen.findByText('Save calculated counts'));
    expect(await screen.findByText('Centre and term totals · 0 saved')).toBeVisible();
    expect(requests()).toEqual([opening, totals, schematic, write, totals]);
});

it('keeps the separate readers for a bare detail', async () => {
    backend.route(opening, () => jsonResponse(detail));
    backend.route(counts, () => jsonResponse(saved));
    show();
    await userEvent.click(await screen.findByText('Review and save'));
    expect(screen.getByRole('row', { name: 'Jo 2 1' })).toBeVisible();
    await userEvent.click(screen.getByText('Cancel'));
    expect(screen.getByRole('heading', { name: 'Payroll total 1' })).toBeVisible();
    expect(requests()).toEqual([opening, counts, schematic, edits]);
});

it('withholds imported levels when an older opening needs a separate edits read and it fails', async () => {
    backend.route(opening, () => jsonResponse({ ...detail, report_cards: page.report_cards }));
    backend.route(edits, () => textResponse('Level edits unavailable.', 503));
    mocks.workspace.loadRoster.mockResolvedValue({ ...roster, students: [{ class_id: 'a', level: 'Private Lesson' }] });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Level edits unavailable.');
    expect(screen.getByRole('heading', { name: 'Saved payroll total 2' })).toBeVisible();
    expect(screen.queryByText('Private Lesson')).toBeNull();
    expect(screen.queryByText('Review and save')).toBeNull();
    expect(requests()).toEqual([opening, edits]);
});

it('keeps the error and manual retry when a separate count read fails', async () => {
    backend.route(opening, () => jsonResponse(detail), () => jsonResponse(page));
    backend.route(counts, () => textResponse('Counts temporarily unavailable.', 503));
    const user = userEvent.setup();
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Counts temporarily unavailable.');
    expect(screen.queryByText('Review and save')).toBeNull();
    await user.click(screen.getByText('Try again'));
    await userEvent.click(await screen.findByText('Review and save'));
    expect(screen.getByRole('row', { name: 'Jo 2 1' })).toBeVisible();
    await userEvent.click(screen.getByText('Cancel'));
    expect(requests()).toEqual([opening, counts, schematic, opening]);
});

it('refreshes counts and level edits when the workspace unlocks after a save', async () => {
    const user = userEvent.setup();
    const view = show();
    await user.click(await screen.findByText('Review and save'));
    await user.click(await screen.findByText('Save calculated counts'));
    expect(await screen.findByText('Counts saved')).toBeVisible();
    backend.route(counts, () => jsonResponse({ revision: 9, counts: [{ sessionInstructorId: 'i', count: 4 }] }));
    mocks.workspace.isLocked = true;
    view.rerender(<ReportCardsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('until the roster is ready');
    expect(screen.getByRole('heading', { name: 'Saved payroll total 4' })).toBeVisible();
    expect(screen.queryByText('Review and save')).toBeNull();
    expect(screen.queryByText('Unknown')).toBeNull();
    expect(backend.callsTo(edits)).toHaveLength(0);
    backend.route(edits, () => jsonResponse({ classes: [{ class_id: 'a', level: 'Splash3' }], enrolments: [] }));
    mocks.workspace.isLocked = false;
    view.rerender(<ReportCardsPage />);
    expect(await screen.findByRole('heading', { name: 'Payroll total 1' })).toBeVisible();
    expect(screen.getByText('Splash 3')).toBeVisible();
    expect(backend.callsTo(edits)).toHaveLength(1);
    await userEvent.click(await screen.findByText('Review and save'));
    expect(screen.getByRole('row', { name: 'Jo 4 1' })).toBeVisible();
    await userEvent.click(screen.getByText('Cancel'));
    expect(backend.callsTo(write)).toHaveLength(1);
});

it('accepts a missing layout as final until an explicit retry', async () => {
    backend.route(opening, () => jsonResponse({ ...detail, report_cards: { snapshot: saved, record: null } }), () => jsonResponse(page));
    const user = userEvent.setup();
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Save a Schematic');
    expect(screen.queryByText('Review and save')).toBeNull();
    expect(requests()).toEqual([opening]);
    await user.click(screen.getByText('Try again'));
    expect(await screen.findByRole('heading', { name: 'Payroll total 1' })).toBeVisible();
    expect(requests()).toEqual([opening, opening]);
});

it.each(['roster', 'schematic', 'conflict'])('requires a fresh review after a changed %s without retrying writes', async source => {
    const user = userEvent.setup();
    backend.route(opening, () => jsonResponse(page), () => jsonResponse({
        ...page, report_cards: { record, snapshot: { revision: 8, counts: [{ sessionInstructorId: 'i', count: 4 }] } },
    }));
    show();
    await user.click(await screen.findByText('Review and save'));
    const save = await screen.findByText('Save calculated counts');
    if (source === 'roster') mocks.workspace.loadRoster.mockResolvedValueOnce({ ...roster, updatedAt: 9 });
    if (source === 'schematic') backend.route(schematic, () => jsonResponse({ ...record, revision: 4 }));
    if (source === 'conflict') backend.route(write, () => textResponse('Review newer counts.', 409));
    await user.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent(source === 'conflict' ? 'Review newer counts' : 'Roster or Schematic changed');
    expect(screen.queryByText('Review and save')).toBeNull();
    if (source === 'conflict') expect(screen.queryByRole('heading', { name: /Saved payroll total/ })).toBeNull();
    await user.click(screen.getByText('Try again'));
    await userEvent.click(await screen.findByText('Review and save'));
    expect(screen.getByRole('row', { name: 'Jo 4 1' })).toBeVisible();
    await userEvent.click(screen.getByText('Cancel'));
    expect(requests()).toEqual([opening, schematic, ...(source === 'conflict' ? [write] : []), opening]);
});

it('hides both the empty snapshot and programmer totals after another client saves first', async () => {
    mocks.auth.capabilities.roles = [{ role: 'programmer' }];
    backend.route(opening, () => jsonResponse({ ...page, report_cards: { record, snapshot: { revision: 0, counts: [] } } }));
    backend.route(totals, () => jsonResponse({ totals: [] }));
    backend.route(write, () => textResponse('Review newer counts.', 409));
    const user = userEvent.setup();
    show();
    expect(await screen.findByText('Centre and term totals · 0 saved')).toBeVisible();
    await user.click(await screen.findByText('Review and save'));
    await user.click(screen.getByText('Save calculated counts'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Review newer counts');
    expect(screen.queryByText('No saved counts.')).toBeNull();
    expect(screen.queryByText(/Centre and term totals/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(requests()).toEqual([opening, totals, schematic, write]);
});

it('discards a pending save check when the session changes', async () => {
    const pending = gate<Response>();
    backend.route(schematic, () => pending.promise);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByText('Review and save'));
    await user.click(await screen.findByText('Save calculated counts'));
    await waitFor(() => expect(requests()).toEqual([opening, schematic]));
    await act(async () => setCurrentSessionId(''));
    await act(async () => pending.release(jsonResponse(record)));
    expect(screen.queryByRole('article', { name: 'Jo' })).toBeNull();
    expect(requests()).toEqual([opening, schematic]);
});

it('applies class and individual edits to the saved layout and sends only instructor IDs and counts', async () => {
    const user = userEvent.setup();
    mocks.workspace.loadRoster.mockResolvedValue({
        ...roster,
        students: [
            { class_id: 'a', enrolment_id: 'e', service_name: 'Private Lesson', name: 'First name', waitlist: false },
            { class_id: 'a', service_name: 'Private Lesson', name: 'Second name', waitlist: false },
            { class_id: 'b', service_name: 'Private Lesson', name: 'Third name', waitlist: false },
            { class_id: 'b', name: 'Waitlisted', waitlist: true },
        ],
    });
    const layout = { ...record, data: { ...record.data, assignments: [
        ...record.data.assignments, { instructorId: 'j', classIds: ['b'], lane: 2, order: 2 },
    ] } };
    backend.route(opening, () => jsonResponse({
        ...detail,
        instructors: [...detail.instructors, { id: 'j', display_name: 'Chris', active: true }],
        classes: [...detail.classes, { id: 'b', active: true }],
        edits: {
            classes: [{ class_id: 'a', level: 'Splash3' }],
            enrolments: [{ class_id: 'a', enrolment_id: 'e', level: 'LittleSplash1' }],
        },
        report_cards: { snapshot: { revision: 0, counts: [] }, record: layout },
    }));
    backend.route(schematic, () => jsonResponse(layout));
    show();
    expect(await screen.findByRole('heading', { name: 'Payroll total 3' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Payroll total for Jo: 2' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Payroll total for Chris: 1' })).toBeVisible();
    const jo = within(screen.getByRole('article', { name: 'Jo' }));
    expect(jo.getByText('Little Splash 1')).toBeVisible();
    expect(jo.getByText('Splash 3')).toBeVisible();
    expect(jo.getAllByRole('definition').map(count => count.textContent)).toEqual(['1', '1']);
    expect(within(screen.getByRole('article', { name: 'Chris' })).getByText('Private Lesson')).toBeVisible();
    expect(requests()).toEqual([opening]);
    await user.click(await screen.findByText('Review and save'));
    await user.click(screen.getByText('Save calculated counts'));
    expect(await screen.findByText('Counts saved')).toBeVisible();
    expect(requests()).toEqual([opening, schematic, write]);
    expect(screen.getByText('Little Splash 1')).toBeVisible();
    expect(screen.getByText('Splash 3')).toBeVisible();
    expect(screen.getByText('Private Lesson')).toBeVisible();
    expect(screen.queryByText('First name')).toBeNull();
    expect(backend.callsTo(write)[0].body).toEqual({
        expectedRevision: 0, counts: [{ sessionInstructorId: 'i', count: 2 }, { sessionInstructorId: 'j', count: 1 }],
    });
});

it('blocks unassigned bookings without sending a write', async () => {
    mocks.workspace.loadRoster.mockResolvedValue({ ...roster, students: [{ class_id: 'unassigned', waitlist: false }] });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Assign each booked class');
    expect(screen.queryByText('Review and save')).toBeNull();
    expect(requests()).toEqual([opening]);
});

it('cannot verify coverage for an active class without an ID', async () => {
    backend.route(opening, () => jsonResponse({ ...page, classes: [...detail.classes, { active: true }] }));
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('The roster does not account for every active class');
    expect(screen.queryByText('Review and save')).toBeNull();
    expect(requests()).toEqual([opening]);
});

it('keeps previously requested term totals out of another account', async () => {
    const pending = gate<Response>();
    mocks.auth.capabilities.roles = [{ role: 'programmer' }];
    backend.route(totals, () => pending.promise);
    backend.route(opening, () => jsonResponse(page), () => jsonResponse({
        ...page, instructors: [{ id: 'i', display_name: 'New coach', active: true }],
    }));
    const view = show();
    await waitFor(() => expect(requests()).toEqual([opening, totals]));
    mocks.auth.user.id = 'b';
    mocks.auth.capabilities = { accountId: 'b', roles: [] };
    view.rerender(<ReportCardsPage />);
    expect(await screen.findByRole('group', { name: 'Payroll total for New coach: 1' })).toBeVisible();
    await act(async () => pending.release(jsonResponse({ totals: [
        { sessionId: 's', sessionInstructorId: 'i', instructor: 'Earlier coach', number_of_report_cards: 4 },
    ] })));
    expect(screen.queryByText(/Earlier coach|^Jo$|Centre and term totals/)).toBeNull();
    expect(requests()).toEqual([opening, totals, opening]);
});

it.each(['empty', 'unavailable'])('handles %s term totals separately from the preview', async state => {
    mocks.auth.capabilities.roles = [{ role: 'programmer' }];
    backend.route(totals, () => state === 'empty' ? jsonResponse({ totals: null }) : textResponse('Offline', 503));
    show();
    expect(await screen.findByText(state === 'empty' ? 'Centre and term totals · 0 saved' : 'Could not load term report card totals.')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Payroll total 1' })).toBeVisible();
    expect(requests()).toEqual([opening, totals]);
});
