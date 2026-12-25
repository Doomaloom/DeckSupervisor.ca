import { icon } from '../report-cards/icons.js'
import { render as masked } from './masked.js'
import { render as shared } from './shared.js'
import { render as exact } from './exact.js'
import { render as code } from './code.js'
import { render as handles } from './handles.js'

const concepts = [
  { id: 'shared', title: 'Shared sessions', render: shared, hint: 'Choose the Alex Chen who taught Splash 3 at Cedar Pool.' },
  { id: 'masked', title: 'Masked email', render: masked, hint: 'Find Alex Chen using the work email alex.c@example.org.' },
  { id: 'exact', title: 'Exact email', render: exact, hint: 'Alex Chen gave you the account email alex.c@example.org.', copy: 'alex.c@example.org' },
  { id: 'code', title: 'Staff code', render: code, hint: 'Choose Alex Chen using the staff code 4826.', copy: '4826' },
  { id: 'handles', title: 'Handles', render: handles, hint: 'Find Alex Chen using the handle @alexswims.', copy: '@alexswims' },
]

const accounts = [
  { id: 'alex', name: 'Alex Chen', email: 'alex.c@example.org', masked: 'al••.c@example.org',
    handle: '@alexswims', code: '4826', alias: 'Alex C.', pool: 'Cedar Pool', term: 'Fall 2026', classes: 'Splash 3 · Saturdays' },
  { id: 'chen', name: 'Alex Chen', email: 'achen27@example.org', masked: 'ac•••27@example.org',
    handle: '@chen27', code: '8204', alias: 'Lex', pool: 'Bayview Pool', term: 'Summer 2026', classes: 'Splash 6 · Fridays' },
  { id: 'wong', name: 'Alex Chen-Wong', email: 'alex.wong@example.org', masked: 'al•••ng@example.org',
    handle: '@alexw', code: '4933', alias: 'Alex W.', pool: '', term: '', classes: '' },
  { id: 'clarke', name: 'Alexis Clarke', email: 'aclarke@example.org', masked: 'ac•••ke@example.org',
    handle: '@clarke', code: '2675', alias: 'Alexis', pool: '', term: '', classes: '' },
]

const get = id => document.getElementById(id)
const input = get('query')
const results = get('results')
const save = get('save')
const status = get('status')
let concept
let selection
let searchText

function search() {
  searchText = input.value
  const query = searchText.trim().toLowerCase()
  const byHandle = concept.id === 'handles'
  const handleQuery = byHandle && query.startsWith('@')
  selection = null
  get('selection').hidden = true
  input.readOnly = false
  save.disabled = true
  get('skip').hidden = !query || handleQuery
  results.replaceChildren()
  results.hidden = true
  if (query.length < 2) {
    status.textContent = 'Type at least two characters to search.'
    return
  }
  const matches = accounts.filter(person => {
    const fields = byHandle ? [person.name, person.alias, person.handle] : [person.name]
    return fields.some(field => field.toLowerCase().includes(query))
  })
  if (byHandle) matches.sort((a, b) => Number(b.handle === query) - Number(a.handle === query))
  if (!matches.length) {
    status.textContent = handleQuery
      ? 'No matches. Check the handle or enter a name to save without linking.'
      : 'No matches. Try a different spelling or keep the name only.'
    return
  }
  const count = matches.length + (matches.length === 1 ? ' matching account' : ' matching accounts')
  status.textContent = handleQuery ? count + '. Enter a name to save without linking.' : count
  results.className = 'results ' + concept.id
  results.hidden = false
  concept.render(results, { matches, choose, query, status })
}

function choose(person, detail) {
  selection = person
  input.value = person?.name ?? searchText.trim()
  input.readOnly = true
  results.hidden = true
  get('skip').hidden = true
  get('selection').hidden = false
  status.textContent = person ? 'Account selected' : 'No account selected'
  get('chosen').textContent = input.value
  get('detail').textContent = detail
  save.disabled = false
  save.focus({ preventScroll: true })
}

get('skip').onclick = () => choose(null, 'Name only · No account access')
get('change').onclick = () => {
  input.value = searchText
  search()
  input.focus()
}
save.onclick = () => {
  const outcome = !selection ? 'Name saved without linking.' : selection.id === 'alex'
    ? 'Correct match. Alex Chen is linked.' : 'That’s a different instructor. Choose Change to try again.'
  status.textContent = outcome
  save.disabled = true
  get('change').focus({ preventScroll: true })
}
input.oninput = search

for (const { id, title } of concepts) {
  const link = document.createElement('a')
  link.href = '#' + id
  link.textContent = title
  get('concepts').append(link)
}

function reset() {
  concept = concepts.find(item => '#' + item.id === location.hash) ?? concepts[0]
  for (const link of get('concepts').children) {
    if (link.hash === '#' + concept.id) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  get('hint').textContent = concept.hint
  get('copy').hidden = !concept.copy || !navigator.clipboard
  get('copy').textContent = 'Copy'
  get('label').textContent = concept.id === 'handles' ? 'Instructor 2 name or handle' : 'Instructor 2 name'
  input.value = 'Alex'
  search()
  document.querySelector('main').scrollTop = 0
}

get('copy').onclick = async () => {
  const active = concept
  try {
    await navigator.clipboard.writeText(active.copy)
    if (active === concept) get('copy').textContent = 'Copied'
  } catch {
    if (active === concept) get('copy').textContent = 'Copy unavailable'
  }
}
get('reset').insertAdjacentHTML('afterbegin', icon('restart'))
get('reset').onclick = reset
window.onhashchange = reset

// Only the instructor editor is interactive in this mock workspace.
const item = (name, label) => '<div class="rail-item"' +
  (label === 'Manage Session' ? ' aria-current="page"' : '') + '>' + icon(name, 20) + label + '</div>'
get('rail').innerHTML = `
  <div class="brand">DeckSupervisor.ca</div>
  ${item('home', 'Home')}
  <h2>Session</h2>
  ${item('settings', 'Manage Session')}${item('calendar', 'Schematic')}${item('users', 'Rosters')}${item('print', 'Print')}
  <h2>On deck</h2>
  ${item('download', 'Device Exports')}${item('calendar', 'Attendance and Results')}${item('report', 'Report Cards')}${item('note', 'Notes')}
  <h2>Staff</h2>
  ${item('swap', 'Coverage')}${item('users', 'Teams')}
  <h2>Other tools</h2>
  ${item('swap', 'Session Planning')}${item('settings', 'Full Timer Tools')}${item('users', 'Account')}`
get('person').innerHTML = icon('users', 19)
document.querySelector('.search').insertAdjacentHTML('afterbegin', icon('search', 20))
function menu(open) {
  get('rail').classList.toggle('open', open)
  get('shade').hidden = !open
  get('menu').setAttribute('aria-expanded', String(open))
  document.querySelector('main').inert = open
}
get('menu').onclick = () => menu(get('shade').hidden)
get('shade').onclick = () => menu(false)
window.onkeydown = event => { if (event.key === 'Escape') menu(false) }
matchMedia('(max-width: 860px)').onchange = () => menu(false)
reset()
