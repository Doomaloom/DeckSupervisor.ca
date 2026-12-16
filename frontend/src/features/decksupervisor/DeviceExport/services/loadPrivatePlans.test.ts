import { expect, it, vi } from 'vitest';
import { loadPrivatePlans } from './loadPrivatePlans';
import type { ResultRegistry } from '../../../../lib/api/results/results';
const fetchPlan=vi.hoisted(()=>vi.fn());
vi.mock('../../../../lib/serverApi',()=>({fetchFreshLessonPlan:fetchPlan}));
it('loads only assigned classes and registered dates and projects approved fields',async()=>{
 fetchPlan.mockResolvedValue({plan:{curriculum_level:null,rows:[{skill:'Float',activity:'Practice',location:'Pool',duration:5,private:'secret'}]}});
 const classes=[{id:'a',code:'A',name:'Splash 1',level:'Splash 1',startTime:'09:00',location:'Pool',instructorId:'teacher',instructor:'Pat'},{id:'b',code:'B',name:'Splash 1',level:'Splash 1',startTime:'10:00',location:'Pool',instructorId:'other',instructor:'Other'}];
 const registry:ResultRegistry={schemaVersion:1,sessionId:'s',datasetId:'d',courses:[{classId:'a',sourceId:'source-a',instructorId:'teacher',lessonDates:['2026-09-01'],swimmers:[]},{classId:'b',sourceId:'source-b',instructorId:'other',lessonDates:['2026-09-02'],swimmers:[]}]};
 const result=await loadPrivatePlans('s','teacher',classes,registry);
 expect(fetchPlan).toHaveBeenCalledTimes(1); expect(fetchPlan).toHaveBeenCalledWith('s','a','2026-09-01');
 expect(result.has('source-b')).toBe(false); expect(JSON.stringify([...result])).not.toContain('secret');
});
it('preserves structured workouts while excluding unrecognized nested fields',async()=>{
 const workout={version:1,title:'Practice',sections:{warmUp:[{repetitions:1,distance:25,activity:'Swim',notes:'',private:'secret'}],mainSet:[],coolDown:[]}};
 fetchPlan.mockReset().mockResolvedValue({plan:{curriculum_level:null,rows:[{skill:'Workout',activity:'Practice',location:'Shallow end',duration:5,workout}]}});
 const cls={id:'a',code:'A',name:'Splash 1',level:'Splash 1',startTime:'09:00',location:'Pool',instructorId:'teacher',instructor:'Pat'};
 const registry:ResultRegistry={schemaVersion:1,sessionId:'s',datasetId:'d',courses:[{classId:'a',sourceId:'source-a',instructorId:'teacher',lessonDates:['2026-09-01'],swimmers:[]}]};
 const result=await loadPrivatePlans('s','teacher',[cls],registry);
 expect(JSON.stringify([...result])).toContain('warmUp'); expect(JSON.stringify([...result])).not.toContain('secret');
});
