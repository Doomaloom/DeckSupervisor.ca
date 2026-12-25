import { escape } from './html.js'
export function render({ root, rows, state, refresh, editor, icon, query, match, small }) {
  const results = JSON.stringify([query, ...rows.map(row => row.code)])
  const changed = results !== state.results
  const previousList = root.querySelector('.nav-list')
  if (changed) {
    state.results = results
    state.detail = false
    state.scroll = 0
  } else if (previousList && !small) {
    state.scroll = previousList.scrollTop
  }

  const index = Math.max(0, rows.findIndex(row => row.code === state.code))
  const active = rows[index]
  state.code = active.code
  const showList = !small || !state.detail
  const showEditor = !small || state.detail

  function entry(row, i) {
    const count = row.students.filter(student => !student.waitlist).length
    const student = query && row.students.find(student =>
      match(student.name))
    const heading = row.time !== rows[i - 1]?.time
      ? `<h3 class="nav-time">${row.time}</h3>` : ''
    return `${heading}
      <button class="nav-entry" data-open="${row.code}" aria-current="${i === index}">
        <span class="nav-info">
          <strong>${row.title}</strong>
          <span>${row.instructor} · #${row.code}</span>
          ${student ? `<span class="nav-match">${escape(student.name)}</span>` : ''}
        </span>
        <span class="nav-count" aria-label="${count} enrolled">${icon('users', 15)} ${count}</span>
        ${small ? icon('right', 16) : ''}
      </button>`
  }

  function step(direction, label, symbol) {
    const target = rows[index + direction]
    return `<button class="nav-step" aria-label="${label} class" title="${label} class"
      ${target ? `data-open="${target.code}"` : 'disabled'}>${icon(symbol)}</button>`
  }

  root.innerHTML = `<div class="nav-layout">
    ${showList ? `<nav class="nav-list panel" aria-label="Classes by start time">
      ${rows.map(entry).join('')}
    </nav>` : ''}
    ${showEditor ? `<div class="nav-detail">
      <div class="nav-bar">
        ${small ? `<button class="nav-back link">${icon('left')} Back</button>` : ''}
        <span aria-live="polite">Class ${index + 1} of ${rows.length}</span>
        <div class="nav-steps">
          ${step(-1, 'Previous', 'left')}
          ${step(1, 'Next', 'right')}
        </div>
      </div>
      ${editor(active)}
    </div>` : ''}
  </div>`

  const list = root.querySelector('.nav-list')
  const selected = () => root.querySelector('.nav-entry[aria-current=true]')
  if (list && !small) {
    list.scrollTop = state.scroll || 0
    const rect = selected().getBoundingClientRect()
    const bounds = list.getBoundingClientRect()
    const header = list.querySelector('.nav-time').offsetHeight
    if (rect.top < bounds.top + header) list.scrollTop += rect.top - bounds.top - header
    if (rect.bottom > bounds.bottom) list.scrollTop += rect.bottom - bounds.bottom
  }

  function open(code, fromList) {
    state.code = code
    state.detail = true
    refresh()
    if (small && fromList) {
      const back = root.querySelector('.nav-back')
      back.focus({ preventScroll: true })
      root.scrollIntoView({ block: 'start' })
    } else if (fromList) {
      selected().focus({ preventScroll: true })
    } else {
      root.querySelectorAll('.nav-step')[rows.findIndex(row => row.code === code) > index ? 1 : 0]
        .focus({ preventScroll: true })
      if (!root.querySelector('.nav-step:focus')) root.querySelector('.nav-step:enabled')?.focus()
    }
  }

  root.querySelectorAll('[data-open]').forEach(button => {
    button.onclick = () => open(button.dataset.open, button.classList.contains('nav-entry'))
  })
  if (list) {
    list.onkeydown = event => {
      const i = rows.findIndex(row => row.code === event.target.dataset.open)
      if (i < 0 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
      event.preventDefault()
      const next = rows[i + (event.key === 'ArrowDown' ? 1 : -1)]
      if (!next) return
      if (small) list.querySelector(`[data-open="${next.code}"]`).focus()
      else open(next.code, true)
    }
  }
  const back = root.querySelector('.nav-back')
  if (back) {
    back.onclick = () => {
      state.detail = false
      refresh()
      selected().focus({ preventScroll: true })
      selected().scrollIntoView({ block: 'center' })
    }
  }
}
