import { expect, it } from 'vitest';
import { privatePrintStudents, privateSchematic } from './privatePrintAdapter';
import type { PrivateStudent } from '../../../../shared/rosters/privateRoster';
const students = [
    {
        id: 's1',
        class_id: 'c1',
        enrolment_id: 'e1',
        name: 'Allowed',
        phone: 'secret',
        medical: 'secret',
        code: '101',
        day: 'Mo',
        time: '09:00 - 09:30',
        service_name: 'Splash 1',
        level: 'Splash 1',
        location: 'Pool',
        schedule: '',
        instructor: 'Old',
        waitlist: false,
    },
    {
        id: 's2',
        class_id: 'c2',
        name: 'Other',
        phone: 'secret',
        code: '102',
        day: 'Mo',
        time: '09:30 - 10:00',
        service_name: 'Splash 2',
        level: 'Splash 2',
        location: 'Pool',
        schedule: '',
        instructor: 'Other',
        waitlist: false,
    },
] as PrivateStudent[];
const classes = [
    {
        id: 'c1',
        code: '101',
        level: 'Splash 1',
        start_time: '09:00',
        end_time: '09:30',
        session_instructor_id: 'i1',
        active: true,
    },
    {
        id: 'c2',
        code: '102',
        level: 'Splash 2',
        start_time: '09:30',
        end_time: '10:00',
        session_instructor_id: 'i2',
        active: true,
    },
];
const instructors = [
    { id: 'i1', display_name: 'Pat', position: 0, active: true, account_id: null },
    { id: 'i2', display_name: 'Alex', position: 1, active: true, account_id: null },
];
it('restricts class sheets to authorized IDs and strips contacts', () => {
    const output = privatePrintStudents(students, classes.slice(0, 1), new Map([['c1', 'Pat']]));
    expect(output.map(s => s.name)).toEqual(['Allowed']);
    expect(output[0].instructor).toBe('Pat');
    expect(JSON.stringify(output)).not.toContain('secret');
});
it('includes phones on an authorized masterlist and keeps other private fields out', () => {
    const roster = [
        { ...students[0], match_key: 'internal' },
        students[1],
        { ...students[0], class_id: undefined },
    ];
    const [row, ...others] = privatePrintStudents(roster, [classes[0]], new Map(), true);

    expect(others).toHaveLength(0);
    expect(row.phone).toBe(students[0].phone);
    expect(row).not.toHaveProperty('match_key');
    expect(row).not.toHaveProperty('medical');
});

it('matches editor layouts with reversed, split, blank and newly added columns and private counts', () => {
    const uuid = (n: number) => 'aaaaaaaa-aaaa-4000-8000-' + String(n).padStart(12, '0');
    const teachers = instructors.map((teacher, index) => ({ ...teacher, id: uuid(index + 10) }));
    const courses = [...classes, { ...classes[0], code: '103' }].map((course, index) => ({
        ...course,
        id: uuid(index),
        session_instructor_id: teachers[0].id,
    }));
    const result = privateSchematic(
        courses,
        teachers,
        [
            { ...students[0], class_id: uuid(0).toUpperCase() },
            { ...students[1], class_id: uuid(0), waitlist: true },
        ],
        {
            version: 1,
            spaces: [],
            assignments: [
                { order: 2, lane: 2, instructorId: teachers[0].id, classIds: [uuid(0)] },
                { order: 0, lane: 0, instructorId: teachers[0].id, classIds: [uuid(1)] },
                { order: 1, lane: 1, classIds: [] },
            ],
        },
    );
    expect(result.columns.map(column => column.map(course => course.code))).toEqual([
        ['102'],
        [],
        ['101'],
        ['103'],
    ]);
    expect(result.instructors).toEqual(['Pat', '', 'Pat', 'Pat']);
    expect(result.columns[2][0].studentCount).toBe(1);
});
