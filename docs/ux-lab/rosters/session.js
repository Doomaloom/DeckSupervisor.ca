// All names and classes in the design study are fictional.
export const instructors = ['Maya Patel', 'Jordan Lee', 'Riley Carter', 'Sam Rivera']
export const levels = ['Preschool 1', 'Preschool 2', 'Preschool 3', 'Swimmer 1', 'Swimmer 2', 'Swimmer 3', 'Swimmer 4', 'Swimmer 5', 'Swimmer 6']
const schedule = [
  [4, 0, 3, 6], [3, 5, 4, 1], [6, 2, 5, 3],
  [5, 4, 1, 7], [2, 6, 8, 4], [0, 3, 7, 5],
]
const times = ['9:00 AM', '9:30 AM', '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM', '12:00 PM']
const given = 'Alex Ella Theo Noah Avery Chloe Amir Clara Owen Felix Priya James Sofia Elliot Ruby Mia Zoe Mateo Jack Ethan Leo Aria Jacob Olivia Ben Rowan Lucy Nico Eva Ada Juno Max'.split(' ')
const family = 'Chen Murphy Singh Kim Brooks Wong Santos Martin Ali Wilson Park Roy Torres Li Brown Khan Bell Cooper Grant Taylor Reid Baker Hill Nguyen Stone Shah Dubois'.split(' ')

export function createSession() {
  let next = 0
  return schedule.flatMap((slot, t) => slot.map((levelIndex, i) => {
    const n = t * instructors.length + i
    const privateLesson = n === 0 || n === 9
    const booked = privateLesson ? 1 : 4 + (n * 7 + 2) % 5
    const level = levels[levelIndex]
    const wait = privateLesson ? 0 : n % 5 === 0 ? 1 : n % 7 === 0 ? 2 : 0
    const students = Array.from({ length: booked + wait }, (_, j) => {
      const id = next++
      const name = given[id % given.length] + ' ' + family[(id * 11) % family.length]
      const individual = n % 3 === 0 && j === 2
      return { id: `booked-${id}`, name, level: individual ? levels[levelIndex + 1] ?? levels[levelIndex - 1] : level, waitlist: j >= booked }
    })
    return { code: String(3041 + n), instructor: instructors[i], time: times[t], end: times[t + 1],
      level, students,
      registered: privateLesson ? 'Private Lesson' : level,
      get title() { return privateLesson ? this.registered : this.level },
    }
  }))
}
