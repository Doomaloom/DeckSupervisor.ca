import { createSession } from '../../../docs/ux-lab/rosters/session.js'

const levelName = value => value === 'Swimmer 2' ? 'Splash 2A' : value.replace('Preschool', 'Little Splash').replace('Swimmer', 'Splash')

export function createRows() {
  return createSession().map(row => ({
    code: row.code,
    serviceName: levelName(row.registered),
    level: levelName(row.level),
    registeredLevel: levelName(row.level),
    time: row.time + ' - ' + row.end,
    instructor: row.instructor,
    location: 'Cedar Pool',
    students: row.students.map(s => ({
      ...s, level: levelName(s.level), service_name: levelName(row.registered), time: row.time,
    })),
  }))
}

export function createGroups(rows) {
  return [0, 4, 10].map((start, i) => {
    const sources = rows.slice(start, start + 2)
    return {
      id: 'C' + (i + 1),
      serviceName: ['Splash 2A', 'Splash 3', 'Little Splash 2'][i],
      instructor: sources[0].instructor,
      sourceCodes: sources.map(r => r.code),
      studentIds: sources.flatMap(r => r.students.slice(0, 2).map(s => s.id)),
    }
  })
}
