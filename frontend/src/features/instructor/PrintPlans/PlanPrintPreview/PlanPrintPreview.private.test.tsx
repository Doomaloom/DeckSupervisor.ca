import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { usePlanPrintPreviewLogic } from './PlanPrintPreview.logic';
const m=vi.hoisted(()=>({ clear:()=>{}, assigned:vi.fn(), roster:vi.fn(), confirmed:vi.fn(), marking:vi.fn(), combined:vi.fn(), workspace:{isLocked:false,accountId:'account',workspace:{},onClear:(fn:()=>void)=>{m.clear=fn;return()=>{};}} }));
vi.mock('../../../../app/providers/AuthContext',()=>({useAuth:()=>({capabilities:{},loading:false})}));
vi.mock('../../../../app/providers/PrivateWorkspaceContext',()=>({usePrivateWorkspace:()=>m.workspace}));
vi.mock('../../../../shared/rosters/privateRoster',()=>({loadRostersFromWorkspace:m.roster}));
vi.mock('../../../../lib/serverApi',()=>({fetchLessonPlan:vi.fn().mockResolvedValue({plan:{rows:[]}}),fetchInstructorClasses:m.assigned,resultRosterApi:{get:m.confirmed}}));
vi.mock('../../../../workflows/swimming/print/attendance/buildSkillMarkingDocument',()=>({buildCombinedSkillMarkingDocument:m.marking}));
vi.mock('../../../../workflows/swimming/print/attendance/buildLessonPlanMarkingDocument',()=>({buildLessonPlanMarkingDocument:m.combined}));
const session={id:'s',session_day:'Mo',weeks:['2026-09-01']} as never;
const course={id:'c',code:'101',level:'Splash 1'} as never;
const courses=[course];
const doc=()=>new DOMParser().parseFromString('<html><body>Private Name</body></html>','text/html');
for (const mode of ['marking','combined'] as const) it(`${mode} uses only confirmed assigned private names and clears on lock`,async()=>{
 m.assigned.mockReset().mockResolvedValue({classes:[{id:'c'}]}); m.confirmed.mockReset().mockResolvedValue({enrolmentIds:['e']});
 m.roster.mockReset().mockResolvedValue({students:[{class_id:'c',enrolment_id:'e',name:'Private Name',phone:'secret',waitlist:false},{class_id:'other',enrolment_id:'e',name:'Other',phone:'secret',waitlist:false},{class_id:'c',enrolment_id:'not-active',name:'Inactive',waitlist:false}]});
 m.marking.mockReset().mockImplementation(doc); m.combined.mockReset().mockImplementation(doc);
 const {result}=renderHook(()=>usePlanPrintPreviewLogic({session,courses,week:'2026-09-01',combined:true,marking:mode==='marking',interleaved:mode==='combined'}));
 await waitFor(()=>expect(result.current.canPrint).toBe(true));
 const args=(mode==='marking'?m.marking:m.combined).mock.calls[0][1];
 expect(args[0].students).toEqual([{name:'Private Name'}]); expect(JSON.stringify(args)).not.toMatch(/Other|Inactive|secret/);
 act(()=>m.clear()); expect(result.current.canPrint).toBe(false); expect(result.current.previewHtml).toBeNull();
});
it('refuses classes that are no longer assigned',async()=>{
 m.assigned.mockResolvedValue({classes:[]});m.roster.mockResolvedValue({students:[]});
 const {result}=renderHook(()=>usePlanPrintPreviewLogic({session,courses,week:'2026-09-01',combined:true,marking:true}));
 await waitFor(()=>expect(result.current.error).toMatch(/access changed/)); expect(result.current.canPrint).toBe(false);
});
it('clears the preview immediately when the selected class changes',async()=>{
 m.assigned.mockResolvedValue({classes:[{id:'c'}]});m.confirmed.mockResolvedValue({enrolmentIds:['e']});m.roster.mockResolvedValue({students:[{class_id:'c',enrolment_id:'e',name:'Private Name',waitlist:false}]});m.marking.mockImplementation(doc);
 const {result,rerender}=renderHook(({chosen})=>usePlanPrintPreviewLogic({session,courses:chosen,week:'2026-09-01',combined:true,marking:true}),{initialProps:{chosen:courses}});
 await waitFor(()=>expect(result.current.canPrint).toBe(true));
 m.assigned.mockImplementation(()=>new Promise(()=>{}));
 rerender({chosen:[{id:'other',code:'102',level:'Splash 1'} as never]});
 expect(result.current.canPrint).toBe(false);expect(result.current.previewHtml).toBeNull();
});
