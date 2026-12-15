/** Selector changes and the editor agree on the exact draft being discarded. */
export const DRAFT_DISCARD_EVENT = 'instructor-discard-draft';
export const draftKey = (sessionId: string, classId: string, week: string) => JSON.stringify([sessionId, classId, week]);
