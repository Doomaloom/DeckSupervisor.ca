export function render({ root, rows, all, state, refresh, editor, icon, small }) {
  const instructors = [...new Set(all.map(row => row.instructor))]
  const times = [...new Set(all.map(row => row.time))]
  const matches = new Set(rows.map(row => row.code))
  const filtered = rows.length < all.length
  const selected = rows.find(row => row.code === state.code)
  if (!selected) state.code = null

  function cell(row) {
    const active = selected === row
    const count = row.students.filter(student => !student.waitlist).length
    const label = `${row.time}, ${row.instructor}, ${row.level}, course ${row.code}, ${count} enrolled`
    return `<button class="tt-class" data-open="${row.code}" aria-label="${label}"
      aria-expanded="${active}" ${matches.has(row.code) ? '' : 'disabled'}>
      ${small ? `<span class="tt-name">${row.instructor}</span>` : ''}
      <strong>${row.level}</strong>
      <span class="tt-details">#${row.code}<span>${icon('users', 14)} ${count}</span></span>
    </button>`
  }

  function slot(time) {
    const group = all.filter(row => row.time === time)
    const open = selected?.time === time
    const cells = instructors.map(name => cell(group.find(row => row.instructor === name)))
    return `<section aria-label="${time}">
      <div class="tt-grid">
        <div class="tt-time"><strong>${time}</strong><span>${group[0].end}</span></div>
        ${cells.join('')}
      </div>
      ${open ? `<div class="tt-roster">${editor(selected)}</div>` : ''}
    </section>`
  }

  root.innerHTML = `<div class="panel tt-board ${filtered ? 'tt-filtered' : ''} ${small ? 'tt-mobile' : ''}">
    ${small ? '' : `<div class="tt-grid tt-head"><span>Time</span>
      ${instructors.map(name => `<span>${name}</span>`).join('')}</div>`}
    ${times.map(slot).join('')}
  </div>`

  for (const button of root.querySelectorAll('.tt-class')) {
    button.onclick = () => {
      const code = button.dataset.open
      const top = button.getBoundingClientRect().top
      state.code = state.code === code ? null : code
      refresh()
      const replacement = root.querySelector(`[data-open="${code}"]`)
      replacement.focus({ preventScroll: true })
      if (replacement.getBoundingClientRect().top < top - 1) {
        replacement.scrollIntoView({ block: 'center' })
      }
    }
  }
}
