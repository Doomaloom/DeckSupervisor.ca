import { accounts, get, start } from '../workspace.js'
import { icon } from '../../report-cards/icons.js'
import { render as list } from './list.js'
import { render as chips } from './chips.js'
import { render as group } from './group.js'
import { render as tiles } from './tiles.js'
import { render as inline } from './inline.js'

const concepts = [
  { id: 'list', title: 'Rows', render: list },
  { id: 'chips', title: 'Chips', render: chips },
  { id: 'group', title: 'Grouped', render: group },
  { id: 'tiles', title: 'Tiles', render: tiles },
  { id: 'inline', title: 'Inline', render: inline },
]

document.title = 'Instructor field · DEC-92 · DeckSupervisor.ca'
document.querySelector('.lab span').textContent = 'Field study'
get('hint').textContent = 'Pick the Alex Chen who worked at Cedar Pool. Tap the name again to edit.'
get('copy').hidden = true
get('skip').remove()
document.querySelector('.editor').innerHTML = `
  <label for="query" id="label">Instructor 2 name</label>
  <div id="picker">
    <div class="entry">
      <div class="typing">
        ${icon('search', 19)}
        <input id="query" role="combobox" aria-autocomplete="list" aria-controls="choices" aria-describedby="message"
          aria-expanded="false" placeholder="Find an instructor" autocomplete="off" spellcheck="false">
        <button id="toggle" aria-label="Toggle suggestions" tabindex="-1">${icon('down')}</button>
      </div>
      <div id="message" role="status"></div>
      <div id="choices" role="listbox" aria-label="Instructor accounts">
        <div id="matches"></div>
        <div id="fallback"></div>
      </div>
    </div>
    <button id="edit" hidden>
      <span class="identity">${icon('check')}<strong id="name"></strong><span id="clue"></span></span>
      ${icon('down')}
    </button>
  </div>
  <div id="status" role="status"></div>`

const picker = get('picker')
const entry = picker.querySelector('.entry')
const input = get('query')
const matchesList = get('matches')
const edit = get('edit')
const save = get('save')
const status = get('status')
let concept
let selection
let matches
let state
let options
let active

function highlight(index) {
  options[active]?.setAttribute('aria-selected', 'false')
  active = index
  const current = options[index]
  if (!current) return input.removeAttribute('aria-activedescendant')
  current.setAttribute('aria-selected', 'true')
  input.setAttribute('aria-activedescendant', current.id)
  current.scrollIntoView({ block: 'nearest' })
}

function option(label, action) {
  const row = document.createElement('div')
  row.id = 'option-' + options.length
  row.className = 'pick-option'
  row.setAttribute('role', 'option')
  row.setAttribute('aria-label', label)
  row.setAttribute('aria-selected', 'false')
  row.onmousedown = event => event.preventDefault()
  row.onclick = () => {
    input.focus({ preventScroll: true })
    action()
  }
  matchesList.append(row)
  options.push(row)
  return row
}

function expand(open) {
  input.setAttribute('aria-expanded', String(open))
  get('choices').hidden = !open
  const guidance = !open || matches.length ? '' : input.value.trim().length < 2
    ? 'Type at least two characters to search.' : 'No matching accounts.'
  if (get('message').textContent !== guidance) get('message').textContent = guidance
  highlight(-1)
}

function refresh() {
  matchesList.replaceChildren()
  get('fallback').replaceChildren()
  options = []
  const query = input.value.trim()
  matches = query.length < 2 ? [] : accounts.filter(person =>
    person.name.toLowerCase().includes(query.toLowerCase()))
  expand(true)
  if (matches.length) {
    concept.render({ list: matchesList, matches, query, option, choose, icon, state, refresh })
  }
  if (query) {
    const label = 'Keep “' + query + '” as a name only'
    const fallback = option(label, () => choose(null))
    fallback.classList.add('unlinked')
    fallback.textContent = label
    get('fallback').append(fallback)
  }
  if (state.group || state.index !== undefined) {
    highlight(state.group ? 1 : 0)
  }
}

function choose(person) {
  selection = person
  expand(false)
  entry.hidden = true
  edit.hidden = false
  get('name').textContent = person?.name ?? input.value.trim()
  get('clue').textContent = person ? person.pool || person.masked : 'Name only'
  edit.setAttribute('aria-label', 'Edit ' + get('name').textContent + ', ' + get('clue').textContent)
  edit.classList.toggle('name-only', !person)
  save.disabled = false
  edit.focus({ preventScroll: true })
}

function begin(query) {
  state = {}
  selection = null
  save.disabled = true
  status.textContent = ''
  edit.hidden = true
  entry.hidden = false
  input.value = query
  refresh()
}

edit.onclick = () => {
  begin(input.value)
  input.focus()
  input.select()
}
edit.onkeydown = event => {
  if (event.key === 'Backspace' || event.key === 'Delete') {
    event.preventDefault()
    edit.click()
  }
}
input.oninput = () => begin(input.value)
input.onclick = () => {
  if (get('choices').hidden) refresh()
}
get('toggle').onmousedown = event => event.preventDefault()
get('toggle').onclick = () => {
  input.focus()
  if (get('choices').hidden) refresh()
  else expand(false)
}
picker.onfocusout = event => {
  if (!picker.contains(event.relatedTarget)) expand(false)
}
document.addEventListener('pointerdown', event => {
  if (!picker.contains(event.target)) expand(false)
})

function nextIndex(index, step, count) {
  if (index === -1) return step === 1 ? 0 : count - 1
  return (index + step + count) % count
}

input.onkeydown = event => {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    if (state.group) {
      state = {}
      refresh()
      highlight(0)
    } else expand(false)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    if (get('choices').hidden) refresh()
    else options[active]?.click()
    return
  }
  if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
  event.preventDefault()
  if (get('choices').hidden) refresh()
  const step = event.key === 'ArrowDown' ? 1 : -1
  if (concept.id === 'inline' && matches.length) {
    // Inline shows one account at a time. The name-only choice follows the last account.
    const fallback = options.length - 1
    const current = active === fallback ? matches.length : state.index ?? -1
    const next = nextIndex(current, step, matches.length + 1)
    if (next === matches.length) return highlight(fallback)
    state.index = next
    refresh()
  } else if (options.length) {
    highlight(nextIndex(active, step, options.length))
  }
}

save.onclick = () => {
  status.textContent = !selection ? 'Name saved without linking.' : selection.id === 'alex'
    ? 'Correct match. Alex Chen is linked.' : 'That’s a different instructor. Tap the name to try again.'
  save.disabled = true
}

start(concepts, current => {
  concept = current
  picker.className = 'picker ' + current.id
  begin('Alex')
})
