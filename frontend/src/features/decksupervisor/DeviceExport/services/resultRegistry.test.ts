import { clearExportRegistries } from "./exportStorage";
import {webcrypto} from 'node:crypto';
import {beforeEach,expect,it,vi} from 'vitest';
import {recoverRegistry,registerResults,studentMatchKey,courseSourceId,assertRegisteredRoster} from './resultRegistry';
import {buildCourses,buildPackage,newRegistry} from './exportPackage';
import {loadRegistry} from './exportStorage';
import {session,classes,students} from '../../../../test/deviceExportFixtures';
import {installLocalStorage} from '../../../../test/storage';
import {setStorageScope} from '../../../../lib/storage/storageScope';
const mocks=vi.hoisted(()=>({get:vi.fn(),put:vi.fn(),classes:vi.fn()}));
vi.mock('../../../../lib/api/results/results',()=>({fetchResultRegistry:mocks.get,putResultRegistry:mocks.put,fetchResultClasses:mocks.classes}));
beforeEach(()=>{
    clearExportRegistries();
vi.stubGlobal('crypto',webcrypto);installLocalStorage();localStorage.clear();setStorageScope('registry-tests');mocks.get.mockReset().mockResolvedValue(null);mocks.put.mockReset().mockResolvedValue({});mocks.classes.mockResolvedValue({classes:buildCourses(session,classes,students).map((c,index)=>({id:`class-${index}`,code:c.code,instructorId:'instructor-id'}))});});
it('registers preexisting browser dataset/source IDs and sends no personal display fields',async()=>{const courses=buildCourses(session,classes,students);const built=await buildPackage(session.id,'Alex',courses,newRegistry(session.id));await registerResults(session.id,courses.filter(c=>c.instructor==='Alex'),built.registry);const sent=mocks.put.mock.calls[0][0];expect(sent.datasetId).toBe(built.registry.datasetId);expect(sent.courses[0].swimmers[0].sourceId).toBe(built.package.courses[0].swimmers.find(s=>s.sourceId===sent.courses[0].swimmers[0].sourceId)?.sourceId);for(const c of sent.courses)for(const s of c.swimmers){expect(Object.keys(s).sort()).toEqual(['enrollmentId','matchKey','sourceId']);expect(s.matchKey).toMatch(/^[a-f0-9]{64}$/)}expect(JSON.stringify(sent)).not.toContain(courses[0].students[0].phone);});
it('recovers durable dataset and source IDs in a fresh browser and blocks changed signatures',async()=>{const course=buildCourses(session,classes,students)[0],person=course.students[0],sourceId=courseSourceId(session.id,course.code),matchKey=await studentMatchKey(sourceId,person);mocks.get.mockResolvedValue({schemaVersion:1,sessionId:session.id,datasetId:'existing-dataset',courses:[{sourceId,classId:'class',instructorId:'instructor',lessonDates:course.lessonDates,swimmers:[{sourceId:'existing-source',enrollmentId:'existing-enrollment',matchKey}]}]});const recovered=await recoverRegistry(session.id,[course]);expect(recovered.datasetId).toBe('existing-dataset');expect(recovered.people[matchKey].sourceId).toBe('existing-source');expect(loadRegistry(session.id)?.datasetId).toBe('existing-dataset');await expect(assertRegisteredRoster(session.id,[{...course,students:[{...person,name:person.name+' changed'}]}])).rejects.toThrow('explicit reconciliation');});
it('partial publication preserves inactive historical enrollments without reactivating them',async()=>{
 const course=buildCourses(session,classes,students)[0],built=await buildPackage(session.id,course.instructor,[course],newRegistry(session.id));
 const historical={sourceId:'historical-class',classId:'historical-class-id',instructorId:'other-instructor',lessonDates:['2026-09-04'],swimmers:[{sourceId:'historical-student',enrollmentId:'historical-enrollment',matchKey:'b'.repeat(64),active:false}]};
 mocks.get.mockResolvedValue({schemaVersion:1,sessionId:session.id,datasetId:built.registry.datasetId,courses:[historical]});
 await registerResults(session.id,[course],built.registry);
 const sent=mocks.put.mock.calls[0][0];expect(sent.courses.find((c:{sourceId:string})=>c.sourceId==='historical-class').swimmers[0].active).toBe(false);
});
