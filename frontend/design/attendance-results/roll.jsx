import React, { useState } from 'react'
import { CheckIcon, XMarkIcon, ForwardIcon } from '@heroicons/react/24/outline'
import './roll.css'

export default function Concept({ current, day, ClassPicker, DatePicker, ...props }) {
  return <div className="roll-view">
    <div className="roll-filters"><ClassPicker /><DatePicker /></div>
    <Roll key={current.id + '-' + day} current={current} day={day} {...props} />
  </div>
}

function Roll({ current, day, days, mark, ResultButton, small }) {
  const roster = current.students
  const remaining = roster.filter(s => s.attendance[day] === 'unmarked')
  const present = roster.filter(s => s.attendance[day] === 'present').length
  const conflicts = roster.filter(s => s.conflict)
  const [queue, setQueue] = useState(() => remaining.map(s => s.id))
  const active = roster.find(s => s.id === queue[0])
  const future = day > 4

  function jump(id) {
    setQueue([id, ...remaining.map(s => s.id).filter(other => other !== id)])
    if (small) document.getElementById('roll-card')?.scrollIntoView({block: 'nearest'})
  }

  function advance(status) {
    if (status) mark(active.id, day, status)
    setQueue(queue.slice(1))
  }

  return <div className={'roll-layout' + (small ? ' roll-mobile' : '')}>
    <section className="panel roll-card" id="roll-card">
      <div className="row roll-between">
        <h2>{active && !future ? 'Roll call' : 'Review'} · {days[day]}</h2>
        <span className="muted">{remaining.length} remaining</span>
      </div>
      <progress aria-label="Attendance recorded" max={roster.length} value={roster.length - remaining.length} />
      <div className="roll-summary">{present} present · {roster.length - remaining.length - present} absent</div>
      {future ? <p>Attendance opens on {days[day]}.</p> : active ? <>
        <div className="roll-person" aria-live="polite">
          <span className="muted">Swimmer {roster.indexOf(active) + 1} of {roster.length}</span>
          <h3>{active.name}</h3>
          <ResultButton student={active} />
        </div>
        <div className="roll-actions">
          {['present','absent'].map((status, i) => {
            const Icon = i ? XMarkIcon : CheckIcon
            return <button key={status} data-mark={status} aria-pressed={active.attendance[day] === status}
              onClick={() => advance(status)}><Icon aria-hidden="true" />{i ? 'Absent' : 'Present'}</button>
          })}
          <button onClick={() => advance()}><ForwardIcon aria-hidden="true" />Skip</button>
        </div>
        <div className="row roll-between roll-footer">
          <button className="link-btn" onClick={() => setQueue([])}>Review class</button>
          {active.attendance[day] !== 'unmarked' && <button className="link-btn"
            onClick={() => mark(active.id, day, 'unmarked')}>Clear mark</button>}
        </div>
      </> : <div aria-live="polite" className="roll-review">
        <h3>{remaining.length ? 'Still unmarked' : 'Attendance complete'}</h3>
        {remaining.map(s => <button className="demo-btn" key={s.id} onClick={() => jump(s.id)}>{s.name}</button>)}
        <h3>Result conflicts ({conflicts.length})</h3>
        {conflicts.map(s => <div className="row roll-between" key={s.id}>{s.name}<ResultButton student={s} /></div>)}
      </div>}
    </section>
    <section className="panel roll-list">
      <div className="row roll-between"><h2>Roster ({roster.length})</h2><span className="muted">{current.level} · {current.code}</span></div>
      {roster.map(s => <div key={s.id} className={'roll-line' + (active === s && !future ? ' roll-current' : '')}>
        <button className="roll-name" disabled={future} onClick={() => jump(s.id)} aria-current={active === s}>
          {s.name}<span className={'roll-' + s.attendance[day]}>{s.attendance[day]}</span>
        </button>
        <ResultButton student={s} />
      </div>)}
    </section>
  </div>
}
