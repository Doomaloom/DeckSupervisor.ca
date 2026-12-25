import { icon } from '../report-cards/icons.js'

export const accounts = [
  { id: 'alex', name: 'Alex Chen', email: 'alex.c@example.org', masked: 'al••.c@example.org',
    handle: '@alexswims', code: '4826', alias: 'Alex C.', pool: 'Cedar Pool', term: 'Fall 2026', classes: 'Splash 3 · Saturdays' },
  { id: 'chen', name: 'Alex Chen', email: 'achen27@example.org', masked: 'ac•••27@example.org',
    handle: '@chen27', code: '8204', alias: 'Lex', pool: 'Bayview Pool', term: 'Summer 2026', classes: 'Splash 6 · Fridays' },
  { id: 'wong', name: 'Alex Chen-Wong', email: 'alex.wong@example.org', masked: 'al•••ng@example.org',
    handle: '@alexw', code: '4933', alias: 'Alex W.', pool: '', term: '', classes: '' },
  { id: 'clarke', name: 'Alexis Clarke', email: 'aclarke@example.org', masked: 'ac•••ke@example.org',
    handle: '@clarke', code: '2675', alias: 'Alexis', pool: '', term: '', classes: '' },
]

export const get = id => document.getElementById(id)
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

export function start(concepts, show) {
  for (const { id, title } of concepts) {
    const link = document.createElement('a')
    link.href = '#' + id
    link.textContent = title
    get('concepts').append(link)
  }

  function reset() {
    const active = concepts.find(item => '#' + item.id === location.hash) ?? concepts[0]
    for (const link of get('concepts').children) {
      if (link.hash === '#' + active.id) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    }
    show(active)
    document.querySelector('main').scrollTop = 0
  }

  get('reset').insertAdjacentHTML('afterbegin', icon('restart'))
  get('reset').onclick = reset
  window.onhashchange = reset
  reset()
}
