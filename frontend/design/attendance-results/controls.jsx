import { createContext, useContext } from 'react'
import { CheckIcon, XMarkIcon, ChevronRightIcon, ExclamationTriangleIcon } from '@heroicons/react/20/solid'
import { days, today } from './data'

export const Model = createContext(null)

export function ClassPicker() {
  const { classes, current, choose } = useContext(Model)
  return <label className="field choose-class">Class
    <select value={current.id} onChange={e => choose(e.target.value)}>
      {classes.map(c => <option key={c.id} value={c.id}>{c.time} · {c.level} · {c.instructor} · #{c.code}</option>)}
    </select>
  </label>
}

export function DatePicker() {
  const { day, setDay } = useContext(Model)
  return <label className="field">Lesson date
    <select value={day} onChange={e => setDay(+e.target.value)}>
      {days.slice(0, today+1).map((d,i) => <option key={d} value={i}>{d}{i === today ? ' · Today' : ''}</option>)}
    </select>
  </label>
}

export function Mark({student, date}) {
  const { day, mark } = useContext(Model)
  const index = date ?? day
  const status = student.attendance[index]
  return <div className="mark-pair" role="group" aria-label={student.name + ' · ' + days[index]}>
    {['present', 'absent'].map(value => {
      const Icon = value === 'present' ? CheckIcon : XMarkIcon
      const selected = value === status
      return <button key={value} data-mark={value} aria-pressed={selected} disabled={index > today}
        onClick={() => mark(student.id, index, selected ? 'unmarked' : value)}>
        <Icon width={16} aria-hidden/>{value === 'present' ? 'Present' : 'Absent'}
      </button>
    })}
  </div>
}

export function ResultButton({student}) {
  const { review } = useContext(Model)
  const count = student.skills.filter(s => s.score === 3).length
  return <button className="result-link" data-conflict={student.conflict} data-review={student.id} onClick={() => review(student.id)}>
    {student.conflict ? <><ExclamationTriangleIcon width={16}/>Review conflict</> : <>Results · {count}/4<ChevronRightIcon width={16}/></>}
  </button>
}
