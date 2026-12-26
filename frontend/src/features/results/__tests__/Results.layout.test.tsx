import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { session } from '../../../test/deviceExportFixtures';
import { ResultsView } from '../Results.component';

const workspace = vi.hoisted(() => ({
    putPendingEdit: vi.fn(async () => ({ id: 'edit' })),
    discardRecord: vi.fn(),
    pendingEditsSummary: { items: [] },
    onClear: () => () => {},
    isLocked: false,
}));
const roster = vi.hoisted(() => vi.fn());
vi.mock('../../../app/providers/PrivateWorkspaceContext', () => ({
    registerWorkspaceClass: vi.fn(),
    usePrivateWorkspace: () => workspace,
}));
vi.mock('../../../shared/rosters/privateRoster', () => ({ loadRostersFromWorkspace: roster }));

const date = '2026-09-04';
const students = ['Ada', 'Cam', 'Eli'].map((name, i) => ({
    name,
    class_id: 'class-' + i,
    enrolment_id: 'enrollment-' + i,
    code: String(100 + i),
    level: 'Splash1',
    time: '09:00',
    instructor: 'Avery',
    service_name: 'Splash 1',
}));
const courses = students.map(student => ({
    classId: student.class_id,
    sourceId: student.code,
    instructorId: 'teacher',
    lessonDates: [date],
    swimmers: [{ sourceId: 'source', enrollmentId: student.enrolment_id, matchKey: 'key' }],
}));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

async function show({ supervisor = false, phone = false, save = Promise.resolve() } = {}) {
    const media = Object.assign(new EventTarget(), { matches: phone });
    vi.stubGlobal('matchMedia', vi.fn(() => media));
    roster.mockResolvedValue({ students });
    const request = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = String(input);
        if (path.endsWith('/result-identities')) {
            return Response.json({ schemaVersion: 1, sessionId: session.id, datasetId: 'dataset', courses });
        }
        if (path.endsWith('/results/read')) {
            return Response.json({ schemaVersion: 1, records: [], conflicts: [], history: [] });
        }
        if (path.endsWith('/results') && init?.method === 'POST') {
            const { operationId } = JSON.parse(String(init.body)).operations[0];
            await save;
            return Response.json({ receipts: [{ operationId, status: 'accepted', revision: 1 }] });
        }
        throw new Error('Unexpected request ' + path);
    });
    vi.stubGlobal('fetch', request);
    render(
        <ResultsView
            session={session}
            supervisor={supervisor}
            ownClassIds={supervisor ? undefined : ['class-0', 'class-1']}
        />,
    );
    const user = userEvent.setup();
    if (supervisor) await user.click(await screen.findByRole('button', { name: 'Attendance and skills' }));
    await screen.findByRole('button', { name: 'Mark Ada' });
    expect(request).toHaveBeenCalledTimes(2);
    return {
        user,
        request,
        resize: (phone: boolean) =>
            act(() => {
                media.matches = phone;
                media.dispatchEvent(new Event('change'));
            }),
    };
}

it('shows and prints all assigned classes on an instructor phone, restoring the desktop search and date', async () => {
    const { user, request, resize } = await show();
    expect(window.matchMedia).toHaveBeenCalledWith('(max-width: 767.98px)');
    await user.type(screen.getByRole('searchbox'), 'Ada');
    await user.selectOptions(screen.getByLabelText('Lesson date for 100'), date);
    expect(screen.getByText('Showing 1 of 2 classes')).toBeVisible();
    expect(screen.getByLabelText('Attendance for Ada')).toBeVisible();

    resize(true);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Lesson date for/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Attendance for Ada')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open skill progress/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Instructor: Avery')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark Cam' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Print report card for Ada' })).toBeVisible();
    expect(screen.queryByText('Eli')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Print' }));
    const dialog = screen.getByRole('dialog', { name: 'Print: All classes (2)' });

    resize(false);
    expect(screen.getByRole('dialog')).toBe(dialog);
    await user.click(screen.getByRole('button', { name: 'Close print options' }));
    expect(screen.getByRole('searchbox')).toHaveValue('Ada');
    expect(screen.getByLabelText('Lesson date for 100')).toHaveValue(date);
    expect(screen.getByRole('button', { name: 'Open skill progress for Ada' })).toBeVisible();
    expect(screen.queryByText('Cam')).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(2);
    expect(roster).toHaveBeenCalledOnce();
});

it('keeps the supervisor filters and class instructor on a phone', async () => {
    const { user, request, resize } = await show({ phone: true, supervisor: true });
    await user.type(screen.getByRole('searchbox'), 'Cam');
    expect(screen.getByText('Showing 1 of 3 classes')).toBeVisible();
    expect(screen.getByText('Instructor: Avery')).toBeVisible();
    expect(screen.queryByLabelText(/Lesson date for/)).not.toBeInTheDocument();
    resize(false);
    expect(screen.getByRole('searchbox')).toHaveValue('Cam');
    expect(screen.getByLabelText('Lesson date for 101')).toBeVisible();
    expect(request).toHaveBeenCalledTimes(2);
});

it('keeps one protected attendance save and the open marking dialog across a resize', async () => {
    let finish!: () => void;
    const save = new Promise<void>(resolve => { finish = resolve; });
    const { user, request, resize } = await show({ phone: true, save });
    await user.click(screen.getByRole('button', { name: 'Mark Ada' }));
    const dialog = screen.getByRole('dialog', { name: 'Mark student: Ada' });
    await user.click(within(dialog).getByRole('button', { name: /Day 1, .*: present/ }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    resize(false);
    expect(screen.getByRole('dialog')).toBe(dialog);
    await act(async () => { finish(); });
    expect(await within(dialog).findByText('Saved')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Close marking' }));
    await user.selectOptions(screen.getByLabelText('Lesson date for 100'), date);
    expect(screen.getByLabelText('Attendance for Ada')).toHaveValue('present');
    expect(workspace.putPendingEdit).toHaveBeenCalledOnce();
    expect(workspace.discardRecord).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledTimes(3);
});
