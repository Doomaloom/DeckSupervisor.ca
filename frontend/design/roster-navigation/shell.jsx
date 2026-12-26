import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import {
  HomeIcon, AdjustmentsHorizontalIcon, CalendarDaysIcon, UsersIcon, PrinterIcon,
  ArrowDownTrayIcon, ClipboardDocumentListIcon, DocumentTextIcon, ArrowsRightLeftIcon,
  UserGroupIcon, UserCircleIcon, Bars3Icon, XMarkIcon, ArrowPathIcon, RectangleStackIcon,
} from '@heroicons/react/24/outline'

export const Navigation = createContext(null)
const links = [
  ['Home', HomeIcon], ['Session'], ['Manage Session', AdjustmentsHorizontalIcon],
  ['Schematic', CalendarDaysIcon], ['Rosters', UsersIcon, 'classes'],
  ['Custom Rosters', RectangleStackIcon, 'custom'], ['Print', PrinterIcon],
  ['On deck'], ['Device Exports', ArrowDownTrayIcon], ['Attendance and Results', CalendarDaysIcon],
  ['Report Cards', ClipboardDocumentListIcon], ['Notes', DocumentTextIcon],
  ['Staff'], ['Coverage', ArrowsRightLeftIcon], ['Teams', UserGroupIcon],
  ['Other tools'], ['Session Planning', ArrowsRightLeftIcon], ['Full Timer Tools', AdjustmentsHorizontalIcon],
  ['Account', UserCircleIcon],
]

export function Lab({ variants, active, reset }) {
  return <div className="study-bar">
    <strong>DEC-89 <span>Navigation study</span></strong>
    <nav aria-label="Compare designs">{Object.keys(variants).map(id =>
      <a key={id} aria-current={active === id ? 'page' : undefined} href={'#' + id}>{id}</a>
    )}</nav>
    <button onClick={reset}><ArrowPathIcon width={16} /> Reset demo</button>
  </div>
}

export function Shell({ sidebar, title, actions, independent, children }) {
  const { view, go, small, groups, hint } = useContext(Navigation)
  const [tools, setTools] = useState(false)
  const menu = useRef(null)
  const main = useRef(null)
  const positions = useRef({ classes: 0, custom: 0 })
  useLayoutEffect(() => {
    if (!independent) main.current.scrollTop = positions.current[view]
  }, [view, independent])
  function navigate(key) {
    menu.current?.close()
    go(key)
  }
  const brand = <strong className="demo-brand">DeckSupervisor.ca</strong>
  const rail = <div className="demo-rail">
    <div>{brand}{small && <button aria-label="Close menu" onClick={() => menu.current.close()}><XMarkIcon width={22}/></button>}</div>
    {links.map(([label, Icon, key]) => {
      if (key === 'custom' && !sidebar) return null
      if (!Icon) return <h2 key={label}>{label}</h2>
      const item = <><Icon width={20}/>{label}{key === 'custom' && <span>{groups.length}</span>}</>
      return key ? <button key={label} data-nav={sidebar ? key : undefined} className="rail-row"
        onClick={() => navigate(key)} aria-current={(sidebar ? view === key : true) ? 'page' : undefined}>{item}</button>
        : <div className="rail-row" key={label}>{item}</div>
    })}
  </div>
  return <div className="workspace">
    {small ? <>
      <div className="demo-phone">{brand}<button aria-label="Open menu" onClick={() => menu.current.showModal()}>
        <Bars3Icon width={22}/> Menu</button></div>
      <dialog className="demo-menu" ref={menu} aria-label="Navigation"
        onClick={e => { if (e.target === menu.current) menu.current.close() }}>{rail}</dialog>
    </> : <aside>{rail}</aside>}
    <main id="main" ref={main} onScroll={e => { positions.current[view] = e.currentTarget.scrollTop }}>
      <div className="demo-paper">
        <div className="demo-header">
          <h1>{title}</h1>
          {actions ?? (view === 'classes' && <>
            {small && <button className="demo-btn" aria-expanded={tools} onClick={() => setTools(!tools)}>
              {tools ? 'Hide tools' : 'Import & handoff'}
            </button>}
            {(!small || tools) && <div className="demo-tools">
              {['Import Roster CSV', 'Roster Handoff'].map(name =>
                <button key={name} className="demo-btn" onClick={() => hint(name + ' is unavailable in this fictional session.')}>{name}</button>)}
            </div>}
          </>)}
        </div>
        {children}
      </div>
    </main>
  </div>
}
