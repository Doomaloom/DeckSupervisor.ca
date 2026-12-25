export function render({ root, rows, all, state, refresh, editor, icon, small, query, clear }) {
  const pinned = all.find(row => row.code === state.pin) ?? all[0]
  const choices = rows.filter(row => row !== pinned)
  const current = choices.find(row => row.code === state.current)
    ?? choices.find(row => row.level === pinned.level)
    ?? choices[0]
  const index = choices.indexOf(current)
  const results = JSON.stringify([query, rows.map(row => row.code)])
  if (results !== state.results) state.showPin = false
  state.results = results
  state.pin = pinned.code
  state.current = current?.code

  function picker(id, label, list, selected) {
    return `<select id="${id}" aria-label="${label}">${list.map(row =>
      `<option data-open="${row.code}" value="${row.code}" ${row === selected ? 'selected' : ''}>${row.time} · ${row.instructor} · ${row.level} · #${row.code}</option>`
    ).join('')}</select>`
  }
  function step(direction, offset, label) {
    const row = choices[(index + offset + choices.length) % choices.length]
    return `<button id="cmp-${direction}" class="outline" aria-label="${label} match" data-open="${row.code}">${icon(direction)}</button>`
  }

  const showPin = !small || state.showPin || !current
  const showMatch = current && (!small || !state.showPin)
  root.innerHTML = `
    ${small && current ? `<div class="cmp-tabs">
      <button id="cmp-fixed" aria-pressed="${showPin}" data-open="${pinned.code}">Pinned #${pinned.code}</button>
      <button id="cmp-browse" aria-pressed="${showMatch}" data-open="${current.code}">Browse (${choices.length})</button>
    </div>` : ''}
    <div class="cmp-grid">
      ${showPin ? `<section>
        <div class="panel cmp-control">
          <div><strong>Pinned class</strong><span class="muted">${rows.includes(pinned) ? 'All classes' : 'Outside filters'}</span></div>
          ${picker('cmp-pin', 'Choose pinned class', all, pinned)}
        </div>
        ${!current ? '<div class="panel cmp-empty">Only the pinned class matches. <button class="link" id="cmp-clear">Clear filters</button></div>' : ''}
        ${editor(pinned)}
      </section>` : ''}
      ${showMatch ? `<section>
        <div class="panel cmp-control">
          <div><strong>Compare · ${index + 1} of ${choices.length}</strong>
            <button class="link" id="cmp-swap" data-open="${current.code}">${icon('swap', 16)} Pin this class</button>
          </div>
          <div>${picker('cmp-choice', 'Choose comparison class', choices, current)}
            ${choices.length > 1 ? step('left', -1, 'Previous') + step('right', 1, 'Next') : ''}
          </div>
        </div>
        ${editor(current)}
      </section>` : ''}
    </div>`

  function bind(id, action, event = 'onclick') {
    const control = root.querySelector('#' + id)
    if (!control) return
    control[event] = () => {
      action(control.value)
      refresh()
      root.querySelector('#' + id)?.focus({ preventScroll: true })
    }
  }
  bind('cmp-fixed', () => { state.showPin = true })
  bind('cmp-browse', () => { state.showPin = false })
  bind('cmp-pin', code => {
    if (code === state.current) state.current = state.pin
    state.pin = code
  }, 'onchange')
  bind('cmp-choice', code => { state.current = code }, 'onchange')
  bind('cmp-swap', () => {
    state.pin = current.code
    state.current = pinned.code
    state.showPin = true
  })
  for (const direction of ['left', 'right']) {
    const button = root.querySelector('#cmp-' + direction)
    if (button) bind(button.id, () => { state.current = button.dataset.open })
  }
  const reset = root.querySelector('#cmp-clear')
  if (reset) reset.onclick = clear
}
