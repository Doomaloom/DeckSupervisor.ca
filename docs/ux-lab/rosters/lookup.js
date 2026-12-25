import { escape } from './html.js'
export function render({ root, rows, state, refresh, editor, icon, query, match, small }) {
  const entries = rows.flatMap(row => row.students.map(student => ({ row, student })))
  const names = entries.filter(({ student }) => match(student.name))
  // A class code or instructor search can return classes without a name match.
  const people = (names.length ? names : entries)
    .sort((a, b) => a.student.name.localeCompare(b.student.name))

  const filter = JSON.stringify([query, ...rows.map(row => row.code)])
  if (filter !== state.filter) {
    state.filter = filter
    state.detail = false
    state.person = undefined
    state.scroll = 0
  } else {
    state.scroll = root.querySelector('.people')?.scrollTop ?? state.scroll
  }
  const active = people.find(entry => entry.student.id === state.person) ?? people[0]
  state.person = active.student.id

  function person({ student, row }, index) {
    const initials = student.name.split(' ').map(part => part[0]).join('')
    return `<button class="person" data-open="${row.code}" aria-current="${!small && active === people[index]}">
      <span class="initials" aria-hidden="true">${escape(initials)}</span>
      <span class="identity">
        <strong>${escape(student.name)}</strong>
        <span>${row.title} · ${row.time}</span>
        <span>${row.instructor} · #${row.code}</span>
        ${student.waitlist ? '<span class="waiting">Waitlisted</span>' : ''}
      </span>
      ${icon('right', 16)}
    </button>`
  }

  root.innerHTML = `<div class="lookup-layout">
    ${!small || !state.detail ? `<section class="panel directory">
      <h3>Swimmers <span aria-live="polite">${people.length}</span></h3>
      <div class="people">${people.map(person).join('')}</div>
    </section>` : ''}
    ${!small || state.detail ? `<div class="lookup-detail">
      ${small ? `<button class="link return">${icon('left')} Back to swimmers</button>` : ''}
      ${editor(active.row)}
    </div>` : ''}
  </div>`

  const selected = [...root.querySelectorAll('.sheet-row')].find(el => el.dataset.name === active.student.name)
  selected?.classList.add('sheet-match', 'chosen')
  const list = root.querySelector('.people')
  if (list) {
    list.scrollTop = state.scroll
    list.querySelectorAll('.person').forEach((button, index) => {
      button.onclick = () => {
        state.person = people[index].student.id
        state.detail = true
        refresh()
        if (small) {
          root.querySelector('.return').focus({ preventScroll: true })
          root.scrollIntoView({ block: 'start' })
        } else {
          root.querySelector('.person[aria-current=true]').focus({ preventScroll: true })
        }
      }
    })
  }
  const back = root.querySelector('.return')
  if (back) {
    back.onclick = () => {
      state.detail = false
      refresh()
      root.querySelectorAll('.person')[people.indexOf(active)].focus()
    }
  }
}
