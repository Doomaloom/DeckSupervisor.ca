import curriculum from '../../src/workflows/swimming/curriculum/results/curriculum.json'

export const days = ['Jan 10', 'Jan 17', 'Jan 24', 'Jan 31', 'Feb 7', 'Feb 14', 'Feb 21', 'Feb 28']
export const today = 4
const times = ['9:00–9:30', '9:30–10:00', '10:00–10:30', '10:30–11:00']
const instructors = ['Jordan Lee', 'Maya Patel', 'Riley Carter']
const given = 'Avery Ben Clara Darcy Elena Finn Gia Henry Izzy Jacob Kaleb Liv Mateo Nia Owen Priya Quinn Ruby Sam Theo Uma Vicente Will Yara Zoe'.split(' ')
const family = 'Chen Ali Khan Reyes Brooks Wong James Shah Martin Nguyen Li Clarke Grant Dubois Scott Kim Patel Park Green Hill'.split(' ')
const levels = ['1', '3', '2A', '4', '1', '5', '3', '2A', '6', '5', '4', '1']
const skills = {
  '1': ['8a', '6b', '9a', '5'], '2A': ['2', '6a', '8-front-crawl', '8-back-crawl'],
  '3': ['1', '3', '4', '5'], '4': ['1', '2', '3', '5'],
  '5': ['4', '7', '8-front-crawl', '8-back-crawl'], '6': ['1', '2', '3', '5'],
}
const criteria = Object.entries(curriculum.criteria)
function skillSet(level) {
  return skills[level].map(n => {
    const key = 'Splash' + level + ':' + n
    return {
      name: curriculum.skills[key],
      criteria: criteria.filter(([id]) => id.startsWith(key + ':')).map(([, text]) => text),
    }
  })
}

// The register, review and coverage views all read the same fictional records.
export function sample() {
  return levels.map((level, i) => {
    const id = 'c' + i
    const targets = skillSet(level)
    const students = Array.from({length: 6 + (i + 2) % 5}, (_, j) => {
      const n = i * 11 + j
      const conflict = (i === 0 || i === 4 || i === 8) && j === 2
      const outcome = conflict || n % 3 === 0 ? 'Pending' : n % 4 === 1 ? 'Pass' : 'Continue'
      const attendance = days.map((_, d) => {
        if (d > today || (d === today && (j < [3, 0, 4, 1, 2, 0, 5, 6, 0, 3, 8, 9][i])) ||
          (d === 2 && i === 1) || (d === 3 && n % 21 === 6)) return 'unmarked'
        return (n + d * 3) % 7 === 2 ? 'absent' : 'present'
      })
      return {
        id: id + 's' + j, name: given[n % given.length] + ' ' + family[(n * 7 + i) % family.length],
        attendance, conflict, outcome, seconds: 16 + (n * 7) % 21,
        skills: targets.map((skill, k) => ({
          ...skill, score: outcome === 'Pass' ? 3 : k === 0 && conflict ? 2 : [3, 2, 3, 1, 0][(n + k) % 5],
        })),
      }
    })
    return {id, instructor: instructors[i % 3], code: String(3041 + i), time: times[Math.floor(i / 3)], level: 'Splash ' + level, students}
  })
}
