import { expect, it } from 'vitest';
import { privatePrintStudents, privateSchematic } from './privatePrintAdapter';
import type { PrivateStudent } from '../../../../shared/rosters/privateRoster';
const students = [{ id:'s1', class_id:'c1', enrolment_id:'e1', name:'Allowed', phone:'secret', medical:'secret', code:'101', day:'Mo', time:'09:00 - 09:30', service_name:'Splash 1', level:'Splash 1', location:'Pool', schedule:'', instructor:'Old', waitlist:false }, { id:'s2', class_id:'c2', name:'Other', phone:'secret', code:'102', day:'Mo', time:'09:30 - 10:00', service_name:'Splash 2', level:'Splash 2', location:'Pool', schedule:'', instructor:'Other', waitlist:false }] as PrivateStudent[];
const classes = [{id:'c1',code:'101',level:'Splash 1',start_time:'09:00',end_time:'09:30',session_instructor_id:'i1',active:true}, {id:'c2',code:'102',level:'Splash 2',start_time:'09:30',end_time:'10:00',session_instructor_id:'i2',active:true}];
const instructors = [{id:'i1',display_name:'Pat',position:0,active:true,account_id:null},{id:'i2',display_name:'Alex',position:1,active:true,account_id:null}];
it('restricts class sheets to authorized IDs and strips contacts', () => {
 const output = privatePrintStudents(students,classes.slice(0,1),new Map([['c1','Pat']]));
 expect(output.map(s=>s.name)).toEqual(['Allowed']); expect(output[0].instructor).toBe('Pat'); expect(JSON.stringify(output)).not.toContain('secret');
});
it('uses saved column order and current class metadata and roster counts', () => {
 const result = privateSchematic(classes,instructors,students,{codes:['102','101'],instructors:['Alex','Pat']});
 expect(result.columns.map(c=>c.map(x=>x.code))).toEqual([['102'],['101']]);
 expect(result.columns[1][0].studentCount).toBe(1);
});
