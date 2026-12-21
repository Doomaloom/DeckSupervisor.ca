import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setCurrentSessionId } from '../../../lib/storage/sessionStorage';
import { gate, installFakeBackend, jsonResponse, textResponse } from '../../../test/fakeBackend';
import { SessionReportCardCounts } from './SessionReportCardCounts';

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
const page = { ...detail, report_cards: { snapshot: saved, record } };
const roster = { sessionId: 's', updatedAt: 8, students: [{ class_id: 'a', waitlist: false }] };
let backend: ReturnType<typeof installFakeBackend>;
const requests = () => backend.calls.map(c => c.method + ' ' + c.path);
const show = () => render(<SessionReportCardCounts />, { wrapper: StrictMode });

beforeEach(() => {
    window.sessionStorage.clear();
    setCurrentSessionId('s');
    mocks.auth.capabilities.roles = [];
    mocks.workspace.isLocked = false;
    mocks.workspace.loadRoster.mockReset().mockResolvedValue(roster);
    backend = installFakeBackend();
    backend.route(opening, () => jsonResponse(page));
    backend.route(schematic, () => jsonResponse(record));
    backend.route(write, () => jsonResponse({ revision: 8 }));
});
afterEach(() => vi.unstubAllGlobals());

it('opens in one request and checks both sources before a single revisioned save', async () => {
    const user = userEvent.setup();
    const view = show();
    expect(await screen.findByText('Proposed total: 1')).toBeVisible();
    expect(screen.getByText('Session total: 2')).toBeVisible();
    view.rerender(<SessionReportCardCounts />);
    expect(requests()).toEqual([opening]);
    await user.click(screen.getByText('Save calculated counts'));
    expect(await screen.findByText('Session total: 1')).toBeVisible();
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
    expect(await screen.findByText('Term total: 2')).toBeVisible();
    expect(requests()).toEqual([opening, totals]);
    await user.click(await screen.findByText('Save calculated counts'));
    expect(await screen.findByText('Term total: 0')).toBeVisible();
    expect(requests()).toEqual([opening, totals, schematic, write, totals]);
});

it('keeps the separate readers for a bare detail', async () => {
    backend.route(opening, () => jsonResponse(detail));
    backend.route(counts, () => jsonResponse(saved));
    show();
    expect(await screen.findByText('Session total: 2')).toBeVisible();
    expect(screen.getByText('Proposed total: 1')).toBeVisible();
    expect(requests()).toEqual([opening, counts, schematic]);
});

it('keeps the error and manual retry when a separate count read fails', async () => {
    backend.route(opening, () => jsonResponse(detail), () => jsonResponse(page));
    backend.route(counts, () => textResponse('Counts temporarily unavailable.', 503));
    const user = userEvent.setup();
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Counts temporarily unavailable.');
    expect(screen.queryByText('Save calculated counts')).toBeNull();
    await user.click(screen.getByText('Try again'));
    expect(await screen.findByText('Session total: 2')).toBeVisible();
    expect(requests()).toEqual([opening, counts, schematic, opening]);
});

it('does not replay the opening counts when the workspace unlocks after a save', async () => {
    const user = userEvent.setup();
    const view = show();
    await user.click(await screen.findByText('Save calculated counts'));
    expect(await screen.findByText('Session total: 1')).toBeVisible();
    backend.route(counts, () => jsonResponse({ revision: 9, counts: [{ sessionInstructorId: 'i', count: 4 }] }));
    mocks.workspace.isLocked = true;
    view.rerender(<SessionReportCardCounts />);
    expect(await screen.findByRole('alert')).toHaveTextContent('until the roster is ready');
    mocks.workspace.isLocked = false;
    view.rerender(<SessionReportCardCounts />);
    expect(await screen.findByText('Proposed total: 1')).toBeVisible();
    expect(screen.getByText('Session total: 4')).toBeVisible();
    expect(backend.callsTo(write)).toHaveLength(1);
});

it('accepts a missing layout as final until an explicit retry', async () => {
    backend.route(opening, () => jsonResponse({ ...detail, report_cards: { snapshot: saved, record: null } }), () => jsonResponse(page));
    const user = userEvent.setup();
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('Save a Schematic');
    expect(screen.queryByText('Save calculated counts')).toBeNull();
    expect(requests()).toEqual([opening]);
    await user.click(screen.getByText('Try again'));
    expect(await screen.findByText('Proposed total: 1')).toBeVisible();
    expect(requests()).toEqual([opening, opening]);
});

it.each(['roster', 'schematic', 'conflict'])('requires a fresh review after a changed %s without retrying writes', async source => {
    const user = userEvent.setup();
    backend.route(opening, () => jsonResponse(page), () => jsonResponse({
        ...detail, report_cards: { record, snapshot: { revision: 8, counts: [{ sessionInstructorId: 'i', count: 4 }] } },
    }));
    show();
    const save = await screen.findByText('Save calculated counts');
    if (source === 'roster') mocks.workspace.loadRoster.mockResolvedValueOnce({ ...roster, updatedAt: 9 });
    if (source === 'schematic') backend.route(schematic, () => jsonResponse({ ...record, revision: 4 }));
    if (source === 'conflict') backend.route(write, () => textResponse('Review newer counts.', 409));
    await user.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent(source === 'conflict' ? 'Review newer counts' : 'Roster or Schematic changed');
    expect(screen.queryByText('Save calculated counts')).toBeNull();
    await user.click(screen.getByText('Try again'));
    expect(await screen.findByText('Session total: 4')).toBeVisible();
    expect(requests()).toEqual([opening, schematic, ...(source === 'conflict' ? [write] : []), opening]);
});

it('discards a pending save check when the session changes', async () => {
    const pending = gate<Response>();
    backend.route(schematic, () => pending.promise);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByText('Save calculated counts'));
    await waitFor(() => expect(requests()).toEqual([opening, schematic]));
    await act(async () => setCurrentSessionId(''));
    await act(async () => pending.release(jsonResponse(record)));
    expect(screen.queryByText('Session total: 2')).toBeNull();
    expect(requests()).toEqual([opening, schematic]);
});
