import { icon } from '../report-cards/icons.js'
import { createSession, levels, instructors } from './session.js'
import { edit, preview, roster } from './editor.js'
import { renderCustom } from './custom.js'
import { addStudent, removeStudent } from './private.js'
import { render as navigator } from './navigator.js'
import { render as register } from './register.js'
import { render as timetable } from './timetable.js'
import { render as lookup } from './lookup.js'
import { render as compare } from './compare.js'

const get = id => document.getElementById(id)
const root = get('view')
const main = document.querySelector('main')
const search = get('search')
const instructor = get('instructor')
const level = get('level')
const mobile = matchMedia('(max-width:720px)')
const drawer = matchMedia('(max-width:960px)')
const concepts = { navigator, register, timetable, lookup, compare }
const custom = get('custom')
let active, state, all, timer, customState
let showCustom = false

const groups = [
  ['', [['home','Home']]],
  ['Session', [['settings','Manage Session'], ['calendar','Schematic'], ['users','Rosters'], ['print','Print']]],
  ['On deck', [['download','Device Exports'], ['calendar','Attendance and Results'], ['report','Report Cards'], ['note','Notes']]],
  ['Staff', [['swap','Coverage'], ['users','Teams']]],
  ['Other tools', [['swap','Session Planning'], ['settings','Full Timer Tools'], ['users','Account']]],
]
get('rail').innerHTML = '<div class="brand">DeckSupervisor.ca</div>' + groups.map(([title, items]) =>
  (title ? `<h2>${title}</h2>` : '') + items.map(([glyph, label]) =>
    `<div class="rail-item" ${label === 'Rosters' ? 'aria-current="page"' : ''}>${icon(glyph,20)}${label}</div>`
  ).join('')
).join('')
function menu(open) {
  get('menu').setAttribute('aria-expanded', String(open))
  get('rail').classList.toggle('open',open)
  get('shade').hidden = !open
  main.inert = open
}
get('menu').onclick = () => menu(get('shade').hidden)
get('shade').onclick = drawer.onchange = () => menu(false)
for (const name of instructors) instructor.add(new Option(name))
level.add(new Option('Private Lesson'))
for (const name of levels) level.add(new Option(name))
for (const id of Object.keys(concepts)) {
  const link = document.createElement('a')
  link.href = '#' + id
  link.textContent = id[0].toUpperCase() + id.slice(1)
  get('concepts').append(link)
}

function announce(text) {
  clearTimeout(timer)
  get('feedback').textContent = text
  timer = setTimeout(() => get('feedback').textContent = '', 2300)
}
function chooseTab(isCustom) {
  showCustom = isCustom
  get('scheduled').setAttribute('aria-pressed', String(!isCustom))
  get('custom-tab').setAttribute('aria-pressed', String(isCustom))
  document.querySelector('.filters').hidden = root.hidden = get('count').hidden = isCustom
  custom.hidden = !isCustom
  refresh()
  main.scrollTop = 0
}

function refresh() {
  if (showCustom) {
    renderCustom({ root: custom, all, state: customState, refresh, announce,
      print: row => preview(get('preview'), row) })
    return
  }
  const query = search.value.trim().toLowerCase()
  const match = text => text.toLowerCase().includes(query)
  const rows = all.filter(row => (!instructor.value || row.instructor === instructor.value)
    && (!level.value || row.level === level.value || row.registered === level.value)
    && ([row.instructor,row.time,row.level,row.registered,'#' + row.code].some(match) || row.students.some(s => match(s.name))))
  get('count').textContent = rows.length === all.length ? all.length + ' classes' : rows.length + ' of ' + all.length + ' classes'
  if (!rows.length) {
    root.innerHTML = '<section class="panel empty"><h2>No matching classes</h2><button class="link">Clear search and filters</button></section>'
    root.querySelector('button').onclick = clear
    return
  }
  const editor = row => roster(row, name => query && match(name))
  concepts[active]({ root, all, rows, editor, state, refresh, query, match, search, icon, small: mobile.matches, clear })
}
function clear() {
  instructor.value = level.value = search.value = ''
  refresh()
  search.focus()
}
function start() {
  const id = location.hash.slice(1)
  active = Object.hasOwn(concepts, id) ? id : 'navigator'
  menu(false)
  for (const link of get('concepts').children) {
    if (link.hash === '#' + active) {
      link.setAttribute('aria-current','page')
      link.scrollIntoView({inline:'nearest',block:'nearest'})
    } else link.removeAttribute('aria-current')
  }
  state = {}
  search.value = active === 'lookup' ? 'Alex' : ''
  instructor.value = level.value = ''
  root.className = active
  root.replaceChildren()
  get('feedback').textContent = ''
  chooseTab(false)
}

function reset() {
  all = createSession()
  customState = {}
  custom.replaceChildren()
  start()
}

root.addEventListener('change', event => {
  const input = event.target.closest('select[data-id]')
  if (!input) return
  const row = all.find(r => r.code === input.closest('.sheet').dataset.code)
  const message = edit(row, input)
  refresh()
  const restored = root.querySelector(`[data-id="${input.dataset.id}"]`)
  if (restored) restored.focus({preventScroll:true})
  else level.focus()
  announce('Demo saved · ' + message)
})
root.addEventListener('click', event => {
  const button = event.target.closest('[data-print],[data-add],[data-remove]')
  if (!button) return
  const row = all.find(r => r.code === button.closest('.sheet').dataset.code)
  if (button.dataset.print) return preview(get('preview'), row)
  if (row.registered !== 'Private Lesson') return
  function changed(message) {
    refresh()
    announce(message)
    const add = root.querySelector(`[data-add="${row.code}"]`)
    if (add) add.focus({ preventScroll: true })
    else search.focus()
  }
  if (button.dataset.add) addStudent(row, changed)
  else removeStudent(row, button.dataset.remove, changed)
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') menu(false)
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !showCustom && !document.querySelector('dialog[open]')
    && !event.target.matches('input, select, textarea')) {
    event.preventDefault()
    menu(false)
    search.select()
  }
})
mobile.onchange = search.oninput = instructor.onchange = level.onchange = refresh
get('clear').onclick = clear
get('scheduled').onclick = () => chooseTab(false)
get('custom-tab').onclick = () => chooseTab(true)
get('reset').onclick = reset
window.onhashchange = start
reset()
