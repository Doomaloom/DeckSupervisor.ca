import React, { useState } from 'react'
import './cards.css'

function Summary({ students, day, results }) {
  const count = test => students.filter(test).length
  if (results) {
    const conflicts = count(s => s.conflict)
    const outcomes = ['Pass', 'Continue', 'Pending'].map(outcome =>
      count(s => !s.conflict && s.outcome === outcome) + ' ' + outcome.toLowerCase())
    return <span>{outcomes.join(' · ')}{conflicts > 0 &&
      <strong className="cards-conflict"> · {conflicts} {conflicts === 1 ? 'conflict' : 'conflicts'}</strong>}</span>
  }
  return <span>{['present', 'absent', 'unmarked'].map(status =>
    count(s => s.attendance[day] === status) + ' ' + status).join(' · ')}</span>
}

export default function Concept({ classes, day, fill, role, Mark, DatePicker, ResultButton }) {
  const [results, setResults] = useState(false)
  const [teacher, setTeacher] = useState('')
  const [time, setTime] = useState('')
  const teachers = [...new Set(classes.map(c => c.instructor))]
  const instructor = role === 'Supervisor' && teachers.includes(teacher) ? teacher : ''
  const rosters = classes.filter(c => !instructor || c.instructor === instructor)
  const times = [...new Set(rosters.map(c => c.time))]
  const slot = times.includes(time) ? time : ''
  const visible = rosters.filter(c => !slot || c.time === slot)
  return <div className="cards-view">
    <div className="panel">
      <div className="cards-tabs" role="group" aria-label="Roster view">
        <button aria-pressed={!results} onClick={() => setResults(false)}>Attendance</button>
        <button aria-pressed={results} onClick={() => setResults(true)}>Submitted results</button>
      </div>
      <div className="cards-filters">
        {!results && <DatePicker />}
        {role === 'Supervisor' && <label className="field">Instructor
          <select value={instructor} onChange={e => setTeacher(e.target.value)}>
            <option value="">All instructors</option>
            {teachers.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>}
        <label className="field">Time
          <select value={slot} onChange={e => setTime(e.target.value)}>
            <option value="">All times</option>
            {times.map(t => <option key={t}>{t}</option>)}
          </select>
        </label>
      </div>
    </div>
    {visible.map(c => {
      const remaining = c.students.some(s => s.attendance[day] === 'unmarked')
      return <section className="panel" key={c.id} data-class={c.code}>
        <div className="cards-heading">
          <div>
            <h2>{c.level} · {c.time}</h2>
            <div className="muted">{c.instructor} · #{c.code} · {c.students.length} swimmers</div>
          </div>
          <div className="cards-tally">
            <Summary students={c.students} day={day} results={results} />
            {!results && (day > 4 ? <span>Upcoming lesson</span> :
              remaining ? <button className="demo-btn" onClick={() => fill(c.id, day)}>Mark remaining present</button>
                : <strong className="cards-complete">Attendance complete</strong>)}
          </div>
        </div>
        {c.students.map(s => <div className="cards-swimmer" key={s.id} role="group" aria-label={s.name}>
          <div className="cards-name">{s.name}
            {results && <span className="muted">{s.skills.filter(skill => skill.score === 3).length} of {s.skills.length} skills at 3/3</span>}
          </div>
          <div className="cards-action">
            {results ? <span className={s.conflict ? 'cards-conflict' : s.outcome === 'Pass' ? 'cards-complete' : ''}>
              {s.conflict ? 'Conflicting results' : s.outcome}
            </span> : <Mark student={s} date={day} />}
          </div>
          <div className="cards-review"><ResultButton student={s} /></div>
        </div>)}
      </section>
    })}
  </div>
}
