// Shared fictional session. Mixed classes contribute one entry per recorded
// level. Separate groups at the same level are combined in the card list.
const levelOrder = [
    'Parent and Tot 1', 'Little Splash 2', 'Little Splash 3', 'Splash 1', 'Splash 2',
    'Splash 3', 'Splash 4', 'Splash 5', 'Splash 6', 'Private Lesson',
];
const [parent, littleTwo, littleThree, one, two, three, four, five, six, privateLesson] = levelOrder;
const staff = [
    ['Maya Chen', 42], ['Noah Patel', 54], ['Sofia Reyes', 48],
    ['Liam Brooks', 35], ['Zoe Ahmed', 16], ['Evan Park', 0],
];

export const bookings = [
    [0, 'Group', parent, 5], [0, 'Group', littleTwo, 6], [0, 'Group', littleThree, 4],
    [0, 'Mixed class', one, 4], [0, 'Mixed class', three, 3], [0, 'Waitlist', one, 2],
    [0, 'Group', two, 7], [0, 'Group', four, 6], [0, 'Group', five, 8],

    [1, 'Group', parent, 6], [1, 'Group', littleTwo, 6], [1, 'Group', littleTwo, 5],
    [1, 'Group', littleThree, 3], [1, 'Group', one, 5], [1, 'Group', two, 4],
    [1, 'Group', three, 8], [1, 'Group', four, 7], [1, 'Group', five, 5],
    [1, 'Group', six, 6], [1, 'Private lesson', privateLesson, 1],

    [2, 'Group', littleTwo, 4], [2, 'Group', littleThree, 6], [2, 'Group', one, 5],
    [2, 'Group', two, 7], [2, 'Group', three, 5], [2, 'Group', four, 3],
    [2, 'Group', five, 8], [2, 'Group', six, 10],

    [3, 'Group', one, 5], [3, 'Group', two, 5], [3, 'Group', three, 6],
    [3, 'Group', four, 2], [3, 'Group', five, 8], [3, 'Group', six, 9],

    [4, 'Group', littleTwo, 4], [4, 'Group', one, 5], [4, 'Group', two, 6],
    [4, 'Private lesson', three, 1],
].map(([instructor, type, level, count]) => ({ instructor, type, level, count }));

export function roster(saved) {
    const booked = bookings.filter(item => item.type !== 'Waitlist');
    const sum = values => values.reduce((a, b) => a + b, 0);
    function byLevel(group) {
        return levelOrder.map(name => ({
            name, count: sum(group.filter(b => b.level === name).map(b => b.count)),
        })).filter(entry => entry.count);
    }
    const rows = staff.map(([name, previous], index) => {
        const levels = byLevel(booked.filter(item => item.instructor === index));
        const total = sum(levels.map(item => item.count));
        return { id: 'staff-' + index, name, total, levels, saved: saved ? total : previous };
    });
    return { rows, levels: byLevel(booked), total: sum(rows.map(r => r.total)), savedTotal: sum(rows.map(r => r.saved)) };
}
