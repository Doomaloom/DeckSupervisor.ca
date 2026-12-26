import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { CheckIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import '../../src/styles/index.css'
import '../attendance-results/study.css'
import './study.css'
import { Shell } from '../attendance-results/shell'
import { casesFor, makeSession, correct, plan } from './session'
import { Preview, Lookup } from './details'
import Inbox from './inbox'
import Rows from './rows'
import Swimmer from './swimmer'
import Patterns from './patterns'
import Focus from './focus'

const variants = {
  inbox:['Inbox',Inbox], rows:['Rows',Rows], swimmer:['Swimmer',Swimmer],
  patterns:['Patterns',Patterns], focus:['Focus',Focus],
}
const narrow = matchMedia('(max-width: 900px)')
const Tools = createContext(null)
const start = {people:makeSession(), ignored:[]}
const instructors = [...new Set(start.people.map(p => p.instructor))]
function route() {
  const slug = location.hash.slice(1)
  if (slug === 'rows/class') return {active:'rows', byClass:true}
  return {active:Object.hasOwn(variants,slug) ? slug : 'inbox', byClass:false}
}

function Compare({item}) {
  return <div className="comparison">
    {item.criteria.map(c => <div key={c.criterionId}>
      <span>{c.skillName}</span>
      <strong data-tick={c.ticked}><span>{c.ticked && <CheckIcon width={16}/>}</span>
        {c.ticked ? 'Ticked' : 'Blank'}</strong>
      <span className="muted">{c.successfulMarks}/{c.attempts} marks</span>
    </div>)}
  </div>
}

function Actions({item}) {
  const {preview,inspect,ignore} = useContext(Tools)
  return <div className="actions row">
    {!item.ignored && <>
      <button className="demo-btn" data-fix="tick" onClick={() => preview(item,'tick')}>Tick everywhere</button>
      <button className="demo-btn" data-fix="untick" onClick={() => preview(item,'untick')}>Untick everywhere</button>
    </>}
    <button className="link-btn" data-ignore onClick={() => ignore(item)}>{item.ignored ? 'Restore' : 'Ignore'}</button>
    <button className="link-btn" data-inspect onClick={() => inspect(item)}>Details</button>
  </div>
}

function Study() {
  const [{active,byClass},setRoute] = useState(route)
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
  const matches = cases.filter(c => (!teacher || c.instructor === teacher) &&
    [c.name,c.code,c.level,c.label,c.instructor].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const items = matches.filter(c => c.ignored === ignoredOnly)
  // Cases already follow the class schedule. Advance in band order in either view.
  if (active === 'rows' && !byClass) items.sort((a,b) => instructors.indexOf(a.instructor) - instructors.indexOf(b.instructor))
  const pending = matches.filter(c => !c.ignored)
  const current = items.find(c => c.id === selected) ?? items[0]
  const Concept = variants[active][1]
  useEffect(() => {
    const resize = () => setSmall(narrow.matches)
    const change = () => {
      const next = route()
      setRoute(next)
      open(null)
      if (next.active !== active) {
        clearFilters()
        notify(null)
      }
    }
    narrow.addEventListener('change',resize)
    window.addEventListener('hashchange',change)
    return () => {
      narrow.removeEventListener('change',resize)
      window.removeEventListener('hashchange',change)
    }
  },[active])
  useLayoutEffect(() => {document.getElementById('main').scrollTop = 0}, [active,byClass,version])
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => notify(null), 2100)
    return () => clearTimeout(timeout)
  },[notice])

  function clearFilters() {
    filter('')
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
    const sibling = active === 'swimmer' && items.find(i => i.enrollmentId === item.enrollmentId && i.id !== item.id)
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
  const tools = {
    ignore, plan,
    inspect:item => open({initial:item?.enrollmentId}),
    preview:(item,direction) => open({item,direction}),
  }
  const total = new Set(pending.map(i => i.enrollmentId)).size
  return <Tools.Provider value={tools}>
    <Shell {...{active,variants,small,reset}} role="Supervisor" studyName="Supervisor preview"
      heading={<div>
        <h1>Report card inconsistencies</h1>
        <p className="muted" aria-live="polite">Cedar Pool · <b>{pending.length} to review</b> · {total} {total === 1 ? 'swimmer' : 'swimmers'}</p>
      </div>}
      actions={<button className="link-btn" onClick={() => tools.inspect()}>Attendance and skills</button>}
      undo={history.length > 1 ? undo : null} feedback={notice?.message}>
      <div className="review-toolbar">
        {active === 'rows' && <nav className="grouping" aria-label="Group issues by">
          <span>Group by</span>
          <a href="#rows" aria-current={!byClass ? 'true' : undefined}>Instructor</a>
          <a href="#rows/class" aria-current={byClass ? 'true' : undefined}>Class</a>
        </nav>}
        <div className="filters">
          <select aria-label="Instructor" value={teacher} onChange={e => filter(e.target.value)}>
            <option value="">All instructors</option>
            {instructors.map(t => <option key={t}>{t}</option>)}
          </select>
          <label><MagnifyingGlassIcon aria-hidden width={18}/>
            <input type="search" aria-label="Search inconsistencies" placeholder="Swimmer, class or criterion"
              value={query} onChange={e => search(e.target.value)}/>
          </label>
          <button className="demo-btn" aria-pressed={ignoredOnly} onClick={() => toggle(!ignoredOnly)}>
            {ignoredOnly ? 'Back to review' : 'Ignored ('+(matches.length-pending.length)+')'}
          </button>
        </div>
      </div>
      {current ? <Concept key={active+version} {...{items,current,choose,small,Compare,Actions,byClass}} {...tools}/>
        : <section className="panel no-items">
            <h2>{ignoredOnly ? 'No ignored items' : teacher || query ? 'No matching inconsistencies' : 'Review complete'}</h2>
            {ignoredOnly || teacher || query ? <button className="link-btn" onClick={clearFilters}>Show all pending items</button>
              : <p>All flagged report cards have been reviewed. Ignored items stay unchanged.</p>}
          </section>}
    </Shell>
    {dialog && (dialog.direction ? <Preview {...dialog} close={() => open(null)} apply={apply}/> :
      <Lookup people={snapshot.people} initial={dialog.initial} close={() => open(null)}/>)}
  </Tools.Provider>
}

createRoot(document.getElementById('root')).render(<Study/>)
