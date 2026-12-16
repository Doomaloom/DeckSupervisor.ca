import type { ResultRegistry } from '../../../../lib/api/results/results';
import type { PrivateStudent } from '../../../../shared/rosters/privateRoster';
import { parseDates, startTime } from './exportPackage';

export type PrivateExportClass = { id: string; code: string; name: string; level: string; startTime: string; location: string; instructorId: string; instructor: string };

/** Join the live registry to the unlocked private roster by enrolment ID only. */
export function buildPrivatePackage(sessionId: string, instructorId: string, classes: PrivateExportClass[], roster: PrivateStudent[], registry: ResultRegistry) {
    if (registry.sessionId !== sessionId || !registry.datasetId) throw new Error('The Results registry does not match this session.');
    const selected = classes.filter(c => c.instructorId === instructorId);
    if (!instructorId || !selected.length || selected.some(c => !c.instructor || c.instructor !== selected[0].instructor)) throw new Error('Select one assigned instructor.');
    const seenClasses = new Set<string>();
    const courses = selected.map(cls => {
        if (!cls.id || seenClasses.has(cls.id)) throw new Error('The class assignments are ambiguous.');
        seenClasses.add(cls.id);
        const entries = registry.courses.filter(c => c.classId === cls.id && c.instructorId === instructorId);
        if (entries.length !== 1) throw new Error(`Class ${cls.code} is not registered for this instructor in Results.`);
        const registered = entries[0];
        const ids = new Set<string>();
        const sourceIds = new Set<string>();
        const swimmers = registered.swimmers.filter(s => s.active !== false).map(identity => {
            if (!identity.enrollmentId || !identity.sourceId || ids.has(identity.enrollmentId) || sourceIds.has(identity.sourceId)) throw new Error(`Class ${cls.code} has ambiguous Results identities.`);
            ids.add(identity.enrollmentId);
            sourceIds.add(identity.sourceId);
            const matches = roster.filter(s => s.class_id === cls.id && s.enrolment_id === identity.enrollmentId && !s.waitlist);
            if (matches.length !== 1 || !matches[0].name.trim()) throw new Error(`Resolve the private roster for class ${cls.code} before sharing.`);
            return { sourceId: identity.sourceId, name: matches[0].name.trim(), ...(matches[0].level?.trim() ? { level: matches[0].level.trim() } : {}) };
        });
        if (roster.some(s => s.class_id === cls.id && !s.waitlist && (!s.enrolment_id || !ids.has(s.enrolment_id)))) throw new Error(`Reconcile the active roster for class ${cls.code} in Results before sharing.`);
        parseDates(registered.lessonDates.join('\n'));
        return { sourceId: registered.sourceId, name: cls.name, level: cls.level, startTime: startTime(cls.startTime), location: cls.location, lessonDates: [...registered.lessonDates], swimmers };
    });
    return { schemaVersion: 1 as const, kind: 'rec-tablet-classes' as const, datasetId: registry.datasetId, instructor: selected[0].instructor, courses };
}
