import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import curriculum from '../../src/workflows/swimming/curriculum/results/curriculum.json' with { type: 'json' };
import { api, createSwimmingSession, linkSwimmingClasses, seedSwimmingStaff } from './new-schema-qa.mjs';

const lessonDate = '2040-01-07';
const courses = [
    { code: '3041', level: 'Splash 1', start_time: '09:00', end_time: '09:30', names: ['Avery Reed', 'Robin Bell'] },
    { code: '3043', level: 'Splash 3', start_time: '09:30', end_time: '10:00', names: ['Casey Lake', 'Jamie Green'] },
];

export async function seedPhonePreview() {
    // QA_ROOT is verified by new-schema-qa and removed with its database.
    const path = process.env.QA_ROOT + '/phone-roster.json';
    if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
    const { supervisor, instructor } = await seedSwimmingStaff('pool');
    const session = await createSwimmingSession(supervisor);
    const base = '/api/sessions/' + session.id;
    await linkSwimmingClasses(supervisor, session, instructor, courses.map(({ names, ...course }) => course));
    await api(supervisor, base + '/shifts', { method: 'POST', body: { dates: [lessonDate] } });
    const { classes, instructors } = await api(supervisor, '/api/sessions/current/' + session.id);
    const assignments = [{ instructorId: instructors[0].id, lane: 1, order: 0, classIds: classes.map(row => row.id) }];
    await api(supervisor, '/api/schematics/' + session.id, {
        method: 'PUT', body: { expected_revision: 0, data: { version: 1, cover: false, assignments, spaces: [] } },
    });
    const roster = { instructor: instructors[0].display_name, sessionId: session.id, accountIds: [supervisor.id, instructor.id], classes: [] };
    for (const { code, level, names, start_time, end_time } of courses) {
        const { id } = classes.find(row => row.code === code);
        const route = '/api/classes/' + id;
        const match_keys = names.map(name => createHash('sha256').update(code + name).digest('hex'));
        const { enrolments } = await api(supervisor, route + '/enrolments', { method: 'POST', body: { match_keys } });
        const enrolmentIds = enrolments.map(row => row.enrolment_id);
        await api(supervisor, route + '/result-roster', { method: 'PUT', body: { expectedRevision: 0, enrolmentIds } });
        roster.classes.push({
            class_id: id, code, level, day: 'Saturday', time: start_time + ' - ' + end_time,
            students: names.map((name, i) => ({ name, level, enrolment_id: enrolmentIds[i] })),
        });
        const curriculum_level = level.replace(' ', '');
        const skillId = curriculum_level + ':1';
        const rows = [{
            skill: curriculum.skills[skillId], duration: 5,
            activity: code === '3041' ? 'Practise safe entries and exits at the steps' : 'Kneeling dives followed by a controlled return',
            location: code === '3041' ? 'Shallow end' : 'Deep end',
        }];
        await api(instructor, '/api/instructor/sessions/' + session.id + '/classes/' + id + '/plans/' + lessonDate,
            { method: 'PUT', body: { expected_revision: 0, curriculum_level, rows } });
        const { datasetId } = await api(supervisor, base + '/result-identities');
        const common = { sessionId: session.id, datasetId, classId: id, action: 'upsert', baseRevision: 0,
            lessonDate, curriculumVersion: curriculum.version };
        const operations = enrolmentIds.map((enrollmentId, i) => ({
            ...common, enrollmentId, operationId: randomUUID(), kind: 'attendance',
            recordId: 'attendance:' + enrollmentId + ':' + lessonDate, payload: { status: i ? 'absent' : 'present' },
        }));
        const results = Object.keys(curriculum.criteria).filter(key => key.startsWith(skillId + ':'))
            .map(subskillId => ({ subskillId, status: 'successful' }));
        const now = new Date().toISOString();
        // Three successful attempts earn a visible report card check.
        for (let attempt = 0; attempt < 3; attempt++) {
            operations.push({
                ...common, enrollmentId: enrolmentIds[0], operationId: randomUUID(), recordId: randomUUID(),
                kind: 'attempt', payload: { skillId, results, createdAt: now, submittedAt: now },
            });
        }
        await api(instructor, base + '/results', { method: 'POST', body: { schemaVersion: 1, operations } });
        const { records } = await api(instructor, base + '/results?classId=' + id);
        assert.equal(records.length, operations.length);
    }
    writeFileSync(path, JSON.stringify(roster));
    return roster;
}
