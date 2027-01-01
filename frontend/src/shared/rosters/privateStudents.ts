import type { PrivateStudent } from "./privateRoster";

export function isPrivateLesson(serviceName: string) {
    return /\b(splash)?private\b/i.test(serviceName) && !/\b(semi|group)\b/i.test(serviceName);
}

export function makeFamilyMember(original: PrivateStudent, name: string, level: string, id: string): PrivateStudent {
    const { code, service_name, class_id, class_level, day, time, location, schedule, instructor } = original;
    return {
        id, name, level, code, service_name, class_id, class_level, day, time, location, schedule, instructor,
        phone: "", waitlist: false, manual: true, registered_level: service_name,
        booking_id: original.enrolment_id ?? original.id,
    };
}

// The CSV remains authoritative for the booking and its schedule. Only carry
// additions attached to a still-booked swimmer in this exact private class.
export function retainFamilyMembers(imported: PrivateStudent[], previous: PrivateStudent[],
    onRegistered?: (member: PrivateStudent) => void) {
    const additions = previous.filter(s => s.manual && s.booking_id);
    if (!additions.length) return imported;
    const booked = new Map(imported.filter(s => !s.waitlist && isPrivateLesson(s.service_name))
        .map(s => [s.enrolment_id ?? s.id, s]));
    const rows = [...imported];
    const clean = (value: string) => value.replace(/"/g, "").trim().replace(/\s+/g, " ").toLowerCase();
    for (const member of additions) {
        const original = booked.get(member.booking_id!);
        if (!original || original.class_id !== member.class_id || original.code !== member.code) continue;
        const duplicate = rows.find(s => s.code === original.code && clean(s.name) === clean(member.name));
        if (duplicate) {
            if (!duplicate.manual && duplicate.enrolment_id && duplicate.enrolment_id !== member.enrolment_id) {
                onRegistered?.(member);
            }
            continue;
        }
        rows.push({
            ...makeFamilyMember(original, member.name, member.level, member.id),
            enrolment_id: member.enrolment_id, match_key: member.match_key,
        });
    }
    return rows;
}
