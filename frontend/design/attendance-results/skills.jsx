import { useState } from 'react'
import './skills.css'

export default function Concept({ current, day, days, fill, Mark, DatePicker, ClassPicker, ResultButton }) {
  const [station, setStation] = useState(0)
  const [filter, setFilter] = useState('All')
  const { students } = current
  const skills = students[0].skills
  const selected = skills[station]
  const groups = {
    All: students,
    Present: students.filter(s => s.attendance[day] === 'present'),
    'Needs practice': students.filter(s => s.skills[station].score < 3),
  }
  const remaining = students.filter(s => s.attendance[day] === 'unmarked').length

  return <div className="skills-view">
    <div className="panel skills-picker">
      <ClassPicker/>
      <DatePicker/>
      <button className="demo-btn" disabled={!remaining || day > 4}
        onClick={() => fill(current.id, day)}>Mark remaining present ({remaining})</button>
    </div>
    <section className="panel skills-stations">
      <h2>Skill stations</h2>
      <div className="skills-choices" role="group" aria-label="Skill stations">
        {skills.map((skill, i) => <button key={skill.name} aria-pressed={station === i}
          onClick={() => setStation(i)}>
          <span>Station {i + 1}</span>{skill.name}
        </button>)}
      </div>
      <details>
        <summary>Assessment criteria ({selected.criteria.length})</summary>
        <ul>{selected.criteria.map((text, i) => <li key={i}>{text}</li>)}</ul>
      </details>
    </section>
    <section className="panel skills-register">
      <div className="skills-toolbar">
        <div>
          <h2>Successful attempts</h2>
          <span className="muted">Session results · Under 3 of 3 needs practice</span>
        </div>
        <div className="skills-filters" role="group" aria-label="Filter swimmers">
          {Object.entries(groups).map(([label, list]) => <button key={label}
            aria-pressed={filter === label} onClick={() => setFilter(label)}>
            {label} ({list.length})
          </button>)}
        </div>
      </div>
      <div className="skills-line skills-labels" aria-hidden="true">
        <span>Swimmer</span><span>Attempts</span><span>Attendance · {days[day]}</span><span>Results</span>
      </div>
      {groups[filter].map(s => {
        const score = s.skills[station].score
        return <div key={s.id} className="skills-line" role="group" aria-label={s.name}>
          <strong>{s.name}</strong>
          <div className="skills-score" data-complete={score === 3}>
            {[1,2,3].map(n => <i key={n} aria-hidden="true" data-filled={score >= n}/>)}
            {score}/3
          </div>
          <Mark student={s} date={day}/>
          <ResultButton student={s}/>
        </div>
      })}
      {!groups[filter].length && <p className="skills-empty" role="status">
        {filter === 'Present' ? 'No swimmers marked present on ' + days[day] + '.' : 'All swimmers completed 3 of 3 attempts.'}
      </p>}
    </section>
  </div>
}
