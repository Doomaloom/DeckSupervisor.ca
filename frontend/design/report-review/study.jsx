import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { CheckIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import '../../src/styles/index.css'
import '../attendance-results/study.css'
import './study.css'
import { Shell } from '../attendance-results/shell'
import { casesFor, makeSession, correct, plan } from './session'
import { Preview, Lookup } from './details'

const narrow = matchMedia('(max-width: 900px)')
const Tools = createContext(null)
const start = {people:makeSession(), ignored:[]}
const instructors = [...new Set(start.people.map(p => p.instructor))]
function route(variants) {
  const slug = location.hash.slice(1)
  if (slug === 'rows/class' && variants.rows) return 'rows'
  return Object.hasOwn(variants,slug) ? slug : Object.keys(variants)[0]
}

function Compare({item, skill}) {
  const criteria = skill ? skill.criteria.filter(c => c.matched) : item.criteria
  return <div className="comparison">
    {criteria.map(c => <div key={c.criterionId}>
      <span>{skill ? c.label : c.skillName}</span>
      <strong data-tick={c.ticked}><span>{c.ticked && <CheckIcon width={16}/>}</span>
        {c.ticked ? 'Ticked' : 'Blank'}</strong>
      <span className="muted">{c.successfulMarks}/{skill ? skill.attempts : c.attempts} marks</span>
    </div>)}
  </div>
}

function Actions({item, showDetails = true}) {
  const {preview,inspect,ignore,actionClass} = useContext(Tools)
  return <div className="actions row">
    {!item.ignored && <>
      <button className="demo-btn" data-fix="tick" onClick={() => preview(item,'tick')}>Tick everywhere</button>
      <button className="demo-btn" data-fix="untick" onClick={() => preview(item,'untick')}>Untick everywhere</button>
    </>}
    <button className={actionClass} data-ignore onClick={() => ignore(item)}>{item.ignored ? 'Restore' : 'Ignore'}</button>
    {showDetails && <button className={actionClass} data-inspect onClick={() => inspect(item)}>Details</button>}
  </div>
}

export function Study({variants, rowsOnly = false, studyName = "Supervisor preview"}) {
  const [active,setActive] = useState(() => route(variants))
  const [small,setSmall] = useState(narrow.matches)
  const [version,refresh] = useState(0)
  const [edits, setEdits] = useState(() => Object.fromEntries(Object.keys(variants).map(k => [k,[start]])))
  const [teacher,filter] = useState('')
  const [query,search] = useState('')
  const [ignoredOnly,toggle] = useState(false)
  const [selected,choose] = useState(null)
  const [dialog,open] = useState(null)
  const [notice,notify] = useState(null)
  const history = edits[active]
  const snapshot = history.at(-1)
  const cases = useMemo(() => casesFor(snapshot), [snapshot])
  const canSearch = !rowsOnly && active !== 'rows'
  const term = canSearch ? query.trim().toLowerCase() : ''
  const matches = cases.filter(c => (!teacher || c.instructor === teacher) &&
    (!term || [c.name,c.code,c.level,c.label,c.instructor].join(' ').toLowerCase().includes(term)))
  const items = matches.filter(c => c.ignored === ignoredOnly)
  const pending = matches.filter(c => !c.ignored)
  const current = items.find(c => c.id === selected) ?? items[0]
  const Concept = variants[active][1]
  useEffect(() => {
    const resize = () => setSmall(narrow.matches)
    const change = () => {
      const next = route(variants)
      setActive(next)
      open(null)
      if (next !== active) {
        clearFilters(rowsOnly)
        notify(null)
      }
    }
    narrow.addEventListener('change',resize)
    window.addEventListener('hashchange',change)
    return () => {
      narrow.removeEventListener('change',resize)
      window.removeEventListener('hashchange',change)
    }
  },[active,variants,rowsOnly])
  useLayoutEffect(() => {document.getElementById('main').scrollTop = 0}, [active,version])
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => notify(null), 2100)
    return () => clearTimeout(timeout)
  },[notice])

  function clearFilters(keepInstructor = false) {
    if (!keepInstructor) filter('')
    search('')
    choose(null)
    toggle(false)
  }
  function reset() {
    setEdits({...edits,[active]:[start]})
    refresh(v => v+1)
    clearFilters()
    notify(null)
  }
  function advance(item, next, message) {
    const index = items.findIndex(i => i.id === item.id)
    const reviewByStudent = active === 'swimmer' || active === 'pane'
    const sibling = reviewByStudent && items.find(i => i.enrollmentId === item.enrollmentId && i.id !== item.id)
    choose(sibling?.id ?? items[index+1]?.id ?? items[index-1]?.id)
    setEdits({...edits,[active]:[...history,{...next, previousId:item.id, wasIgnored:item.ignored}]})
    notify({message})
    if (ignoredOnly && items.length === 1) toggle(false)
  }
  function ignore(item) {
    const ignored = item.ignored ? snapshot.ignored.filter(id => id !== item.id) : [...snapshot.ignored,item.id]
    advance(item, {...snapshot,ignored},item.ignored ? 'Returned to review' : 'Ignored for now · Marks unchanged')
  }
  function apply(item, operations) {
    const people = snapshot.people.map(p => p.enrollmentId === item.enrollmentId ? correct(p, operations) : p)
    advance(item,{...snapshot,people},item.name + ' · Correction applied')
    open(null)
  }
  function undo() {
    setEdits({...edits,[active]:history.slice(0,-1)})
    toggle(snapshot.wasIgnored)
    choose(snapshot.previousId)
    notify({message:'Last change undone'})
  }
  const actionClass = active === 'pane' ? 'demo-btn' : 'link-btn'
  const tools = {
    ignore, plan, actionClass,
    inspect:item => open({initial:item?.enrollmentId}),
    preview:(item,direction) => open({item,direction}),
  }
  const total = new Set(pending.map(i => i.enrollmentId)).size
  return <Tools.Provider value={tools}>
    <Shell {...{active,variants,small,reset}} role="Supervisor" studyName={studyName}
      heading={<div>
        <h1>Report card inconsistencies</h1>
        <p className="muted" aria-live="polite">Cedar Pool · <b>{pending.length} to review</b> · {total} {total === 1 ? 'swimmer' : 'swimmers'}</p>
      </div>}
      actions={<button className={actionClass} onClick={() => tools.inspect()}>Attendance and skills</button>}
      undo={history.length > 1 ? undo : null} feedback={notice?.message}>
      <div className={canSearch ? 'filters' : 'filters instructor-only'}>
        <select aria-label="Instructor" value={teacher} onChange={e => filter(e.target.value)}>
          <option value="">All instructors</option>
          {instructors.map(t => <option key={t}>{t}</option>)}
        </select>
        {canSearch && <label><MagnifyingGlassIcon aria-hidden width={18}/>
          <input type="search" aria-label="Search inconsistencies" placeholder="Swimmer, class or criterion"
            value={query} onChange={e => search(e.target.value)}/>
        </label>}
        <button className="demo-btn" aria-pressed={ignoredOnly} onClick={() => toggle(!ignoredOnly)}>
          {ignoredOnly ? 'Back to review' : 'Ignored ('+(matches.length-pending.length)+')'}
        </button>
      </div>
      {current ? <Concept key={active+version} {...{items,current,choose,small,Compare,Actions}} {...tools}/>
        : <section className="panel no-items">
            <h2>{ignoredOnly ? 'No ignored items' : teacher || term ? 'No matching inconsistencies' : 'Review complete'}</h2>
            {ignoredOnly || teacher || term ? <button className={actionClass} onClick={() => clearFilters()}>Show all pending items</button>
              : <p>All flagged report cards have been reviewed. Ignored items stay unchanged.</p>}
          </section>}
    </Shell>
    {dialog && (dialog.direction ? <Preview {...dialog} close={() => open(null)} apply={apply}/> :
      <Lookup people={snapshot.people} initial={dialog.initial} close={() => open(null)}/>)}
  </Tools.Provider>
}
