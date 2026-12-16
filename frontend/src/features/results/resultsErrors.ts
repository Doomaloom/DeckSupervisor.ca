export const errorMessage=(e:unknown)=>e instanceof Error?e.message:String(e);
/** The server refused only the completion override (until archive/backend/supabase_results_outcomes.sql is applied it refuses every one); the rest saved. */
export class OutcomeRefused extends Error{}
