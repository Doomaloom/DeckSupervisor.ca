import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import RosterCard from '../../src/features/decksupervisor/Rosters/RosterCard/RosterCard.component'
import MobileRosterCard from '../../src/features/decksupervisor/Rosters/MobileRosterCard'
import RosterFiltersBar from '../../src/features/decksupervisor/Rosters/RosterFiltersBar/RosterFiltersBar.component'
import CustomRostersPanel from '../../src/features/decksupervisor/Rosters/CustomRostersPanel/CustomRostersPanel.component'
import { filterRosterItems } from '../../src/features/decksupervisor/Rosters/utils'
import { instructors } from '../../../docs/ux-lab/rosters/session.js'

function ClassCard({ row, small, changeClass, changeStudent, print, add, remove }) {
  const card = useRef(null)
  const [expanded, setExpanded] = useState('')
  const [target, setTarget] = useState()
  const isPrivate = row.serviceName === 'Private Lesson'
  // Add the study-only action to the real card without changing production files.
  useLayoutEffect(() => {
    if (!isPrivate) return
    setTarget(small
      ? card.current.querySelector('article')
      : card.current.querySelector('[data-component="level-mode-switch"]')?.parentElement)
  }, [small, isPrivate])

  const props = { onClassLevelChange: changeClass, onStudentLevelChange: changeStudent,
    onSetAllToLevel: changeClass, onPrint: print }
  const model = { canEditRosters: true, saveStates: {}, handleClassLevelChange: changeClass,
    handleStudentLevelChange: changeStudent, handleSetAllToLevel: changeClass, handlePrintRoster: print }
  return <section className="demo-class" data-class={row.code} tabIndex={-1} ref={card}>
    <div data-related-class={row.code}/>
    {small
      ? <MobileRosterCard model={model} match={{roster: row, matches: row.students}} expanded={expanded}
          toggle={id => setExpanded(old => old === id ? '' : id)} />
      : <RosterCard roster={row} {...props}/>}
    {isPrivate && target && createPortal(
      <button className="demo-btn add-family" onClick={() => add(row)}>Add student</button>, target)}
    {row.students.filter(s => s.manual).map(s => <div key={s.id} className="demo-manual">
      <span>{s.name} · Added manually</span><button onClick={() => remove(row,s)}>Remove</button>
    </div>)}
  </section>
}

export const emptyFilters = { instructor: '', level: '', query: '' }

export function Classes({ rows, filters, setFilters, ...props }) {
  const matches = filterRosterItems(rows.map(roster => ({ roster })), filters.instructor, filters.level, filters.query)
  const set = key => value => setFilters(old => ({ ...old, [key]: value }))
  return <div className="demo-classes">
    <RosterFiltersBar instructorOptions={instructors} levelOptions={[...new Set(rows.map(row => row.serviceName))]}
      instructorFilter={filters.instructor} levelFilter={filters.level} searchQuery={filters.query}
      onInstructorFilterChange={set('instructor')} onLevelFilterChange={set('level')} onSearchChange={set('query')}/>
    {matches.map(({roster}) => <ClassCard key={roster.code} row={roster} {...props}/>)}
    {!matches.length && <p>No matching rosters. <button className="demo-btn" onClick={() => setFilters(emptyFilters)}>Clear filters</button></p>}
  </div>
}

export function Custom({ rows, groups, save, print }) {
  const panel = useRef(null)
  // Expose each production custom card as a destination in the Linked study.
  useLayoutEffect(() => {
    const nodes = panel.current.querySelectorAll('[data-component="custom-rosters-panel-card"] > div:nth-child(2) > div')
    const slots = []
    nodes.forEach((node, i) => {
      const slot = document.createElement('div')
      slot.dataset.relatedGroup = groups[i].id
      node.classList.add('demo-group')
      node.tabIndex = -1
      node.append(slot)
      slots.push(slot)
    })
    return () => slots.forEach(slot => slot.remove())
  }, [groups])
  useLayoutEffect(() => {
    const panelNode = panel.current.querySelector('#custom-rosters-panel')
    const observer = new MutationObserver(() => {
      const editor = panelNode.children[1]
      if (editor) {
        editor.scrollIntoView({ block: 'start' })
        editor.querySelector('select')?.focus({ preventScroll: true })
      }
    })
    observer.observe(panelNode, { childList: true })
    return () => observer.disconnect()
  }, [])
  return <div ref={panel}>
    <CustomRostersPanel rosters={rows} instructorOptions={instructors} customRosters={groups} onSave={save} onPrintRoster={print}/>
  </div>
}
