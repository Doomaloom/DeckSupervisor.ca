import { useRef } from 'react'
import {
  HomeIcon, AdjustmentsHorizontalIcon, CalendarDaysIcon, UsersIcon, PrinterIcon,
  ArrowDownTrayIcon, ClipboardDocumentListIcon, DocumentTextIcon, ArrowsRightLeftIcon,
  UserGroupIcon, UserCircleIcon, Bars3Icon, XMarkIcon, ArrowPathIcon, ArrowUturnLeftIcon,
} from '@heroicons/react/24/outline'

const links = [
  ['Home', HomeIcon], ['Session'], ['Manage Session', AdjustmentsHorizontalIcon],
  ['Schematic', CalendarDaysIcon], ['Rosters', UsersIcon], ['Print', PrinterIcon],
  ['On deck'], ['Device Exports', ArrowDownTrayIcon], ['Attendance and Results', CalendarDaysIcon],
  ['Report Cards', ClipboardDocumentListIcon], ['Notes', DocumentTextIcon],
  ['Staff'], ['Coverage', ArrowsRightLeftIcon], ['Teams', UserGroupIcon],
  ['Other tools'], ['Session Planning', ArrowsRightLeftIcon], ['Full Timer Tools', AdjustmentsHorizontalIcon],
  ['Account', UserCircleIcon],
]
const instructorLinks = [
  links[0], ['Session'], ['My Classes', UsersIcon], ['Lesson Plans', DocumentTextIcon],
  ['Attendance and Results', CalendarDaysIcon], ['Account', UserCircleIcon],
]

export function Shell({small, active, variants, role, setRole, undo, reset, feedback, children, heading, actions, studyName = "Design preview"}) {
  const menu = useRef(null)
  const brand = <strong className="demo-brand">DeckSupervisor.ca</strong>
  const rail = <div className="demo-rail">
    <div>{brand}{small && <button aria-label="Close menu" onClick={() => menu.current.close()}><XMarkIcon width={22}/></button>}</div>
    {(role === 'Supervisor' ? links : instructorLinks).map(([label, Icon]) => Icon
      ? <div className="rail-row" key={label} aria-current={label === 'Attendance and Results' ? 'page' : undefined}>
          <Icon width={20}/>{label}</div>
      : <h2 key={label}>{label}</h2>)}
  </div>
  return <>
    <header className="study-bar">
      <strong>DEC-90 <span>{studyName}</span></strong>
      <nav aria-label="Compare designs">{Object.entries(variants).map(([key,[label]]) =>
        <a key={key} aria-current={active === key ? 'page' : undefined} href={'#' + key}>{label}</a>
      )}</nav>
      <div className="study-settings">
        {setRole && <select aria-label="Preview role" value={role} onChange={e => setRole(e.target.value)}>
          <option>Supervisor</option><option>Instructor</option>
        </select>}
        <button onClick={reset}><ArrowPathIcon width={16}/>Reset</button>
      </div>
    </header>
    <div className="workspace">
      {small ? <>
        <div className="demo-phone">{brand}<button aria-label="Open menu" onClick={() => menu.current.showModal()}>
          <Bars3Icon width={22}/> Menu</button></div>
        <dialog className="demo-menu" ref={menu} aria-label="Navigation"
          onClick={e => { if (e.target === menu.current) menu.current.close() }}>{rail}</dialog>
      </> : <aside>{rail}</aside>}
      <main id="main">
        <div className="demo-paper">
          <div className="demo-header">
            {heading ?? <div>
              <h1>Attendance and Results</h1>
              <p className="muted">Cedar Pool · Saturday · Winter 2026{role === 'Instructor' && ' · Jordan Lee'}</p>
            </div>}
            <div className="row">
              {actions}
              <button className="demo-btn" onClick={undo} disabled={!undo}><ArrowUturnLeftIcon width={17}/>Undo</button>
            </div>
          </div>
          {children}
        </div>
      </main>
      <div className="feedback" role="status">{feedback && <span>{feedback}</span>}</div>
    </div>
  </>
}
