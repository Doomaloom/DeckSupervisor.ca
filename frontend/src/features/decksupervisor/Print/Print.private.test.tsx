import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrintLogic } from './Print.logic';
import Print from './Print.component';
import { Paper, usePreview } from './Preview';
import type { PdfRequest, PdfResponse } from './services/printPdf.worker';
const [c1, c2, i1, i2] = vi.hoisted(() => [1, 2, 3, 4].map(n => '00000000-0000-4000-8000-00000000000' + n));
const m = vi.hoisted(() => ({ manager: false, open: vi.fn(() => ({close:vi.fn()})), dialog: vi.fn().mockReturnValue(true), edits: vi.fn().mockResolvedValue({classes:[],enrolments:[]}), saved: vi.fn().mockResolvedValue({session_id:'session',revision:2,data:{version:1, spaces:[], assignments:[
    {order:2,lane:2,classIds:[c1],instructorId:i1},
    {order:0,lane:0,classIds:[c2],instructorId:i2},
    {order:1,lane:1,classIds:[]},
]}}), pdf: vi.fn().mockResolvedValue(new Blob(['pdf'])), master: vi.fn().mockResolvedValue(new Blob(['pdf'])), attendance: vi.fn().mockResolvedValue({status:'printed'}), assigned: vi.fn().mockResolvedValue({classes:[{id:c1}]}), roster: vi.fn().mockResolvedValue({students:[{id:'s1',class_id:c1,enrolment_id:'e1',name:'Allowed',phone:'555-secret',code:'101',day:'Mo',time:'09:00 - 09:30',service_name:'Splash 1',level:'Splash 1',location:'Pool',schedule:'',instructor:'Pat',waitlist:false},{id:'s2',class_id:c2,enrolment_id:'e2',name:'Not assigned',phone:'other-secret',code:'102',day:'Mo',time:'09:30 - 10:00',service_name:'Splash 2',level:'Splash 2',location:'Pool',schedule:'',instructor:'Other',waitlist:false}]}), detail: {session:{id:'session'},instructors:[{id:i1,display_name:'Pat',active:true},{id:i2,display_name:'Other',active:true}],classes:[{id:c1,code:'101',level:'Splash 1',start_time:'09:00',end_time:'09:30',session_instructor_id:i1,active:true},{id:c2,code:'102',level:'Splash 2',start_time:'09:30',end_time:'10:00',session_instructor_id:i2,active:true}]} }));
vi.mock('../../../app/providers/AuthContext',()=>({useAuth:()=>({loading:false,isGuest:false,profile:{},capabilities:{emailConfirmed:true,roles:m.manager ? [] : [{role:'instructor',programId:null}],designations:m.manager ? [{programId:'swimming'}] : []}})}));
const day = vi.hoisted(() => ({ selectedDay: 'Mo' }));
vi.mock('../../../app/providers/DayContext', () => ({ useDay: () => day }));
const session = vi.hoisted(() => ({id:'session',session_day:'Mo',instructors:[],start_date:'2026-09-01'}));
vi.mock('../../../app/hooks/useCurrentSession',()=>({useCurrentSession:()=>({detail:m.detail,session,access:{mode:m.manager ? 'responsible' : 'linked'}})}));
vi.mock('../../../app/hooks/useCurrentTerm',()=>({useCurrentTerm:()=>({currentTerm:null})}));
vi.mock('../../../app/hooks/useCurrentTeam',()=>({useCurrentTeam:()=>({currentTeamId:''})}));
const workspace = {isLocked:false,accountId:'account',state:'ready',listRosterHandles:()=>{},loadRoster:()=>{}};
vi.mock('../../../app/providers/PrivateWorkspaceContext',()=>({usePrivateWorkspace:()=>workspace}));
vi.mock('../Rosters/rosterSync',async original=>({...await original<typeof import('../Rosters/rosterSync')>(),loadRostersFromWorkspace:m.roster}));
vi.mock('../../../lib/serverApi',async (original)=>({...await original<typeof import('../../../lib/serverApi')>(),rosterEditsApi:{list:m.edits},fetchInstructorClasses:m.assigned,schematicsApi:{get:m.saved}}));
vi.mock('./hooks/useSessionInstructors',()=>({useSessionInstructors:()=>[]}));
vi.mock('../Schematic/hooks/useSchematicSchedule',()=>({useSchematicSchedule:()=>({columns:[],instructors:[]})}));
vi.mock('./services/printApi',()=>({fetchSchematicPdf:m.pdf,fetchMasterlistPdf:m.master,fetchMasterlistPreviewPdf:m.master,fetchBlankPdf:vi.fn().mockResolvedValue(new Blob(['blank']))}));
vi.mock('../../../lib/cache/printPdfCache',()=>({ensureCachedSchematicPdf:(_s:unknown,_d:unknown,_k:unknown,fn:()=>Promise<Blob>)=>fn()}));
vi.mock('../../../lib/browser/browserPrint',()=>({openPrintWindow:m.open,openPdfPrintDialog:m.dialog}));
vi.mock('../../../shared/pdf',()=>({mergePdfs:vi.fn().mockResolvedValue(new Blob(['merged']))}));
vi.mock('../../../workflows/swimming/print/attendance/openAttendancePrintWindow',()=>({openAttendancePrintWindow:m.open}));
vi.mock('../../../workflows/swimming/print/attendance/printAttendanceHtml',()=>({printAttendanceHtml:m.attendance}));
const pages = vi.hoisted(() => {
    const reader = {
        openPdf: vi.fn().mockResolvedValue({ numPages: 1 }),
        raster: vi.fn().mockResolvedValue({ src: 'data:image/png;base64,AA==' }),
    };
    return { ...reader, createPdfReader: vi.fn(async (_signal: AbortSignal) => reader) };
});
vi.mock('./packPages', () => pages);
it('prints only assigned class sheets without contacts', async()=>{
 const {result}=renderHook(()=>usePrintLogic());
 await waitFor(()=>expect(result.current.instructorNames).toEqual(['Pat']));
 await act(async()=>{await result.current.handlePrintAllInstructorSheets();});
 const payload=m.attendance.mock.calls[0][0];
 expect(JSON.stringify(payload)).toContain('Allowed');
 expect(JSON.stringify(payload)).not.toMatch(/Not assigned|secret/);
 expect(m.assigned).toHaveBeenCalledWith('session');
});

it.each(['account', 'session', 'day', 'lock', 'access'])('hides the previous private roster on a change of %s', async change => {
    m.manager = true;
    const { result, rerender, unmount } = renderHook(() => usePrintLogic());
    try {
        await waitFor(() => expect(result.current.instructorNames).toEqual(['Other', 'Pat']));
        const previousPreview = result.current.loadPreview;
        if (change === 'account') workspace.accountId = 'another-account';
        if (change === 'session') session.id = 'another-session';
        if (change === 'day') day.selectedDay = 'Tu';
        if (change === 'lock') workspace.isLocked = true;
        if (change === 'access') m.manager = false;

        // A fresh read can finish later. The prior students must disappear immediately.
        rerender();
        expect(result.current.instructorNames).toEqual([]);
        await expect(previousPreview()).rejects.toThrow(/access unavailable/i);
    } finally {
        unmount();
        workspace.accountId = 'account';
        session.id = 'session';
        day.selectedDay = 'Mo';
        workspace.isLocked = false;
        m.manager = false;
    }
});

it('uses the saved schematic for Day 1 and covers', async()=>{
 m.manager = true; m.attendance.mockClear(); m.pdf.mockClear();
 const {result}=renderHook(()=>usePrintLogic());
 await waitFor(()=>expect(result.current.instructorNames).toEqual(['Other','Pat']));
 act(()=>{result.current.setActiveModal('day1'); result.current.handleToggleDay1Option('schematicCoverPage');});
 await waitFor(()=>expect(m.saved).toHaveBeenCalled());
 await act(async()=>{});
 await act(async()=>{result.current.handlePrint();});
 await waitFor(()=>expect(m.attendance).toHaveBeenCalled());
 const request = m.pdf.mock.calls[0][0];
 expect(request.columns.map((column: {code:string}[])=>column.map(c=>c.code))).toEqual([['102'],[],['101']]);
 const options=m.attendance.mock.calls[0][2];
 expect(options.schematicCover.request.columns.map((column: {code:string}[])=>column.map(c=>c.code))).toEqual([['102'],[],['101']]);
 m.manager = false;
});

it('chooses edited templates from a raw upload while excluding contacts and unassigned classes', async () => {
    m.attendance.mockClear();
    const { students } = await m.roster();
    m.roster.mockResolvedValueOnce({
        printRevisions: { [c1]: 'v1', [c2]: 'v2' },
        students: [...students, { ...students[0], id: 's3', enrolment_id: 'e3', name: 'Override' }],
    });
    m.edits.mockResolvedValueOnce({
        classes: [{ class_id: c1, level: 'Splash 3' }],
        enrolments: [{ class_id: c1, enrolment_id: 'e3', level: 'Splash 4' }],
    });
    const { result } = renderHook(() => usePrintLogic());
    await waitFor(() => expect(result.current.instructorNames).toEqual(['Pat']));
    await act(async () => { await result.current.handlePrintAllInstructorSheets(); });
    const items = m.attendance.mock.calls[0][0].rosters;
    expect(items).toMatchObject([
        { template: 'Splash3', roster: { students: [{ name: 'Allowed' }] } },
        { template: 'Splash4', roster: { students: [{ name: 'Override' }] } },
    ]);
    expect(JSON.stringify(items)).not.toMatch(/secret|Not assigned/);
    expect(result.current.updateSheets?.get(c1)).toEqual({ revision: 'v1', items });
    expect(result.current.updateSheets?.has(c2)).toBe(false);
});

it.each(['close', 'lock', 'access', 'late'])('invalidates blocked masterlists on %s', async mode => {
    m.manager = true;
    m.dialog.mockClear().mockReturnValue(false);
    try {
        const { result, rerender } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.instructorNames).toEqual(['Other', 'Pat']));
        act(() => result.current.setActiveModal('masterlist'));
        if (mode === 'late') {
            let finish!: (pdf: Blob) => void;
            m.master.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
            const pending = result.current.handlePrintMasterlist();
            act(() => result.current.setActiveModal('instructors'));
            await act(async () => { finish(new Blob(['contacts'])); await pending; });
            expect(m.dialog).not.toHaveBeenCalled();
        } else {
            await act(async () => { await result.current.handlePrintMasterlist(); });
            const job = result.current.blockedPrintJob!;
            expect(job.pdfBlob).toBeInstanceOf(Blob);
            if (mode === 'lock') workspace.isLocked = true;
            if (mode === 'access') m.manager = false;
            if (mode === 'close') {
                act(() => result.current.setActiveModal(null));
                act(() => result.current.setActiveModal('instructors'));
            }
            rerender();
            const calls = m.master.mock.calls.length;
            act(() => job.retry());
            expect(m.master).toHaveBeenCalledTimes(calls);
        }
        expect(result.current.blockedPrintJob).toBeNull();
    } finally {
        workspace.isLocked = false;
        m.manager = false;
        m.dialog.mockReturnValue(true);
    }
});

it('withholds the raw roster when the level edit read fails', async () => {
    m.edits.mockRejectedValueOnce(new Error('Unavailable'));
    m.attendance.mockClear();
    const { result } = renderHook(() => usePrintLogic());
    await act(async () => {});
    expect(result.current.instructorNames).toEqual([]);
    expect(result.current.updateSheets?.size).toBe(0);
    await act(async () => { await result.current.handlePrintAllInstructorSheets(); });
    expect(m.attendance).not.toHaveBeenCalled();
});

it.each([404, 503])('only falls back to scheduled instructors on a missing schematic (%i)', async status => {
    m.manager = true;
    m.dialog.mockClear();
    m.saved.mockClear();
    m.saved.mockRejectedValueOnce({status});
    m.pdf.mockClear();
    try {
        const { result } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.instructorNames).toHaveLength(2));
        act(() => result.current.setActiveModal('schematic'));
        await act(async () => { result.current.handlePrint(); });
        if (status === 404) {
            expect(m.pdf.mock.calls[0][0].instructors).toEqual(['Pat', 'Other']);
        } else {
            expect(m.pdf).not.toHaveBeenCalled();
            await expect(result.current.loadPreview()).rejects.toThrow(/Could not load/);
            act(() => result.current.setActiveModal('masterlist'));
            await act(async () => { await result.current.handlePrintMasterlist(); });
            expect(m.dialog).toHaveBeenCalled();
            act(() => result.current.setActiveModal('instructors'));
            m.attendance.mockClear();
            await act(async () => { await result.current.handlePrintAllInstructorSheets(); });
            expect(m.attendance).toHaveBeenCalledOnce();
            act(() => result.current.handleToggleInstructorCover());
            await expect(result.current.loadPreview()).rejects.toThrow(/Could not load/);
            expect(m.saved).toHaveBeenCalledOnce();
        }
    } finally { m.manager = false; }
});

it('opens the print library without other reads, then refreshes the queue after review', async () => {
    m.manager = true;
    m.edits.mockClear();
    m.saved.mockClear();
    m.roster.mockResolvedValueOnce(null);
    const bare = m.detail;
    m.detail = Object.assign({}, bare, {
        edits: { classes: [], enrolments: [] },
        print: { progress: { dayOneStatus: 'pending' }, record: null, pending_updates: 1 },
    });
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ updates: [
        { class_id: c1, code: '101', changed_at: '2026-10-05', revision: 'changed' },
    ] })).mockResolvedValueOnce(Response.json({ updates: [] }));
    vi.stubGlobal('fetch', fetch);
    try {
        const onProgressReady = vi.fn();
        render(<Print onProgressReady={onProgressReady} />);
        await screen.findByText('1 class has a new roster.');
        expect(onProgressReady).toHaveBeenCalledExactlyOnceWith('session', 'pending');
        expect(fetch).not.toHaveBeenCalled();
        expect(m.saved).not.toHaveBeenCalled();
        expect(m.edits).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
        await screen.findByText('1 class to print');
        fireEvent.keyDown(window, { key: 'Escape' });
        await screen.findByText('All caught up. No reprints waiting.');
        expect(fetch.mock.calls.map(([path]) => path)).toEqual(Array(2).fill('/api/sessions/session/print-updates'));
    } finally {
        vi.unstubAllGlobals();
        m.detail = bare;
        m.manager = false;
    }
});

it('only uses the assigned subset when the session includes instructor flags', async () => {
    const bare = m.detail;
    m.assigned.mockClear();
    m.detail = { ...bare, classes: bare.classes.map(row => ({ ...row, assigned: row.id === c1 })) };
    try {
        const { result } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.instructorNames).toEqual(['Pat']));
        expect(m.assigned).not.toHaveBeenCalled();
    } finally { m.detail = bare; }
});

it('keeps the queue count and layout through document dialogs and rechecks the queue on return', async () => {
    m.manager = true;
    m.saved.mockClear();
    // A missing local roster still allows inspection of the queue.
    m.roster.mockResolvedValueOnce(null);
    const update = { class_id: c1, code: '101', changed_at: '2026-10-05', revision: 'changed' };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ updates: [update] }))
        .mockResolvedValueOnce(Response.json({ updates: [update] }))
        .mockResolvedValueOnce(Response.json({ updates: [] }));
    vi.stubGlobal('fetch', fetch);
    try {
        render(<Print />);
        await screen.findByText('1 class has a new roster.');
        for (const name of ['Open Day 1 pack', 'Masterlist', 'Instructor sheets', 'Schematic']) {
            fireEvent.click(screen.getByRole('button', { name }));
            fireEvent.keyDown(window, { key: 'Escape' });
            expect(screen.getByText('1 class has a new roster.')).toBeVisible();
        }
        expect(fetch).toHaveBeenCalledOnce();
        fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
        await screen.findByText('1 class to print');
        expect(fetch).toHaveBeenCalledTimes(2);
        fireEvent.keyDown(window, { key: 'Escape' });
        await screen.findByText('All caught up. No reprints waiting.');
        expect(fetch.mock.calls.map(([path]) => path)).toEqual(Array(3).fill('/api/sessions/session/print-updates'));
        expect(m.saved).toHaveBeenCalledExactlyOnceWith('session');
    } finally {
        vi.unstubAllGlobals();
        m.manager = false;
    }
});

it('shows only the schematic and instructor sheets in a waitlist-only Day 1 preview', async () => {
    m.manager = true;
    m.master.mockClear();
    const { students } = await m.roster();
    m.roster.mockResolvedValueOnce({ students: students.map((student: object) => ({ ...student, waitlist: true })) });
    try {
        render(<Print />);
        await screen.findByText(/pages for the whole team/);
        expect(screen.queryByRole('button', { name: 'Preview Masterlist in Day 1 pack' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Masterlist' }).querySelector('iframe')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Preview Instructor sheets in Day 1 pack' }));
        expect(screen.getByRole('button', { name: 'Instructor sheets' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTitle('Instructor sheet preview')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Masterlist' })).toBeNull();
        expect(screen.queryByLabelText('Custom Masterlist Format')).toBeNull();
        expect(screen.getByRole('option', { name: 'Two separate jobs' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
        expect(screen.getByRole('button', { name: 'Schematic' })).toHaveAttribute('aria-pressed', 'true');
        expect(m.master).not.toHaveBeenCalled();
    } finally {
        m.manager = false;
    }
});

it('shares pending and complete Day 1 previews, then drops them on edits and workspace lock', async () => {
    m.manager = true;
    let finish!: (pdf: Blob) => void;
    m.pdf.mockClear().mockImplementationOnce(() => new Promise<Blob>(resolve => { finish = resolve; }));
    m.master.mockClear();
    pages.createPdfReader.mockClear();
    pages.openPdf.mockClear();
    pages.raster.mockClear();
    try {
        const { result, rerender } = renderHook(() => {
            const model = usePrintLogic();
            return { model, preview: usePreview(model) };
        });
        await waitFor(() => expect(m.master).toHaveBeenCalledOnce());
        await waitFor(() => expect(pages.createPdfReader).toHaveBeenCalledOnce());
        await waitFor(() => expect(result.current.preview.pendingSheets?.count).toBeGreaterThan(0));
        expect(result.current.preview.total).toBe(0);
        expect(result.current.preview.pages).toEqual([]);
        expect(pages.openPdf).not.toHaveBeenCalled();
        const initialJob = result.current.model.jobScope;
        act(() => result.current.model.setActiveModal('day1'));
        expect(result.current.model.jobScope).not.toBe(initialJob);
        await act(async () => finish(new Blob(['schematic'])));
        await waitFor(() => expect(result.current.preview.pages, result.current.preview.error).toHaveLength(3));
        expect(result.current.preview.pendingSheets).toBeUndefined();
        const [first] = result.current.preview.pages;
        expect(pages.createPdfReader).toHaveBeenCalledOnce();
        expect(pages.openPdf).toHaveBeenCalledTimes(2);
        const signal = pages.createPdfReader.mock.calls[0][0];
        act(() => result.current.model.setActiveModal(null));
        expect(result.current.preview.pages[0]).toBe(first);
        const cards = render(<><Paper thumbnail section={first} /><Paper thumbnail section={first} /></>);
        await waitFor(() => expect(cards.container.querySelectorAll('img')).toHaveLength(2));
        expect(pages.raster).toHaveBeenCalledOnce();
        cards.unmount();
        act(() => result.current.model.setActiveModal('day1'));
        expect(result.current.preview.pages[0]).toBe(first);
        expect(m.pdf).toHaveBeenCalledOnce();
        expect(m.master).toHaveBeenCalledOnce();
        expect(signal.aborted).toBe(false);
        act(() => result.current.model.handleChangeSchematicScale(95));
        expect(result.current.preview.total).toBe(0);
        expect(signal.aborted).toBe(true);
        await waitFor(() => expect(result.current.preview.pages, result.current.preview.error).toHaveLength(3));
        expect(m.pdf).toHaveBeenCalledTimes(2);
        expect(m.master).toHaveBeenCalledOnce();
        workspace.isLocked = true;
        rerender();
        expect(result.current.preview.total).toBe(0);
        expect(pages.createPdfReader.mock.calls.every(([signal]) => signal.aborted)).toBe(true);
    } finally {
        workspace.isLocked = false;
        m.manager = false;
    }
});

it('shares the masterlist across Day 1, preview and print only for the same format and unlocked roster', async () => {
    m.manager = true;
    m.master.mockClear();
    m.dialog.mockClear();
    const original = new Blob(['original']);
    const edited = new Blob(['edited']);
    m.master.mockResolvedValueOnce(original).mockResolvedValueOnce(edited);
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:masterlist');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    try {
        const { result, rerender, unmount } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.instructorNames).toEqual(['Other', 'Pat']));
        const pack = await result.current.loadPreview();
        expect(pack[1]).toBe(original);
        act(() => result.current.setActiveModal('masterlist'));
        await waitFor(() => expect(create).toHaveBeenCalledWith(original));
        await act(async () => { await result.current.handlePrintMasterlist(); });
        expect(m.dialog.mock.calls[0][0]).toBe(original);
        expect(m.master).toHaveBeenCalledOnce();
        act(() => result.current.handleToggleMasterlistOption('borders'));
        await waitFor(() => expect(create).toHaveBeenCalledWith(edited));
        await act(async () => { await result.current.handlePrintMasterlist(); });
        expect(m.dialog.mock.calls[1][0]).toBe(edited);
        expect(m.master).toHaveBeenCalledTimes(2);
        expect(m.master.mock.calls[0][0].options.borders).not.toBe(m.master.mock.calls[1][0].options.borders);

        workspace.isLocked = true;
        rerender();
        expect(result.current.masterlistPreviewUrl).toBeNull();
        const roster = await m.roster();
        m.roster.mockResolvedValueOnce({
            ...roster, students: roster.students.map((student: { name: string }) => ({ ...student, name: 'After unlock' })),
        });
        workspace.isLocked = false;
        rerender();
        await waitFor(() => expect(m.master).toHaveBeenCalledTimes(3));
        expect(m.master.mock.calls[2][0].rosters[0].students[0].name).toBe('After unlock');
        act(() => result.current.handleToggleMasterlistOption('borders'));
        unmount();
    } finally {
        workspace.isLocked = false;
        m.manager = false;
        create.mockRestore();
        revoke.mockRestore();
    }
});

it('rebuilds a failed masterlist on a new request', async () => {
    m.manager = true;
    m.master.mockClear().mockRejectedValueOnce(new Error('Render failed'));
    try {
        const { result } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.instructorNames).toEqual(['Other', 'Pat']));
        await expect(result.current.loadPreview()).rejects.toThrow('Render failed');
        await expect(result.current.loadPreview()).resolves.toHaveLength(3);
        expect(m.master).toHaveBeenCalledTimes(2);
    } finally { m.manager = false; }
});

it('blocks incomplete session previews and jobs before opening windows, but keeps loaded classes available', async () => {
    m.manager = true;
    const { students } = await m.roster();
    m.roster.mockResolvedValueOnce({ students: [students[0]], printRevisions: { [c1]: 'current', [c2]: 'old' } });
    m.open.mockClear();
    m.master.mockClear();
    m.pdf.mockClear();
    m.attendance.mockClear();
    try {
        const { result } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.rosterIssue).toMatch(/102.*complete CSV.*Rosters/));
        expect(result.current.updateSheets?.has(c1)).toBe(true);
        expect(result.current.updateSheets?.has(c2)).toBe(false);
        await expect(result.current.loadPreview()).rejects.toThrow(/102/);
        for (const combined of [true, false]) await result.current.handlePrintDay1(combined);
        await result.current.handlePrintMasterlist();
        await result.current.handlePrintAllInstructorSheets();
        act(() => result.current.setActiveModal('schematic'));
        act(() => result.current.handlePrint());
        expect(m.open).not.toHaveBeenCalled();
        expect(m.pdf).not.toHaveBeenCalled();
        expect(m.master).not.toHaveBeenCalled();
        act(() => result.current.setActiveModal('instructors'));
        await act(async () => { await result.current.handlePrintInstructorSheet('Pat'); });
        expect(m.attendance).toHaveBeenCalledTimes(1);
    } finally { m.manager = false; }
});

it('accepts an explicitly empty second class and ignores inactive classes', async () => {
    m.manager = true;
    const { students } = await m.roster();
    const session = m.detail;
    m.detail = { ...session, classes: [...session.classes, { ...session.classes[0], id:'inactive', active:false }] };
    m.roster.mockResolvedValueOnce({ students: [students[0]], loadedClassIds: [c1, c2] });
    m.attendance.mockClear();
    try {
        const { result } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.rosterIssue).toBeNull());
        await act(async () => { await result.current.handlePrintDay1(false); });
        expect(m.attendance).toHaveBeenCalledTimes(1);
    } finally { m.manager = false; m.detail = session; }
});

describe('private PDF rendering', () => {
    class Renderer {
        requests: PdfRequest[] = [];
        terminate = vi.fn();
        onmessage?: (event: { data: PdfResponse }) => void;
        onerror?: (event: { currentTarget: Renderer; preventDefault: () => void }) => void;

        constructor() { workers.push(this); }
        postMessage(request: PdfRequest) { this.requests.push(request); }
        fail() { this.onerror?.({ currentTarget: this, preventDefault: () => {} }); }
    }
    const workers: Renderer[] = [];

    beforeEach(() => {
        m.manager = true;
        m.pdf.mockClear();
        m.master.mockClear();
        workers.length = 0;
        vi.stubGlobal('Worker', Renderer);
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        workspace.isLocked = false;
        m.manager = false;
    });

    it('uses one renderer and preserves pack order when the two documents finish out of order', async () => {
        const { result, unmount } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.rosterIssue).toBeNull());
        const pack = result.current.loadPreview();
        expect(workers).toHaveLength(1);
        const [worker] = workers;
        await waitFor(() => expect(worker.requests).toHaveLength(2));
        const pdfs = { schematic: new Blob(['layout']), masterlist: new Blob(['roster']) };
        for (const { id, kind } of [...worker.requests].reverse()) {
            worker.onmessage?.({ data: { id, blob: pdfs[kind] } });
        }
        const [schematic, masterlist] = await pack;
        expect(schematic).toBe(pdfs.schematic);
        expect(masterlist).toBe(pdfs.masterlist);
        expect(m.master).not.toHaveBeenCalled();
        expect(m.pdf).not.toHaveBeenCalled();
        unmount();
        expect(worker.terminate).toHaveBeenCalledOnce();
    });

    it('terminates in-flight work on lock and ignores late messages and errors after unlock', async () => {
        const { result, rerender } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.rosterIssue).toBeNull());
        const cancelled = expect(result.current.loadPreview()).rejects.toMatchObject({ name: 'AbortError' });
        const [first] = workers;
        await waitFor(() => expect(first.requests).toHaveLength(2));
        workspace.isLocked = true;
        rerender();
        await cancelled;
        expect(first.terminate).toHaveBeenCalledOnce();
        expect(workers).toHaveLength(1);
        workspace.isLocked = false;
        rerender();
        await waitFor(() => expect(result.current.rosterIssue).toBeNull());
        expect(workers).toHaveLength(2);
        first.fail();
        first.onmessage?.({ data: { id: first.requests[0].id, blob: new Blob(['stale']) } });
        expect(m.master).not.toHaveBeenCalled();
        expect(m.pdf).not.toHaveBeenCalled();
    });

    it('falls back to the same document generators if the worker cannot load', async () => {
        const { result } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.rosterIssue).toBeNull());
        const pack = result.current.loadPreview();
        const [worker] = workers;
        await waitFor(() => expect(worker.requests).toHaveLength(2));
        worker.fail();
        await expect(pack).resolves.toHaveLength(3);
        expect(m.master).toHaveBeenCalledOnce();
        expect(m.pdf).toHaveBeenCalledOnce();
        expect(worker.terminate).toHaveBeenCalledOnce();
    });

    it('never starts a renderer for class sheets alone', async () => {
        m.manager = false;
        const { result } = renderHook(() => usePrintLogic());
        await waitFor(() => expect(result.current.instructorNames).toEqual(['Pat']));
        expect(workers).toHaveLength(0);
    });
});
