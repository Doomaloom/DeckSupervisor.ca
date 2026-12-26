import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { XMarkIcon } from '@heroicons/react/24/outline'
import { dates, plan, progress, correct } from './session'

const shortDate = iso => new Date(iso + 'T12:00:00').toLocaleDateString('en-CA',{month:'short',day:'numeric'})

function Dialog({title, subtitle, close, buttons, children}) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  },[])
  return <dialog ref={ref} className="result-dialog" aria-labelledby="dialog-title" onCancel={close}>
    <form onSubmit={e => e.preventDefault()}>
      <header className="row">
        <div><h2 id="dialog-title">{title}</h2><p className="muted">{subtitle}</p></div>
        <button type="button" aria-label="Close" onClick={close}><XMarkIcon width={22}/></button>
      </header>
      <div className="review-body">{children}</div>
      {buttons && <footer className="row">{buttons}</footer>}
    </form>
  </dialog>
}

export function Preview({item, direction, close, apply}) {
  const proposal = useMemo(() => plan(item,direction), [item,direction])
  const check = direction === 'tick'
  const affected = item.criteria.filter(c => c.ticked !== check)
  return <Dialog title={check ? 'Tick everywhere' : 'Untick everywhere'}
    subtitle={item.name + ' · ' + item.level + ' · #' + item.code} close={close}
    buttons={<>
      <button className="demo-btn" onClick={close}>Cancel</button>
      <button className="demo-btn primary" disabled={!proposal.possible}
        onClick={() => apply(item,proposal.operations)}>Apply correction</button>
    </>}>
    <section>
      <h3>{item.label}</h3>
      <p>Only {item.name}’s report card will change.</p>
    </section>
    {affected.map(c => <div className="change" key={c.criterionId}>
      <strong>{c.skillName}</strong>
      <p>{c.ticked ? 'Ticked → Blank' : 'Blank → Ticked'}</p>
    </div>)}
    {proposal.operations.length > 0 && <section>
      <h3>Attempt changes</h3>
      <ul className="changes">{proposal.operations.map(op => <li key={op.recordId}>
        {op.baseRevision ? 'Update an existing attempt' : 'Add a supervisor attempt'} · {shortDate(op.lessonDate)}
      </li>)}</ul>
    </section>}
    {proposal.warnings.map(w => <p className="conflict" key={w}>{w}</p>)}
    {proposal.possible && <Consequences item={item} operations={proposal.operations}/>}
  </Dialog>
}

function Consequences({item, operations}) {
  const after = progress(correct(item,operations))
  return item.skills.filter(s => !s.complete && after.find(a => a.id === s.skillId)?.complete)
    .map(s => <p className="completion" key={s.skillId}>{s.skillName} will now count as complete.</p>)
}

export function Lookup({people, initial, close}) {
  const [id, select] = useState(initial ?? people[0].enrollmentId)
  const [query, setQuery] = useState('')
  const matches = people.filter(p => [p.name,p.instructor,p.level,p.code].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const person = matches.find(p => p.enrollmentId === id) ?? matches[0]
  const skills = useMemo(() => person ? progress(person) : [], [person])
  return <Dialog title="Attendance and skills" subtitle="Cedar Pool · Winter 2026" close={close}>
    <div className="lookup">
      <input type="search" aria-label="Find a swimmer or class" placeholder="Find a swimmer or class"
        value={query} onChange={e => setQuery(e.target.value)}/>
      {person && <select aria-label="Swimmer" value={person.enrollmentId} onChange={e => select(e.target.value)}>
        {matches.map(p => <option value={p.enrollmentId} key={p.enrollmentId}>{p.name} · {p.level} · #{p.code}</option>)}
      </select>}
    </div>
    {!person ? <p>No swimmers match your search.</p> : <>
      <section>
        <h3>{person.name} · {person.level}</h3>
        <p className="muted">{person.instructor} · {person.time} · #{person.code}</p>
        <div className="history">{person.attendance.map((status,i) =>
          <div key={i}><span>{shortDate(dates[i])}</span><b className={status.toLowerCase()}>{status}</b></div>)}</div>
      </section>
      <section key={person.enrollmentId}>
        <h3>Skill progress</h3>
        {skills.map(s => <details key={s.id} className="skill-list">
          <summary>{s.name} · {s.complete ? 'Complete' : 'In progress'}</summary>
          {s.criteria.map((c,i) => <div key={i}><span>{c.label}</span><b>{c.ticked ? 'Ticked' : 'Blank'}</b></div>)}
        </details>)}
      </section>
    </>}
  </Dialog>
}
