import curriculum from '../../src/workflows/swimming/curriculum/results/curriculum.json'
import { levelSkills, skillCriteria, reportCardMarks } from '../../src/workflows/swimming/report-cards/reportCards'
import {
  attemptSucceeds, findOddities, planOddityFix, TIMED_SKILLS,
} from '../../src/features/results/assessment/oddities'

const version = curriculum.version
export const dates = ['2026-01-10','2026-01-17','2026-01-24','2026-01-31','2026-02-07','2026-02-14','2026-02-21','2026-02-28']
const times = ['9:00–9:30','9:30–10:00','10:00–10:30','10:30–11:00']
const teachers = ['Jordan Lee', 'Maya Patel', 'Riley Carter']
const levels = ['LittleSplash3', 'Splash1', 'LittleSplash2', 'Splash2A', 'LittleSplash3', 'Splash1',
  'LittleSplash2', 'Splash2A', 'Splash5', 'LittleSplash3', 'Splash4', 'Splash1']
const given = 'Avery Ben Clara Darcy Elena Finn Gia Henry Izzy Jacob Kaleb Liv Mateo Nia Owen Priya Quinn Ruby Sam Theo Uma Vicente Will Yara Zoe'.split(' ')
const family = 'Chen Ali Khan Reyes Brooks Wong James Shah Martin Nguyen Li Clarke Grant Dubois Scott Kim Patel Park Green Hill'.split(' ')

// Vary the underlying attempts, then let the real report card rules determine
// which differences are visible. All other swimmers remain available in lookup.
const exceptions = {
  '0-0': ['11:3'], '0-2': ['10:3','11:2'], '0-3': ['11:3'],
  '1-1': ['4:1'], '1-3': ['7-front-to-back:3'],
  '2-2': ['7a:1'], '2-4': ['7b:1'],
  '3-4': ['6b:1'], '3-0': ['8-front-crawl:3'], '4-1': ['10:3'], '4-3': ['11:2'],
  '5-2': ['5:1'], '6-0': ['7b:1'], '8-2': ['9:1','9:3'],
  '9-0': ['11:3'], '11-1': ['4:1'],
}
const context = {
  sessionId:'winter', datasetId:'sample', curriculumVersion:version, lessonDates:dates,
  now:() => '2026-02-28T15:30:00Z', newId:() => crypto.randomUUID(),
}
function attempts(person, gaps, short) {
  const { levelId, classId, enrollmentId } = person
  return levelSkills(levelId).flatMap(skillId => {
    const datesForSkill = short && skillId === 'LittleSplash3:10' ? dates.slice(5,7) : dates.slice(5)
    return datesForSkill.map((lessonDate,i) => {
      const results = skillCriteria(skillId).map(subskillId => ({
        subskillId,
        status: i === 2 && gaps.includes(subskillId.slice(levelId.length + 1)) ? 'not_yet' : 'successful',
      }))
      const stamp = lessonDate + 'T14:00:00Z'
      const payload = { skillId, results, createdAt:stamp, submittedAt:stamp }
      if (TIMED_SKILLS.has(skillId)) {
        payload.timed = {lapsCompleted:4, lapsRequired:4, elapsedMs:TIMED_SKILLS.get(skillId) - 500}
      }
      return {
        classId, enrollmentId, curriculumVersion:version, kind:'attempt', action:'upsert',
        revision:1, baseRevision:0, deleted:false, recordId:[enrollmentId,skillId,i].join('/'),
        lessonDate, payload, updatedAt:stamp, success:attemptSucceeds(payload),
      }
    })
  })
}

function evaluate(person, records) {
  const {classId, enrollmentId} = person
  const oddities = findOddities(records, {classId, enrollmentId, curriculumVersion:version})
  return {...person, records, oddities}
}

export function makeSession() {
  return levels.flatMap((levelId,i) => Array.from({length:6}, (_,j) => {
    const n = i*6 + j
    const person = {
      enrollmentId:i+'-'+j, classId:'class-'+i, code:String(3041+i),
      name:given[n%given.length]+' '+family[(n*7+i)%family.length],
      levelId, level:levelId.replace('LittleSplash','Little Splash ').replace(/^Splash/,'Splash '),
      instructor:teachers[i%3], time:times[Math.floor(i/3)],
      attendance:dates.map((_,d) => d < 5 && (d+n)%7 === 2 ? 'Absent' : 'Present'),
    }
    const gaps = exceptions[person.enrollmentId] ?? []
    return evaluate(person, attempts(person, gaps, person.enrollmentId === '4-1'))
  }))
}

export function casesFor({people,ignored}) {
  return people.flatMap(person => person.oddities.map(o => ({
    ...person, ...o, level:person.level, oddity:o, ignored:ignored.includes(o.id),
  })))
}

export function plan(item, direction) {
  return planOddityFix(item.oddity, item.records, direction, context)
}

export function correct(person, operations) {
  const next = new Map(person.records.map(r => [r.recordId,r]))
  for (const op of operations) {
    next.set(op.recordId, {...op, revision:op.baseRevision+1, deleted:op.action === 'delete',
      updatedAt:context.now(), success:attemptSucceeds(op.payload)})
  }
  return evaluate(person, [...next.values()])
}

export function progress(person) {
  const marks = reportCardMarks(person.records, person.levelId, version)
  return levelSkills(person.levelId).map(id => ({
    id, name:curriculum.skills[id], complete:marks.completeSkills.has(id),
    criteria:skillCriteria(id).map(k => ({label:curriculum.criteria[k], ticked:marks.ticked.has(k)})),
  }))
}
