import React, { useEffect, useRef, useState } from 'react'
import { CheckIcon, XMarkIcon, MinusIcon, LockClosedIcon, ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'
import './register.css'

const next = { unmarked: 'present', present: 'absent', absent: 'unmarked' }
const icons = { present: CheckIcon, absent: XMarkIcon, unmarked: MinusIcon }

export default function Register({ current, days, day, setDay, mark, fill, review, ClassPicker, ResultButton }) {
  const sheet = useRef(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(sheet.current)
    return () => observer.disconnect()
  }, [])

  const compact = width < 660
  const count = Math.min(days.length, Math.max(1, Math.floor((width - (compact ? 136 : 350)) / 55)))
  const start = Math.max(0, Math.min(day - Math.floor(count / 2), days.length - count))
  const dates = days.slice(start, start + count).map((_, index) => start + index)
  const totals = { present: 0, absent: 0, unmarked: 0 }
  for (const swimmer of current.students) totals[swimmer.attendance[day]]++

  return <section className="register-view panel" ref={sheet}>
    <div className="register-toolbar row">
      <ClassPicker />
      <div className="register-date">
        <button className="demo-btn" aria-label="Previous lesson" disabled={!day} onClick={() => setDay(day - 1)}><ChevronLeftIcon /></button>
        <strong aria-live="polite">{days[day]}{day === 4 && ' · Today'}</strong>
        <button className="demo-btn" aria-label="Next lesson" disabled={day >= 4} onClick={() => setDay(day + 1)}><ChevronRightIcon /></button>
      </div>
    </div>
    <div className="register-summary row">
      <div className="row" aria-live="polite">
        {Object.entries(totals).map(([status, total]) => {
          const Icon = icons[status]
          return <span key={status} className={'register-' + status}><Icon />{total} {status}</span>
        })}
      </div>
      <button className="demo-btn" disabled={!totals.unmarked || day > 4} onClick={() => fill(current.id, day)}>
        Mark remaining present
      </button>
    </div>
    <p className="muted register-help" id="register-help">Select a cell to cycle through present, absent and unmarked. Future dates are locked.</p>
    <div className="register-grid">
      <table aria-label={current.level + ' attendance'} aria-describedby="register-help">
        <thead><tr>
          <th scope="col">Swimmer ({current.students.length})</th>
          {dates.map(date => <th key={date} scope="col" className="register-column" data-selected={day === date}>
            <button disabled={date > 4} aria-pressed={day === date} aria-label={days[date] + (date > 4 ? ' future lesson' : '')} onClick={() => setDay(date)}>
              {days[date].split(' ').map(part => <span key={part}>{part}</span>)}
            </button>
          </th>)}
          {!compact && <th scope="col" className="register-results">Results</th>}
        </tr></thead>
        <tbody>{current.students.map(student => <tr key={student.id}>
          <th scope="row">{student.name}
            {compact && <button className="link-btn register-review" data-review={student.id} onClick={() => review(student.id)}>
              {student.conflict ? 'Review conflict' : 'Results · ' + student.outcome}
            </button>}
          </th>
          {dates.map(date => {
            const status = student.attendance[date]
            const future = date > 4
            const Icon = future ? LockClosedIcon : icons[status]
            const label = [student.name, days[date], future ? 'Future lesson' : status + '. Mark ' + next[status]].join(', ')
            return <td key={date} data-selected={day === date}>
              <button disabled={future} aria-label={label} title={label} className={'register-' + status} data-mark={next[status]}
                onClick={() => { setDay(date); mark(student.id, date, next[status]) }}>
                <Icon />
              </button>
            </td>
          })}
          {!compact && <td className="register-results"><ResultButton student={student} /></td>}
        </tr>)}</tbody>
      </table>
    </div>
  </section>
}
