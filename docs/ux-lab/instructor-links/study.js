import { accounts, get, start } from './workspace.js'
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

function reset(active) {
  concept = active
  get('hint').textContent = concept.hint
  get('copy').hidden = !concept.copy || !navigator.clipboard
  get('copy').textContent = 'Copy'
  get('label').textContent = concept.id === 'handles' ? 'Instructor 2 name or handle' : 'Instructor 2 name'
  input.value = 'Alex'
  search()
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

document.querySelector('.search').insertAdjacentHTML('afterbegin', icon('search', 20))
start(concepts, reset)
