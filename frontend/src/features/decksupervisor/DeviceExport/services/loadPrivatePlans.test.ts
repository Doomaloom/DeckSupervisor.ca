import { afterEach, expect, it, vi } from 'vitest';
import { installFakeBackend, jsonResponse, textResponse } from '../../../../test/fakeBackend';
import type { ResultRegistry } from '../../../../lib/api/results/results';
import { loadPrivatePlans } from './loadPrivatePlans';

const endpoint = 'POST /api/instructor/sessions/s/plans/read';
const cls = {
    id: 'a',
    code: 'A',
    name: 'Splash 1',
    level: 'Splash 1',
    startTime: '09:00',
    location: 'Pool',
    instructorId: 'teacher',
    instructor: 'Pat',
};
const classes = [cls, { ...cls, id: 'b', instructorId: 'other' }, { ...cls, id: 'c' }];
const dates = ['2026-09-01', '2026-09-08', '2026-09-15'];
const registry: ResultRegistry = {
    schemaVersion: 1,
    sessionId: 's',
    datasetId: 'd',
    courses: classes.map(c => ({
        classId: c.id,
        sourceId: 'source-' + c.id,
        instructorId: c.instructorId,
        lessonDates: dates,
        swimmers: [],
    })),
};
const row = { skill: 'Float', activity: 'Practice', location: 'Pool', duration: 5, private: 'secret' };
const plan = {
    session_id: 's',
    class_id: 'a',
    week: dates[0],
    revision: 1,
    curriculum_level: null,
    rows: [row],
};

afterEach(() => vi.unstubAllGlobals());

it('fetches only the selected classes and registered dates in one fresh request, retaining registry order', async () => {
    const backend = installFakeBackend();
    backend.route(
        endpoint,
        () => jsonResponse({ plans: [{ ...plan, week: dates[2] }, plan], rosters: [] }),
        () => textResponse('No longer assigned', 403),
    );
    const result = await loadPrivatePlans('s', 'teacher', classes, registry);
    expect(backend.calls).toHaveLength(1);
    expect(backend.calls[0].body).toEqual({
        instructor_id: 'teacher',
        include_rosters: false,
        classes: [
            { class_id: 'a', weeks: dates },
            { class_id: 'c', weeks: dates },
        ],
    });
    expect(result.has('source-b')).toBe(false);
    expect(result.get('source-c')).toEqual([]);
    expect(result.get('source-a')?.map(entry => entry.date)).toEqual([dates[0], dates[2]]);
    expect(JSON.stringify([...result])).not.toContain('secret');
    await expect(loadPrivatePlans('s', 'teacher', classes, registry)).rejects.toMatchObject({ status: 403 });
    expect(backend.calls).toHaveLength(2);
});

it('rejects a mismatched or ambiguous registry before reading any plans', async () => {
    const backend = installFakeBackend();
    await expect(loadPrivatePlans('wrong', 'teacher', classes, registry)).rejects.toThrow(/session/);
    await expect(
        loadPrivatePlans('s', 'teacher', classes, {
            ...registry,
            courses: [...registry.courses, registry.courses[2]],
        }),
    ).rejects.toThrow(/registered/);
    expect(backend.calls).toHaveLength(0);
});

it('preserves structured workouts while excluding unrecognized nested fields', async () => {
    const backend = installFakeBackend();
    const set = { repetitions: 1, distance: 25, activity: 'Swim', notes: '' };
    const timing = { kind: 'rest', seconds: 30 };
    const workout = {
        version: 1,
        title: 'Practice',
        private: 'secret',
        sections: {
            warmUp: [{ ...set, private: 'secret' }],
            mainSet: [{ ...set, timing: { ...timing, private: 'secret' } }],
            coolDown: [],
            extra: 'secret',
        },
    };
    const activity = { kind: 'custom', text: 'Warm up' };
    const lesson = { ...row, skill: 'Workout', workout, activities: [{ ...activity, private: 'secret' }] };
    backend.route(endpoint, () => jsonResponse({ plans: [{ ...plan, rows: [lesson] }], rosters: [] }));
    const result = await loadPrivatePlans('s', 'teacher', [cls], registry);
    const exported = result.get('source-a')?.[0].rows[0];
    expect(exported?.activities).toEqual([activity]);
    expect(exported?.workout).toEqual({
        version: 1,
        title: 'Practice',
        sections: { warmUp: [set], mainSet: [{ ...set, timing }], coolDown: [] },
    });
    expect(JSON.stringify([...result])).not.toContain('secret');
});
