import { expect, it } from 'vitest';
import { reportCardMap } from './reportCards';
import { verifiedReportCardMap } from './verifiedForms';
import { CURRENT_CURRICULUM_VERSION } from '../curriculum/results/translate';
const program='00000000-0000-0000-0000-000000005001';
const map=reportCardMap('Splash1')!;
const forms=[{form_version:1,pdf_ref:'swimming-report-cards-v1',curriculum_version:CURRENT_CURRICULUM_VERSION,maps:[{level:'Splash1',map:structuredClone(map)}]}];
it('accepts only the exact approved local map for the program and curriculum',()=>{
 expect(verifiedReportCardMap(program,CURRENT_CURRICULUM_VERSION,forms,'Splash1')).toBe(map);
 expect(()=>verifiedReportCardMap('other',CURRENT_CURRICULUM_VERSION,forms,'Splash1')).toThrow(/program/);
 expect(()=>verifiedReportCardMap(program,'other-version',forms,'Splash1')).toThrow(/compatible/);
 expect(()=>verifiedReportCardMap(program,CURRENT_CURRICULUM_VERSION,[{...forms[0],form_version:2}],'Splash1')).toThrow(/compatible/);
 expect(()=>verifiedReportCardMap(program,CURRENT_CURRICULUM_VERSION,[{...forms[0],pdf_ref:'different'}],'Splash1')).toThrow(/compatible/);
 const altered=structuredClone(map); altered.images.inside='different.jpg';
 expect(()=>verifiedReportCardMap(program,CURRENT_CURRICULUM_VERSION,[{...forms[0],maps:[{level:'Splash1',map:altered}]}],'Splash1')).toThrow(/incompatible/);
 expect(()=>verifiedReportCardMap(program,CURRENT_CURRICULUM_VERSION,[...forms,...forms],'Splash1')).toThrow(/compatible/);
});
