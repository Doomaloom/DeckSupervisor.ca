import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ResultsView } from '../Results.component';
import { session } from '../../../test/deviceExportFixtures';

const mocks = vi.hoisted(() => ({ load: vi.fn(), discard: vi.fn(), locked: false }));
const handle = { id: 'handle', purpose: 'pending_edits' as const, workId: 'class-one', revision: 1 };
const operation = { operationId: 'op', sessionId: session.id, datasetId: 'dataset', classId: 'class-one', enrollmentId: 'enrollment', recordId: 'record', kind: 'attendance' as const, action: 'upsert' as const, baseRevision: 0, lessonDate: '2026-09-04', curriculumVersion: '2026-04', payload: { status: 'present' as const } };
vi.mock('../../../app/providers/PrivateWorkspaceContext', () => ({
    registerWorkspaceClass: vi.fn(),
    usePrivateWorkspace: () => ({ isLocked: mocks.locked, loadRoster: mocks.load, discardRecord: mocks.discard, onClear: () => () => {}, pendingEditsSummary: { items: [{ workId: 'class-one', editId: 'edit', handle }] } }),
}));
vi.mock('../../../shared/rosters/privateRoster', () => ({ loadRostersFromWorkspace: vi.fn().mockResolvedValue(null) }));
let denied = false;
beforeEach(() => {
    denied = false;
    mocks.load.mockReset().mockResolvedValue({ kind: 'results', operations: [operation] });
    mocks.discard.mockReset();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (denied) return new Response('Forbidden', { status: 403 });
        if (url.endsWith('/result-identities')) return Response.json({ schemaVersion: 1, sessionId: session.id, datasetId: 'dataset', courses: [{ classId: 'class-one', sourceId: 'course', instructorId: 'teacher', lessonDates: ['2026-09-04'], swimmers: [{ sourceId: 'source', enrollmentId: 'enrollment', matchKey: 'key' }] }] });
        return Response.json({ schemaVersion: 1, records: [], conflicts: [], history: [] });
    }));
});
async function openReview() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Review pending edit' }));
    expect(await screen.findByText('Attendance: present')).toBeVisible();
    return user;
}
it('closes decrypted review after a 403 without deleting the encrypted edit', async () => {
    render(<ResultsView session={session} newMode supervisor />);
    const user = await openReview();
    denied = true;
    await user.click(screen.getByRole('button', { name: 'Save reviewed edits' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review pending results' })).not.toBeInTheDocument());
    expect(screen.queryByText('Attendance: present')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Discard pending edit' })).not.toBeInTheDocument();
    expect(mocks.discard).not.toHaveBeenCalled();
});
it('closes review immediately when the assigned class is removed', async () => {
    const page = render(<ResultsView session={session} newMode ownClassIds={['class-one']} />);
    await openReview();
    page.rerender(<ResultsView session={session} newMode ownClassIds={[]} />);
    expect(screen.queryByRole('dialog', { name: 'Review pending results' })).not.toBeInTheDocument();
    expect(mocks.discard).not.toHaveBeenCalled();
});
