// The same fictional bookings feed all five layouts. Each group represents
// swimmers at a single recorded level, including members of mixed classes.
const [little, one, two, three, four, privateLesson] = [
    'Little Splash 2', 'Splash 1', 'Splash 2', 'Splash 3', 'Splash 4', 'Private Lesson'
];
const staff = [
    ['Maya Chen', 6], ['Noah Patel', 9], ['Sofia Reyes', 8],
    ['Liam Brooks', 12], ['Zoe Ahmed', 5], ['Evan Park', 0],
];

export const bookings = [
    [0, 'Mixed class', one, 4], [0, 'Mixed class', three, 3], [0, 'Waitlist', one, 2],
    [1, 'Group', little, 6], [1, 'Group', two, 4], [1, 'Private lesson', privateLesson, 1],
    [2, 'Group', three, 5], [2, 'Group', four, 3],
    [3, 'Group', one, 5], [3, 'Group', two, 5], [3, 'Group', four, 2],
    [4, 'Group', little, 4], [4, 'Private lesson', three, 1],
].map(([instructor, type, level, count]) => ({ instructor, type, level, count }));

export function roster(saved) {
    const booked = bookings.filter(item => item.type !== 'Waitlist');
    const sum = values => values.reduce((a, b) => a + b, 0);
    function byLevel(group) {
        return [little, one, two, three, four, privateLesson].map(name => ({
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
