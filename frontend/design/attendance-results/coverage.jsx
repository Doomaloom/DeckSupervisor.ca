import { useState, useRef, useLayoutEffect } from 'react'
import { today } from './data'
import './coverage.css'

const missing = (c, d) => c.students.filter(s => s.attendance[d] === 'unmarked').length

export default function Concept({ classes, current, choose, days, day, setDay, fill, small, Mark, DatePicker, ResultButton }) {
  const [only, setOnly] = useState(false)
  const [order, setOrder] = useState(null)
  const heading = useRef(null)
  useLayoutEffect(() => {
    if (order) heading.current?.focus()
  }, [order])
  const dates = small ? [day] : days.map((_, i) => i)
  const slots = classes.flatMap(c => days.slice(0, today + 1).map((_, d) => ({ c, d, count: missing(c, d) })))
  const index = slots.findIndex(({ c, d }) => c.id === current.id && d === day)
  const next = [...slots.slice(index + 1), ...slots.slice(0, index)].find(slot => slot.count)
  const rows = classes.filter(c => !only || dates.some(d => d <= today && missing(c, d)))
  const open = (c, d, results = false) => {
    choose(c.id)
    setDay(d)
    // Keep rows stationary during edits, even after a gap is filled.
    const priority = s => results ? (s.conflict ? 0 : s.outcome === 'Pending' ? 1 : 2)
      : (s.attendance[d] === 'unmarked' ? 0 : 1)
    setOrder([...c.students].sort((a, b) => priority(a) - priority(b)).map(s => s.id))
  }

  if (order) {
    const count = missing(current, day)
    const roster = [...current.students].sort((a,b) => order.indexOf(a.id) - order.indexOf(b.id))
    return <section className="coverage-view panel">
      <div className="row cv-bar">
        <button className="link-btn" onClick={() => setOrder(null)}>← Back to overview</button>
        <button className="demo-btn" disabled={!next} onClick={() => open(next.c, next.d)}>Next attendance gap →</button>
      </div>
      <div className="row cv-bar">
        <div>
          <h2 tabIndex={-1} ref={heading}>{current.level} · #{current.code} · {days[day]}</h2>
          <div className="muted">{current.time} · {current.instructor}</div>
        </div>
        <DatePicker/>
      </div>
      <div className="row cv-bar cv-summary">
        <strong>{count ? count + ' unmarked' : '✓ Attendance complete'}</strong>
        {count > 0 && <button className="demo-btn primary" onClick={() => fill(current.id, day)}>Mark remaining present</button>}
      </div>
      {roster.map(s => <div key={s.id} className="cv-swimmer">
        <div><strong>{s.name}</strong>
          {s.attendance[day] === 'unmarked' && <span className="cv-flag">Unmarked</span>}
        </div>
        <Mark student={s} date={day}/>
        <div className="row"><span className="muted">{s.outcome}</span><ResultButton student={s}/></div>
      </div>)}
    </section>
  }

  return <section className="coverage-view panel">
    <div className="row cv-bar">
      <div><h2>Class coverage</h2><div className="muted">Attendance marked · Results decided</div></div>
      {small && <DatePicker/>}
      <label className="row"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)}/>Attendance gaps only</label>
    </div>
    <table>
      <thead><tr><th scope="col">Class</th>
        {dates.map(d => <th key={d} scope="col">{days[d]}{d === today && <small>Today</small>}</th>)}
        <th scope="col">Results</th>
      </tr></thead>
      <tbody>{rows.map(c => {
        const total = c.students.length
        const decided = c.students.filter(s => !s.conflict && s.outcome !== 'Pending').length
        const conflicts = c.students.filter(s => s.conflict).length
        return <tr key={c.id}>
          <th scope="row">{c.level} #{c.code}<small>{c.time} · {c.instructor}</small></th>
          {dates.map(d => {
            const left = missing(c, d)
            return <td key={d}>{d > today ? <span className="cv-future">Future</span> :
              <button className={left ? 'cv-gap' : 'cv-done'} onClick={() => open(c, d)}
                aria-label={c.level + ' #' + c.code + ', ' + days[d] + ', ' + left + ' unmarked of ' + total}>
                {total-left}/{total}<small>{left ? left + ' left' : '✓'}</small>
              </button>}</td>
          })}
          <td><button className={conflicts ? 'cv-conflict' : 'cv-results'} onClick={() => open(c, day, true)}>
            {decided}/{total}<small>{conflicts ? conflicts + (conflicts === 1 ? ' conflict' : ' conflicts') : 'Review'}</small>
          </button></td>
        </tr>
      })}</tbody>
    </table>
    {!rows.length && <p className="cv-bar">✓ All attendance marked {small && 'for ' + days[day]}</p>}
  </section>
}
