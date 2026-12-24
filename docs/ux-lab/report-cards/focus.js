export default function mount(root, { rows, guest, icon }) {
  const start = Math.max(0, rows.findIndex(row => row.name === 'Maya Chen'))
  root.innerHTML = `
    <style>
      .rc-focus {
        display: grid;
        grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
        column-gap: 16px;
        color: var(--ink);
      }
      .rc-focus .rf-heading, .rc-focus .rf-person {
        grid-column: 1;
        display: grid;
        grid-template-columns: minmax(0, 1fr) 72px 24px;
        align-items: center;
        text-align: left;
        gap: 8px;
        background: var(--surface);
        padding: 10px 16px;
        border: 1px solid var(--line);
      }
      .rc-focus .rf-heading {
        border-radius: 8px 8px 0 0;
        font-weight: 500;
        font-size: 14px;
        color: var(--muted);
        min-height: 48px;
      }
      .rc-focus .rf-person {
        border-top: 0;
        min-height: 65px;
        font-size: 16px;
        font-weight: 500;
        overflow-wrap: anywhere;
      }
      .rc-focus .rf-person:last-of-type { border-radius: 0 0 8px 8px }
      .rc-focus .rf-person:hover, .rc-focus .rf-person[aria-pressed=true] {
        color: var(--accent);
        background: var(--wash);
      }
      .rc-focus .rf-person[aria-pressed=true] { box-shadow: inset 4px 0 var(--accent) }
      .rc-focus .rf-person:focus-visible { z-index: 1 }
      .rc-focus .rf-number { text-align: right }
      .rc-focus .rf-number strong { display: block; font-size: 20px; line-height: 1.2 }
      .rc-focus .rf-number small { display: block; color: var(--muted); font-weight: 400; font-size: 13px }
      .rc-focus .rf-person svg { justify-self: end }
      .rc-focus .rf-pane {
        grid-column: 2;
        grid-row: 1 / span ${rows.length + 1};
        background: var(--surface);
        border-radius: 8px;
        border: 1px solid var(--line);
        box-shadow: var(--shadow);
        display: flex;
        flex-direction: column;
      }
      .rc-focus .rf-top, .rc-focus .rf-nav, .rc-focus .rf-line {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .rc-focus .rf-top { padding: 20px; border-bottom: 1px solid var(--line) }
      .rc-focus .rf-caption { color: var(--accent); font-size: 14px; font-weight: 500; display: flex; gap: 6px; align-items: center }
      .rc-focus h3 { font-size: 22px; margin-top: 5px; overflow-wrap: anywhere }
      .rc-focus .rf-total { color: var(--muted); text-align: right; font-size: 14px; white-space: nowrap }
      .rc-focus .rf-total strong { display: block; font-size: 30px; line-height: 1.2; color: var(--ink) }
      .rc-focus .rf-list { margin: 0; padding: 6px 20px 18px; list-style: none }
      .rc-focus .rf-line { padding: 12px 0; font-size: 17px }
      .rc-focus .rf-line + .rf-line { border-top: 1px solid var(--line) }
      .rc-focus .rf-line strong {
        color: var(--accent);
        background: var(--wash);
        font-size: 22px;
        min-width: 46px;
        text-align: center;
        padding: 4px 8px;
        border-radius: 6px;
      }
      .rc-focus .rf-empty { padding: 24px 20px; color: var(--muted) }
      .rc-focus .rf-nav { margin-top: auto; border-top: 1px solid var(--line); padding: 12px 16px; color: var(--muted); font-size: 14px }
      .rc-focus .rf-nav button {
        display: flex;
        align-items: center;
        gap: 4px;
        min-height: 42px;
        border: 1px solid var(--line);
        border-radius: 6px;
        background: var(--surface);
        color: var(--accent);
        padding: 8px 10px;
        font-weight: 500;
      }
      .rc-focus .rf-nav button:hover { background: var(--wash) }
      @container (max-width: 690px) {
        .rc-focus { display: block }
        .rc-focus .rf-heading, .rc-focus .rf-person { width: 100%; padding: 8px 12px; min-height: 52px }
        .rc-focus .rf-person[aria-pressed=true] svg { transform: rotate(90deg) }
        .rc-focus .rf-person[aria-pressed=true] { border-radius: 0 }
        .rc-focus .rf-pane { border-radius: 0; border-top: 0; box-shadow: inset 4px 0 var(--accent) }
        .rc-focus .rf-top, .rc-focus .rf-nav { padding: 10px 12px 10px 16px }
        .rc-focus .rf-list { padding: 4px 14px 4px 16px }
        .rc-focus .rf-line { padding: 6px 0; font-size: 16px }
        .rc-focus .rf-nav { gap: 4px; font-size: 13px }
        .rc-focus .rf-nav button { padding: 6px }
      }
    </style>
    <div class="rc-focus">
      <div class="rf-heading"><span>Instructor</span><span class="rf-number">Payroll</span></div>
      ${rows.map(row => `
        <button type="button" class="rf-person" aria-controls="rf-handout"
          aria-label="${row.name}, payroll ${row.total}${guest ? '' : ', saved ' + row.saved}, show handout">
          <span>${row.name}</span>
          <span class="rf-number"><strong>${row.total}</strong>${guest ? '' : `<small>Saved ${row.saved}</small>`}</span>
          ${icon('right')}
        </button>`).join('')}
      <section class="rf-pane" id="rf-handout" aria-label="Handout">
        <div class="rf-detail" aria-live="polite" aria-atomic="true"></div>
        <div class="rf-nav">
          <button type="button" aria-label="Previous instructor">${icon('left', 16)} Previous</button>
          <span></span>
          <button type="button" aria-label="Next instructor">Next ${icon('right', 16)}</button>
        </div>
      </section>
    </div>`

  const people = root.querySelectorAll('.rf-person')
  const pane = root.querySelector('.rf-pane')
  const [previous, next] = pane.querySelectorAll('button')
  let current = start

  function select(index, control) {
    current = (index + rows.length) % rows.length
    const row = rows[current]
    people.forEach((button, i) => button.setAttribute('aria-pressed', String(i === current)))
    // Keeping the detail beside its trigger in DOM order also places it inline on phones.
    people[current].after(pane)
    pane.querySelector('.rf-detail').innerHTML = `
      <div class="rf-top">
        <div><p class="rf-caption">${icon('cards')} Handout</p><h3>${row.name}</h3></div>
        <div class="rf-total"><strong>${row.total}</strong>Total cards</div>
      </div>
      ${row.levels.length ? `<ul class="rf-list" aria-label="Cards by level">
        ${row.levels.map(level => `<li class="rf-line"><span>${level.name}</span><strong>${level.count}</strong></li>`).join('')}
      </ul>` : '<p class="rf-empty">No cards to hand out.</p>'}`
    pane.querySelector('.rf-nav span').textContent = `${current + 1} of ${rows.length}`
    control?.focus({ preventScroll: true })
    if (control) pane.scrollIntoView({ block: 'nearest' })
  }

  people.forEach((button, i) => button.onclick = () => select(i, button))
  previous.onclick = () => select(current - 1, previous)
  next.onclick = () => select(current + 1, next)
  select(start)
}
