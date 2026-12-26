import { useEffect, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/styles/index.css'
import './study.css'
import { onAppNotice } from '../../src/lib/browser/appNotice'
import { createGroups, createRows } from './data'
import { Lab, Navigation, Shell } from './shell'
import { Popup } from './dialogs'
import { Classes, Custom, emptyFilters } from './rosters'
import Tabs from './tabs'
import Sidebar from './sidebar'
import Drawer from './drawer'
import Split from './split'
import Linked from './linked'

const variants = { tabs: Tabs, sidebar: Sidebar, drawer: Drawer, split: Split, linked: Linked }
const narrow = matchMedia('(max-width: 900px)')
function route() {
  const [key, page] = location.hash.slice(1).split('/')
  return {
    active: Object.hasOwn(variants, key) ? key : 'tabs',
    view: page === 'custom' ? 'custom' : 'classes',
  }
}

function Study() {
  const [{ active, view }, setRoute] = useState(route)
  const [small, setSmall] = useState(narrow.matches)
  const [rows, setRows] = useState(createRows)
  const [groups, setGroups] = useState(() => createGroups(rows))
  const [filters, setFilters] = useState(emptyFilters)
  const [popup, setPopup] = useState(null)
  const [destination, setDestination] = useState(null)
  const Concept = variants[active]
  const hint = message => setPopup({ message })
  const print = row => setPopup({ type: 'print', row })
  useEffect(() => {
    const resize = () => setSmall(narrow.matches)
    const change = () => {
      setRoute(route())
      setPopup(null)
    }
    const unsubscribe = onAppNotice(notice => hint(notice.message))
    window.addEventListener('hashchange',change)
    narrow.addEventListener('change',resize)
    return () => {
      window.removeEventListener('hashchange',change)
      narrow.removeEventListener('change',resize)
      unsubscribe()
    }
  }, [])
  function go(next) {
    if (next !== view) {
      history.pushState(null, '', '#' + active + '/' + next)
      setRoute(route())
    }
  }
  function openClass(code) {
    setFilters(emptyFilters)
    go('classes')
    setDestination({code})
  }
  function openGroup(id) {
    go('custom')
    setDestination({id})
  }
  useLayoutEffect(() => {
    if (!destination) return
    const { id, code } = destination
    const node = code ? document.querySelector(`[data-class="${code}"]`)
      : document.querySelector(`[data-related-group="${id}"]`)?.parentElement
    if (node) {
      node.focus({preventScroll:true})
      node.scrollIntoView({ block:'center' })
    }
    setDestination(null)
  }, [destination])

  function update(code, transform) {
    setRows(old => old.map(row => row.code === code ? transform(row) : row))
  }
  function changeClass(code, level) {
    update(code, row => ({...row, level, students: row.students.map(s => s.waitlist ? s : {...s, level})}))
  }
  function changeStudent(id, level) {
    setRows(old => old.map(row => ({...row, students:row.students.map(s => s.id === id ? {...s,level} : s)})))
  }
  function insert({code}, member) {
    update(code, row => ({...row, students:[...row.students,member]}))
  }
  function remove({code}, person) {
    if (!person.manual || !confirm('Remove ' + person.name + ' from this private lesson and any custom rosters?')) return
    update(code, row => ({...row, students:row.students.filter(s => s.id !== person.id)}))
    setGroups(old => old.map(group => ({...group,studentIds:group.studentIds.filter(id => id !== person.id)})))
  }
  function reset() {
    location.reload()
  }
  const classes = <Classes {...{ rows, filters, setFilters, small, changeClass, changeStudent, print, remove }}
    add={row => setPopup({ type:'add', row })}/>
  const custom = <Custom rows={rows} groups={groups} save={setGroups} print={print}/>
  return <Navigation.Provider value={{ view, go, small, groups, hint }}>
    <Lab variants={variants} active={active} reset={reset}/>
    <Concept {...{Shell, classes, custom, rows, groups, small, view, go, openClass, openGroup}}/>
    {popup && <Popup popup={popup} insert={insert} close={() => setPopup(null)}/>}
  </Navigation.Provider>
}

createRoot(document.getElementById('root')).render(<Study/>)
