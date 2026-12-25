import {describe,expect,it} from 'vitest';
import {deriveCounts} from './SessionReportCardCounts';
describe('session counts from saved assignments',()=>{
 it('adds booked students and excludes waitlists, including an empty class',()=>{expect(deriveCounts([{class_id:'a',waitlist:false},{class_id:'b',waitlist:false},{class_id:'b',waitlist:true}], [{instructorId:'teacher',classIds:['a','b','empty'],lane:1,order:0}]).counts).toEqual([{sessionInstructorId:'teacher',count:2}]);});
 it('refuses missing and ambiguous assignments without returning a partial replacement',()=>{expect(()=>deriveCounts([{class_id:'a',waitlist:false},{class_id:'b',waitlist:false}],[{instructorId:'one',classIds:['a'],lane:1,order:0}])).toThrow('Assign each booked class');expect(()=>deriveCounts([{class_id:'a',waitlist:false}],[{instructorId:'one',classIds:['a'],lane:1,order:0},{instructorId:'two',classIds:['a'],lane:2,order:0}])).toThrow('Assign each booked class');});
});
