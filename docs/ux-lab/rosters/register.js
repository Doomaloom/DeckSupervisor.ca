import { escape } from './html.js'
export function render({ root, rows, state, refresh, editor, icon, query, match }) {
  const open = state.open ??= new Set()
  const groups = new Map()
  for (const row of rows) {
    if (!groups.has(row.time)) groups.set(row.time, [])
    groups.get(row.time).push(row)
  }

  function entry(row) {
    const { code, instructor, title, students } = row
    const expanded = open.has(code)
    const waiting = students.filter(student => student.waitlist).length
    const matches = query ? students.filter(student => match(student.name)) : []
    return `
      <div class="entry">
        <button class="summary columns" data-open="${code}" aria-expanded="${expanded}"
                aria-controls="register-${code}">
          <span class="teacher">${instructor}</span>
          <span class="course">${title}</span>
          <span class="number">#${code}</span>
          <span class="enrolled">${students.length - waiting} <span>enrolled</span></span>
          <span class="waiting">${waiting} <span>waitlisted</span></span>
          <span class="toggle" aria-hidden="true">${icon(expanded ? 'up' : 'down', 16)}</span>
          ${matches.length ? `<span class="matches">${matches.map(student =>
            escape(student.name) + (student.waitlist ? ' (waitlist)' : '')).join(' · ')}</span>` : ''}
        </button>
        <div id="register-${code}" class="detail" ${expanded ? '' : 'hidden'}>
          ${expanded ? editor(row) : ''}
        </div>
      </div>`
  }

  root.innerHTML = Array.from(groups, ([time, group]) => `
    <section class="panel slot">
      <h3>${time}</h3>
      <div class="columns legend" aria-hidden="true">
        <span>Instructor</span><span>Level</span><span>Code</span>
        <span>Enrolled</span><span>Waitlist</span>
      </div>
      ${group.map(entry).join('')}
    </section>`).join('')

  for (const button of root.querySelectorAll('[data-open]')) {
    button.onclick = () => {
      const code = button.dataset.open
      if (open.has(code)) open.delete(code)
      else open.add(code)
      refresh()
      root.querySelector(`[data-open="${code}"]`)?.focus({ preventScroll: true })
    }
  }
}
