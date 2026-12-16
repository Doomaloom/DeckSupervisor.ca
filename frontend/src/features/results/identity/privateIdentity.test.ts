import {describe,it,expect} from 'vitest';
import {resolvePrivateIdentities} from './identity';
import type {ResultRegistry} from '../../../lib/api/results/results';
import type {PrivateStudent} from '../../../shared/rosters/privateRoster';

const registry:ResultRegistry={schemaVersion:1,sessionId:'session',datasetId:'dataset',courses:[{sourceId:'course',classId:'class',instructorId:'teacher',lessonDates:['2026-09-12'],swimmers:[{sourceId:'source',enrollmentId:'enrollment',matchKey:'opaque'}]}]};
const student={id:'one',class_id:'class',enrolment_id:'enrollment',name:'Synthetic swimmer',service_name:'Splash 1',level:'Splash1',code:'123',time:'09:00',location:'Pool',instructor:'Teacher',waitlist:false} as PrivateStudent;
describe('protected roster identity',()=>{
 it('uses only exact authorized class and enrollment identifiers',()=>{
  const result=resolvePrivateIdentities([student,{...student,class_id:'other'},{...student,enrolment_id:'other'},{...student,waitlist:true}],registry);
  expect(result).toHaveLength(1);expect(result[0]).toMatchObject({name:'Synthetic swimmer',enrollmentId:'enrollment',sourceId:'source'});
 });
 it('refuses ambiguous server enrollment matches',()=>{
  const duplicate={...registry,courses:[{...registry.courses[0],swimmers:[...registry.courses[0].swimmers,...registry.courses[0].swimmers]}]};
  expect(resolvePrivateIdentities([student],duplicate)).toEqual([]);
 });
});
