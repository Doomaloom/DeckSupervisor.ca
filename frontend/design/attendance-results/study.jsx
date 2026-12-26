import { useEffect, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/styles/index.css'
import './study.css'
import { days, sample, today } from './data'
import { Model, ClassPicker, DatePicker, Mark, ResultButton } from './controls'
import { Review } from './review'
import { Shell } from './shell'
import Cards from './cards'
import Register from './register'
import Roll from './roll'
import Coverage from './coverage'
import Skills from './skills'

const variants = {
  cards: ['Cards', Cards],
  register: ['Register', Register],
  roll: ['Roll call', Roll],
  coverage: ['Coverage', Coverage],
  skills: ['Skills', Skills],
}
const narrow = matchMedia('(max-width: 900px)')
function route() {
  const id = location.hash.slice(1)
  return Object.hasOwn(variants,id) ? id : 'cards'
}

function Study() {
  const [active,setActive] = useState(route)
  const [role,setRole] = useState('Supervisor')
  const [small,setSmall] = useState(narrow.matches)
  const [version, setVersion] = useState(0)
  const [snapshots, setSnapshots] = useState(() => Object.fromEntries(
    Object.keys(variants).map(key => [key, [sample()]]),
  ))
  const [selected, choose] = useState('c0')
  const [day,setDay] = useState(today)
  const [opened,review] = useState(null)
  const [notice,setNotice] = useState(null)
  const stack = snapshots[active]
  const all = stack.at(-1)
  const classes = role === 'Supervisor' ? all : all.filter(c => c.instructor === 'Jordan Lee')
  const current = classes.find(c => c.id === selected) ?? classes[0]
  const course = opened && classes.find(c => c.students.some(s => s.id === opened))
  const Concept = variants[active][1]

  useEffect(() => {
    const resize = () => setSmall(narrow.matches)
    const change = () => { setActive(route()); review(null); setNotice(null) }
    narrow.addEventListener('change',resize)
    window.addEventListener('hashchange',change)
    return () => {
      narrow.removeEventListener('change',resize)
      window.removeEventListener('hashchange',change)
    }
  }, [])
  useLayoutEffect(() => { document.getElementById('main').scrollTop = 0 }, [active,role,version])
  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(null), 1900)
    return () => clearTimeout(timeout)
  }, [notice])

  function update(next, message) {
    setSnapshots({...snapshots, [active]:next})
    setNotice({message})
  }
  function changeClass(c, transform, message) {
    const changed = {...c, students:c.students.map(transform)}
    update([...stack.slice(-30), all.map(row => row.id === c.id ? changed : row)], message)
  }
  function attendance(student, index, status) {
    return {...student, attendance:student.attendance.map((old,i) => i === index ? status : old)}
  }
  function mark(id, index, status) {
    const c = classes.find(c => c.students.some(s => s.id === id))
    if (!c || index > today) return
    const swimmer = c.students.find(s => s.id === id)
    if (swimmer.attendance[index] === status) return
    changeClass(c, s => s.id === id ? attendance(s,index,status) : s,
      swimmer.name + ' · ' + days[index] + ' · ' + status)
  }
  function fill(id, index) {
    const c = classes.find(c => c.id === id)
    if (!c || index > today) return
    const remaining = c.students.filter(s => s.attendance[index] === 'unmarked')
    if (remaining.length) changeClass(c, s => remaining.includes(s) ? attendance(s,index,'present') : s,
      remaining.length + ' marked present · ' + days[index])
  }
  function undo() {
    update(stack.slice(0,-1), 'Last change undone')
    if (active === 'roll') setVersion(v => v + 1)
  }
  function reset() {
    update([sample()], 'This design has been reset')
    setDay(today)
    choose('c0')
    setVersion(v => v + 1)
  }
  function switchRole(next) {
    setRole(next)
    choose('c0')
    setNotice(null)
    // An instructor must never undo an edit made in a supervisor view.
    setSnapshots(Object.fromEntries(Object.entries(snapshots).map(([k,history]) => [k,[history.at(-1)]])))
  }
  const model = {classes, current, choose, days, day, setDay, mark, fill, review, small, role}
  return <Model.Provider value={model}>
    <Shell {...{small, active, variants, role, reset}} setRole={switchRole}
      feedback={notice?.message} undo={stack.length > 1 ? undo : null}>
      <Concept key={active + role + version} {...model} {...{Mark, DatePicker, ClassPicker, ResultButton}}/>
    </Shell>
    {course && <Review student={course.students.find(s => s.id === opened)} role={role} course={course}
      close={() => review(null)}
      save={result => changeClass(course, s => s.id === opened ? {...result,seconds:+result.seconds} : s, result.name + ' · Results updated')}/>}
  </Model.Provider>
}

createRoot(document.getElementById('root')).render(<Study/>)
