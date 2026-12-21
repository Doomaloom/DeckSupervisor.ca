import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ResultsView } from '../Results.component';
import { session } from '../../../test/deviceExportFixtures';

const mocks = vi.hoisted(() => ({ roster: vi.fn(), put: vi.fn(), load: vi.fn(), discard: vi.fn(), locked: false }));
const handle = { id: 'handle', purpose: 'pending_edits' as const, workId: 'class-one', revision: 1 };
const operation = { operationId: 'op', sessionId: session.id, datasetId: 'dataset', classId: 'class-one', enrollmentId: 'enrollment', recordId: 'record', kind: 'attendance' as const, action: 'upsert' as const, baseRevision: 0, lessonDate: '2026-09-04', curriculumVersion: '2026-04', payload: { status: 'present' as const } };
vi.mock('../../../app/providers/PrivateWorkspaceContext', () => ({
    registerWorkspaceClass: vi.fn(),
    usePrivateWorkspace: () => ({ isLocked: mocks.locked, putPendingEdit: mocks.put, loadRoster: mocks.load, discardRecord: mocks.discard, onClear: () => () => {}, pendingEditsSummary: { items: [{ workId: 'class-one', editId: 'edit', handle }] } }),
}));
vi.mock('../../../shared/rosters/privateRoster', () => ({ loadRostersFromWorkspace: mocks.roster }));
let denied = false;
beforeEach(() => {
    denied = false; mocks.roster.mockReset().mockResolvedValue(null); mocks.put.mockReset();
    mocks.load.mockReset().mockResolvedValue({ kind: 'results', operations: [operation] });
    mocks.discard.mockReset();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (denied) return new Response('Forbidden', { status: 403 });
        if (url.endsWith('/result-identities')) return Response.json({ schemaVersion: 1, sessionId: session.id, datasetId: 'dataset', courses: [{ classId: 'class-one', sourceId: 'course', instructorId: 'teacher', lessonDates: ['2026-09-04','2026-09-11'], swimmers: [{ sourceId: 'source', enrollmentId: 'enrollment', matchKey: 'key' }] }] });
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

it.each([
    ['mixed', ['accepted','pending_review'], true],
    ['accepted', ['accepted','already_accepted'], true],
    ['missing', ['pending_review'], false],
    ['duplicate', ['accepted','pending_review'], false],
    ['refused', ['rejected','pending_review'], false],
] as const)('handles %s reviewed receipts', async (kind,statuses,delivered) => {
    mocks.load.mockResolvedValue({kind:'results',operations:[operation,{...operation,operationId:'second',payload:{status:'absent'}}]});
    const original=fetch;
    vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>init?.method==='POST'
        ? Response.json({receipts:statuses.map((status,i)=>({operationId:i&&kind!=='duplicate'?'second':'op',status,revision:1}))})
        : original(input,init));
    render(<ResultsView session={session} newMode supervisor />);
    const user=await openReview();
    await user.click(screen.getByRole('button',{name:'Save reviewed edits'}));
    if(!delivered)expect(await screen.findByRole('alert')).toHaveTextContent('Some edits were not accepted');
    expect(mocks.discard).toHaveBeenCalledTimes(delivered?1:0);
    expect(!!screen.queryByRole('dialog',{name:'Review pending results'})).toBe(!delivered);
    expect(!!screen.queryByText(/Submitted reviewed edits/)).toBe(kind==='mixed');
});

const student={class_id:'class-one',enrolment_id:'enrollment',name:'Ada',level:'Splash1',code:'123',time:'09:00',service_name:'Splash 1'};
it('applies accepted inline attendance receipts without re-reading the registry, records or roster',async()=>{
    const user=userEvent.setup();
    mocks.roster.mockResolvedValue({students:[student]});
    mocks.put.mockImplementation(async({editId})=>({...handle,id:editId}));
    const original=fetch;
    const writes:typeof operation[]=[];
    const request=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
        if(!String(input).endsWith('/results')||init?.method!=='POST')return original(input,init);
        const op=JSON.parse(String(init.body)).operations[0];
        writes.push(op);
        return Response.json({receipts:[{operationId:op.operationId,status:'accepted',revision:7+writes.length}]});
    });
    vi.stubGlobal('fetch',request);
    render(<ResultsView session={session} newMode ownClassIds={['class-one']} />);
    await user.selectOptions(await screen.findByLabelText('Lesson date for 123'),'2026-09-04');
    const select=screen.getByLabelText('Attendance for Ada');
    request.mockClear();
    await user.selectOptions(select,'present');
    await waitFor(()=>expect(select).toHaveValue('present'));
    await user.selectOptions(select,'absent');
    await waitFor(()=>expect(select).toHaveValue('absent'));
    expect(writes.map(op=>op.baseRevision)).toEqual([0,8]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(mocks.put).toHaveBeenCalledTimes(2);
    expect(mocks.discard).toHaveBeenCalledTimes(2);
    expect(mocks.roster).toHaveBeenCalledOnce();
});

it.each(['pending_review','conflict'])('reconciles only the affected class on inline attendance %s',async outcome=>{
    const user=userEvent.setup();
    mocks.roster.mockResolvedValue({students:[student]});
    mocks.put.mockResolvedValue(handle);
    const original=fetch;
    const request=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
        if(!String(input).endsWith('/results')||init?.method!=='POST')return original(input,init);
        if(outcome==='conflict')return new Response('Conflict',{status:409});
        const op=JSON.parse(String(init.body)).operations[0];
        return Response.json({receipts:[{operationId:op.operationId,status:'pending_review',revision:0}]});
    });
    vi.stubGlobal('fetch',request);
    render(<ResultsView session={session} newMode ownClassIds={['class-one']} />);
    await user.selectOptions(await screen.findByLabelText('Lesson date for 123'),'2026-09-04');
    request.mockClear();
    await user.selectOptions(screen.getByLabelText('Attendance for Ada'),'present');
    await screen.findByText(outcome==='conflict'?/was not saved/:/needs supervisor review/);
    expect(screen.getByLabelText('Attendance for Ada')).toHaveValue('unmarked');
    expect(request.mock.calls.map(([input])=>String(input).split('/').pop())).toEqual(['results','results?classId=class-one']);
    expect(mocks.roster).toHaveBeenCalledOnce();
});

it.each([false,true])('serializes protected taps across dates with revocation=%s',async revoked=>{
    const user=userEvent.setup();
    mocks.roster.mockResolvedValue({students:[student]});
    mocks.put.mockImplementation(async({editId})=>({...handle,id:editId}));
    const original=fetch,records:unknown[]=[];
    let finish!:()=>void;
    const gate=new Promise<void>(resolve=>{finish=resolve});
    const post=vi.fn(async(init:RequestInit)=>{
        await gate;
        const op=JSON.parse(String(init.body)).operations[0];
        records.push({...op,revision:1,updatedAt:'2026-09-11T12:00:00Z'});
        return Response.json({receipts:[{operationId:op.operationId,status:'accepted',revision:1}]});
    });
    vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>init?.method==='POST'?post(init):
        String(input).includes('/results?')?Response.json({schemaVersion:1,records,history:[],conflicts:[]}):original(input,init));
    const view=<ResultsView session={session} newMode ownClassIds={['class-one']} />;
    const page=render(view);
    await user.click(await screen.findByRole('button',{name:'Mark Ada'}));
    const day=(n:number)=>screen.getByRole('button',{name:new RegExp('Day '+n+', .*: present')});
    await user.click(day(1));await user.click(day(2));
    expect(post).toHaveBeenCalledTimes(1);
    if(revoked)page.rerender(<ResultsView session={session} newMode ownClassIds={[]} />);
    await act(async()=>{finish();await gate});
    await waitFor(()=>expect(mocks.discard).toHaveBeenCalledTimes(revoked?1:2));
    expect(post).toHaveBeenCalledTimes(revoked?1:2);
    expect(new Set(mocks.put.mock.calls.map(([item])=>item.editId)).size).toBe(revoked?1:2);
    if(revoked)return;
    page.unmount();render(view);
    await user.click(await screen.findByRole('button',{name:'Mark Ada'}));
    for(const n of [1,2])expect(day(n)).toHaveAttribute('aria-pressed','true');
});

it('ignores a superseded waitlist read against a shared registry',async()=>{
    let finish!:(value:unknown)=>void;
    mocks.roster.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve})).mockResolvedValue({students:[student]});
    const original=fetch;
    const registry=await (await original('/result-identities')).json();
    vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>String(input).endsWith('/result-identities')
        ? {ok:true,json:async()=>registry} : original(input,init));
    const view=render(<ResultsView session={session} newMode supervisor />);
    await waitFor(()=>expect(mocks.roster).toHaveBeenCalledOnce());
    view.rerender(<ResultsView session={session} newMode ownClassIds={['class-one']} />);
    await screen.findByRole('button',{name:'Mark Ada'});
    await act(async()=>finish({students:[{...student,waitlist:true}]}));
    view.rerender(<ResultsView session={session} newMode ownClassIds={['class-one']} />);
    expect(screen.getByRole('button',{name:'Mark Ada'})).toBeVisible();
    expect(registry.courses[0].swimmers).toHaveLength(1);
});
