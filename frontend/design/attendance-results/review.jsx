import { useLayoutEffect, useRef, useState } from 'react'
import { XMarkIcon } from '@heroicons/react/24/outline'
import { days, today } from './data'

export function Review({student, course, role, close, save}) {
  const panel = useRef(null)
  const [draft, setDraft] = useState(student)
  const [decision, setDecision] = useState('')
  const readonly = student.conflict && role === 'Instructor'
  const recent = student.attendance.slice(0, today + 1)
  const canSubmit = !readonly && (student.conflict ? decision : draft !== student)
  useLayoutEffect(() => {
    const dialog = panel.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  function changeScore(index, score) {
    setDraft(d => ({...d, skills: d.skills.map((s,i) => i === index ? {...s, score} : s)}))
  }
  function submit(e) {
    e.preventDefault()
    if (!canSubmit) return
    save({...draft, conflict:false})
    close()
  }
  return <dialog className="result-dialog" ref={panel} aria-labelledby="review-title" onCancel={close}>
    <form onSubmit={submit}>
      <header className="row">
        <div>
          <h2 id="review-title">{student.name}</h2>
          <p className="muted">{course.level} · #{course.code} · {course.instructor}</p>
        </div>
        <button type="button" aria-label="Close results" onClick={close}><XMarkIcon width={22}/></button>
      </header>
      <div className="review-body">
        <section>
          <h3>Attendance</h3>
          <div className="history">{recent.map((status,i) => <div key={i}>
            <span>{days[i]}</span><b className={status}>{status}</b>
          </div>)}</div>
        </section>
        {student.conflict && <section className="conflict">
          <h3>Conflicting marks · {student.skills[0].name}</h3>
          {readonly ? <p>A supervisor needs to review these two submissions.</p> :
            <p>Choose which mark to keep for this skill.</p>}
          {['Current record', 'Tablet submission'].map((label,i) =>
            <label key={label}><input type="radio" name="source" value={label} checked={decision === label}
              disabled={readonly} onChange={() => {setDecision(label); changeScore(0, i ? 3 : 2)}}/>
              {label} · {i ? 3 : 2}/3</label>)}
        </section>}
        <fieldset disabled={readonly}>
          <legend>Submitted results</legend>
          <p className="muted">Successful attempts out of three. Expand a skill to see its criteria.</p>
          {draft.skills.map((skill,i) => <div className="review-skill" key={skill.name}>
            <details>
              <summary>{skill.name}</summary>
              <ul>{skill.criteria.map((text,index) => <li key={index}>{text}</li>)}</ul>
            </details>
            <select aria-label={'Successful attempts for ' + skill.name} value={skill.score}
              disabled={student.conflict && i === 0} onChange={e => changeScore(i,+e.target.value)}>
              {[0,1,2,3].map(n => <option key={n} value={n}>{n}/3</option>)}
            </select>
          </div>)}
          <div className="review-fields">
            <label className="field">Time (seconds)
              <input type="number" min="1" max="3600" required value={draft.seconds}
                onChange={e => setDraft({...draft, seconds:e.target.value})}/>
            </label>
            <label className="field">Outcome
              <select value={draft.outcome} onChange={e => setDraft({...draft, outcome:e.target.value})}>
                <option>Pending</option><option>Pass</option><option>Continue</option>
              </select>
            </label>
          </div>
        </fieldset>
      </div>
      <footer className="row">
        <button type="button" className="demo-btn" onClick={close}>{readonly ? 'Close' : 'Cancel'}</button>
        {!readonly && <button className="demo-btn primary" disabled={!canSubmit}>
          {student.conflict ? 'Resolve conflict' : 'Save changes'}
        </button>}
      </footer>
    </form>
  </dialog>
}
