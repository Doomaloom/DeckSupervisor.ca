import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ResultsView } from '../Results.component';
import * as marking from '../assessment/cardMarking';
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
    render(<ResultsView session={session} supervisor />);
    const user = await openReview();
    denied = true;
    await user.click(screen.getByRole('button', { name: 'Save reviewed edits' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review pending results' })).not.toBeInTheDocument());
    expect(screen.queryByText('Attendance: present')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Discard pending edit' })).not.toBeInTheDocument();
    expect(mocks.discard).not.toHaveBeenCalled();
});
it('closes review immediately when the assigned class is removed', async () => {
    const page = render(<ResultsView session={session} ownClassIds={['class-one']} />);
    await openReview();
    page.rerender(<ResultsView session={session} ownClassIds={[]} />);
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
    vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>String(input).endsWith('/results')&&init?.method==='POST'
        ? Response.json({receipts:statuses.map((status,i)=>({operationId:i&&kind!=='duplicate'?'second':'op',status,revision:1}))})
        : original(input,init));
    render(<ResultsView session={session} supervisor />);
    const user=await openReview();
    await user.click(screen.getByRole('button',{name:'Save reviewed edits'}));
    if(!delivered)expect(await screen.findByRole('alert')).toHaveTextContent('Some edits were not accepted');
    expect(mocks.discard).toHaveBeenCalledTimes(delivered?1:0);
    expect(!!screen.queryByRole('dialog',{name:'Review pending results'})).toBe(!delivered);
    expect(!!screen.queryByText(/Submitted reviewed edits/)).toBe(kind==='mixed');
});

const student={class_id:'class-one',enrolment_id:'enrollment',name:'Ada',level:'Splash1',code:'123',time:'09:00',service_name:'Splash 1'};
it('loads twelve classes and the roster concurrently, requesting revision history only on Progress',async()=>{
    const user=userEvent.setup(),original=fetch;
    const registry=await (await original('/result-identities')).json();
    const otherCourses=Array.from({length:11},(_,i)=>({...registry.courses[0],classId:'other-'+i,sourceId:'source-'+i,swimmers:[]}));
    registry.courses.push(...otherCourses);
    mocks.roster.mockResolvedValue({students:[student]});
    mocks.put.mockResolvedValue(handle);
    const record={...operation,recordId:'attendance:enrollment:2026-09-04',revision:2,updatedAt:'2026-09-04T12:00:00Z',deleted:false,success:false};
    let removed=false;
    const page={schemaVersion:1,records:[record],conflicts:[],history:[]};
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve});
    const request=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
        const url=String(input);
        if(url.endsWith('/result-identities'))return Response.json(registry);
        if(url.endsWith('/results/read')){
            await gate;
            return Response.json(page);
        }
        if(url.endsWith('/results?classId=class-one')){
            const deleted={...record,revision:3,deleted:true,action:'delete',payload:{}};
            const revisions=removed?[record,deleted]:[record];
            return Response.json({...page,records:[removed?deleted:record],history:revisions.map(r=>({recordId:r.recordId,revision:r.revision,record:r}))});
        }
        if(url.endsWith('/results')&&init?.method==='POST'){
            const op=JSON.parse(String(init.body)).operations[0];
            expect(op).toMatchObject({action:'delete',baseRevision:2});
            removed=true;
            return Response.json({receipts:[{operationId:op.operationId,status:'accepted',revision:3}]});
        }
        return original(input,init);
    });
    vi.stubGlobal('fetch',request);
    render(<StrictMode><ResultsView session={session} supervisor /></StrictMode>);
    await waitFor(()=>expect(request).toHaveBeenCalledTimes(2));
    expect(mocks.roster).toHaveBeenCalledOnce();
    expect(request.mock.calls[1][1]?.method).toBe('POST');
    expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({
        datasetId:'dataset',classIds:['class-one',...otherCourses.map(c=>c.classId)],
    });
    await act(async()=>{release();await gate});
    await user.click(await screen.findByRole('button', { name: 'Attendance and skills' }));
    expect(await screen.findByText(/Present 1 · Absent 0/)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button',{name:'Open skill progress for Ada'}));
    expect(await screen.findByText('Revision 2 · 2026-09-04')).toBeInTheDocument();
    expect(String(request.mock.calls[2][0])).toMatch(/\/results\?classId=class-one$/);
    await user.click(screen.getByRole('button',{name:'Close skill progress'}));
    await user.click(screen.getByRole('button',{name:'Open skill progress for Ada'}));
    expect(request).toHaveBeenCalledTimes(3);
    await user.click(screen.getByRole('button',{name:'Delete record with audit history'}));
    expect(await screen.findByText('Revision 3 · 2026-09-04')).toBeInTheDocument();
    expect(screen.getByText('Revision 2 · 2026-09-04')).toBeInTheDocument();
    expect(request.mock.calls.slice(3).map(([input])=>String(input).split('/').pop())).toEqual(['results','results?classId=class-one']);
    expect(mocks.roster).toHaveBeenCalledOnce();
});

it('drops a denied results batch and never publishes names from a late roster',async()=>{
    const original=fetch;
    let release!:(value:unknown)=>void;
    mocks.roster.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}));
    vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>String(input).endsWith('/results/read')
        ?new Response('Forbidden',{status:403}):original(input,init));
    render(<ResultsView session={session} ownClassIds={['class-one']} />);
    await screen.findByRole('alert');
    await act(async()=>release({students:[student]}));
    expect(screen.queryByText('Ada')).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Review pending edit'})).not.toBeInTheDocument();
});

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
    render(<ResultsView session={session} ownClassIds={['class-one']} />);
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

it('builds the curriculum criteria only when the Skills tab opens',async()=>{
    const user=userEvent.setup();
    mocks.roster.mockResolvedValue({students:[student]});
    const criteria=vi.spyOn(marking,'levelCriteria');
    try {
        render(<ResultsView session={session} ownClassIds={['class-one']} />);
        await user.selectOptions(await screen.findByLabelText('Lesson date for 123'),'2026-09-04');
        expect(screen.getByText(/Report cards: 0 of 1 swimmers have marks/)).toBeVisible();
        await user.click(screen.getByRole('button',{name:'Mark Ada'}));
        expect(screen.getByRole('tab',{name:'Attendance'})).toHaveAttribute('aria-selected','true');
        expect(criteria).not.toHaveBeenCalled();
        await user.click(screen.getByRole('tab',{name:'Skills'}));
        expect(criteria).toHaveBeenCalledWith('Splash1');
        expect(screen.getByRole('button',{name:'Mark all skills complete'})).toBeVisible();
    } finally {
        criteria.mockRestore();
    }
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
    render(<ResultsView session={session} ownClassIds={['class-one']} />);
    await user.selectOptions(await screen.findByLabelText('Lesson date for 123'),'2026-09-04');
    request.mockClear();
    await user.selectOptions(screen.getByLabelText('Attendance for Ada'),'present');
    await screen.findByText(outcome==='conflict'?/was not saved/:/needs supervisor review/);
    expect(screen.getByLabelText('Attendance for Ada')).toHaveValue('unmarked');
    expect(request.mock.calls.map(([input])=>String(input).split('/').pop())).toEqual(['results','results?classId=class-one']);
    expect(mocks.roster).toHaveBeenCalledOnce();
});

it.each(['assigned', 'revoked', 'waitlisted'])('settles a protected attendance read after a later save when %s', async state => {
    const user = userEvent.setup();
    mocks.roster.mockResolvedValue({ students: [student] });
    mocks.put.mockImplementation(async ({ editId }) => ({ ...handle, id: editId }));
    const original = fetch;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const request = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/results') && init?.method === 'POST') {
            const { operationId, lessonDate } = JSON.parse(String(init.body)).operations[0];
            const status = lessonDate === '2026-09-04' ? 'pending_review' : 'accepted';
            return Response.json({ receipts: [{ operationId, status, revision: 1 }] });
        }
        if (url.endsWith('/results?classId=class-one')) {
            await gate;
            const conflict = { id: 'review', operation, current: null, resolved: false };
            return Response.json({ schemaVersion: 1, records: [], conflicts: [conflict], history: [] });
        }
        return original(input, init);
    });
    vi.stubGlobal('fetch', request);
    const page = render(<ResultsView session={session} ownClassIds={['class-one']} />);
    await user.click(await screen.findByRole('button', { name: 'Mark Ada' }));
    const present = (n: number) => screen.getByRole('button', { name: new RegExp('Day ' + n + ', .*: present') });
    request.mockClear();
    await user.click(present(1));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await user.click(present(2));
    expect(await screen.findByText('Saved')).toBeVisible();
    if (state === 'revoked') page.rerender(<ResultsView session={session} ownClassIds={[]} />);
    if (state === 'waitlisted') {
        await user.click(screen.getByRole('button', { name: 'Close marking' }));
        mocks.roster.mockResolvedValue({ students: [{ ...student, waitlist: true }] });
        await user.click(screen.getByRole('button', { name: 'Refresh submissions' }));
        await waitFor(() => expect(screen.queryByText(/Ada/)).not.toBeInTheDocument());
    }
    await act(async () => { release(); });

    expect(request.mock.calls.map(([url]) => String(url).split('/').pop())).toEqual([
        'results', 'results?classId=class-one', 'results',
        ...(state === 'waitlisted' ? ['result-identities', 'read'] : []),
    ]);
    expect(mocks.discard).toHaveBeenCalledTimes(2);
    if (state !== 'assigned') {
        expect(screen.queryByText(/Some submissions need supervisor review/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Ada/)).not.toBeInTheDocument();
    } else {
        expect(screen.getByText(/Some submissions need supervisor review/)).toBeVisible();
        expect(present(2)).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText(/Present 1 · Absent 0 · Unmarked 1/)).toBeVisible();
    }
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
    vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>String(input).endsWith('/results')&&init?.method==='POST'?post(init):
        String(input).includes('/results')?Response.json({schemaVersion:1,records,history:[],conflicts:[]}):original(input,init));
    const view=<ResultsView session={session} ownClassIds={['class-one']} />;
    const page=render(view);
    await user.click(await screen.findByRole('button',{name:'Mark Ada'}));
    const day=(n:number)=>screen.getByRole('button',{name:new RegExp('Day '+n+', .*: present')});
    await user.click(day(1));await user.click(day(2));
    expect(post).toHaveBeenCalledTimes(1);
    if(revoked)page.rerender(<ResultsView session={session} ownClassIds={[]} />);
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
    const view=render(<ResultsView session={session} supervisor />);
    await waitFor(()=>expect(mocks.roster).toHaveBeenCalledOnce());
    view.rerender(<ResultsView session={session} ownClassIds={['class-one']} />);
    await screen.findByRole('button',{name:'Mark Ada'});
    await act(async()=>finish({students:[{...student,waitlist:true}]}));
    view.rerender(<ResultsView session={session} ownClassIds={['class-one']} />);
    expect(screen.getByRole('button',{name:'Mark Ada'})).toBeVisible();
    expect(registry.courses[0].swimmers).toHaveLength(1);
});

it('takes one supervisor snapshot after the StrictMode remount, then refreshes both feeds on demand', async () => {
    const user = userEvent.setup();
    const registry = await (await fetch('/result-identities')).json();
    const takeResults = vi.fn().mockReturnValueOnce({
        registry,
        current: { schemaVersion: 1, records: [{ ...operation, revision: 1, recordId: 'attendance:enrollment:2026-09-04' }], conflicts: [], history: [] },
    });
    vi.mocked(fetch).mockClear();
    mocks.roster.mockResolvedValue({ students: [student] });
    render(<StrictMode><ResultsView session={session} supervisor takeResults={takeResults} /></StrictMode>);
    await user.click(await screen.findByRole('button', { name: 'Attendance and skills' }));
    expect(await screen.findByText(/Present 1 · Absent 0/)).toBeVisible();
    expect(takeResults).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Refresh submissions' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url).split('/').pop())).toEqual(['result-identities','read']);
    await waitFor(() => expect(screen.queryByText(/Present 1 · Absent 0/)).toBeNull());
});
