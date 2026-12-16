import {NEXT_LEVEL} from './levelProgression';

/**
 * Completion overrides: one `outcome` record per enrollment (recordId `outcome:<enrollmentId>`) in which an instructor or supervisor
 * passes the level although some skills are not complete (`pass`) and/or recommends a next level (`nextLevel`, a curriculum level id).
 * `hideResult` leaves the result, the next level and the highlights off that swimmer's completed attendance sheet (report cards ignore it).
 * They change only the level result and the recommendation, never a skill box. Clearing all deletes the record (a tombstone).
 * The server never sends them to tablets (archive/backend/supabase_results_outcomes.sql).
 */
export type Outcome={pass?:boolean;nextLevel?:string;hideResult?:boolean};

const names:Record<string,string>={LittleSplash:'Little Splash',ParentandTot:'Parent and Tot',TeenAdult:'Adult/Teen',Splash:'Splash'};
/** A level as printed on the cards: Splash 2A, Little Splash 3, Parent and Tot 1, Adult/Teen 2, Splash Fitness, Bronze Star. */
export function levelName(id:string){
 if(id==='SplashFitness')return 'Splash Fitness';if(id==='BronzeStar')return 'Bronze Star';
 const m=/^(LittleSplash|ParentandTot|TeenAdult|Splash)(\w+)$/.exec(id);return m?`${names[m[1]]} ${m[2]}`:id;
}

/** Complete from the skills, or passed by the instructor. */
export const levelPassed=(completeFromSkills:boolean,outcome?:Outcome)=>completeFromSkills||!!outcome?.pass;
/** The recommended level: the override when there is one, otherwise the next level when complete (or passed) and the same level when not. */
export function recommendedLevel(levelId:string,completeFromSkills:boolean,outcome?:Outcome){
 return outcome?.nextLevel||(levelPassed(completeFromSkills,outcome)?NEXT_LEVEL[levelId]??levelId:levelId);
}
