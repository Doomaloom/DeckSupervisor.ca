export default function mount(root, { rows, levels, total, guest, icon }) {
  const choices = [{ name: 'All levels', count: total }, ...levels]
  root.innerHTML = `
    <style>
      .stacks {display:grid;grid-template-columns:24% minmax(0,1fr);gap:16px;align-items:start}
      .stacks section {background:var(--surface);border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow)}
      .stacks h2 {font-size:16px;font-weight:600;display:flex;align-items:center;gap:8px}
      .stacks header {display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 16px;min-height:52px;border-bottom:1px solid var(--line)}
      .stacks nav {display:grid;gap:4px;padding:8px}
      .stacks button {display:flex;align-items:center;justify-content:space-between;gap:6px;min-height:49px;border:1px solid transparent;background:transparent;border-radius:6px;padding:8px 10px;text-align:left}
      .stacks button:hover {background:var(--wash)}
      .stacks button[aria-pressed=true] {border-color:var(--accent);color:var(--accent);background:var(--wash);font-weight:600}
      .stacks button strong {font-size:17px}
      .stacks small {color:var(--muted);font-size:13px}
      .stacks ul {list-style:none;padding:0;margin:0}
      .stacks li {display:grid;grid-template-columns:minmax(130px,1fr) minmax(0,2.2fr) 80px;align-items:center;gap:12px;padding:10px 16px;min-height:63px}
      .stacks li + li {border-top:1px solid var(--line)}
      .stacks h3 {font-size:15px;font-weight:500;overflow-wrap:anywhere}
      .stacks .amount {text-align:right;line-height:1.2}
      .stacks .amount strong {display:block;font-size:21px}
      .stacks .parts {display:flex;flex-wrap:wrap;gap:4px 12px;font-size:14px;color:var(--muted)}
      .stacks .parts span {display:inline-flex;align-items:center;gap:5px}
      .stacks .parts b {color:var(--ink)}
      .stacks .parts .picked {color:var(--accent);background:var(--wash);font-weight:500;border-radius:5px;padding:4px 8px}
      .stacks .picked b {color:inherit;font-size:17px}
      .stacks .summary {font-size:14px;color:var(--accent);font-weight:500}
      @container (max-width: 760px) {
        .stacks {grid-template-columns:1fr;gap:12px}
        .stacks nav {grid-template-columns:repeat(3,1fr)}
        .stacks button {min-height:44px;padding:6px 8px;font-size:14px}
        .stacks button:first-child {grid-column:1/-1}
      }
      @container (max-width: 550px) {
        .stacks nav {grid-template-columns:repeat(2,1fr)}
        .stacks header {padding:10px 12px;min-height:44px;flex-wrap:wrap}
        .stacks li {grid-template-columns:minmax(0,1fr) auto;gap:4px 8px;padding:10px 12px}
        .stacks .amount {grid-column:2;grid-row:1/3}
        .stacks .parts {gap:4px 10px}
        .stacks h2 {font-size:15px}
      }
    </style>
    <div class="stacks">
      <section>
        <header><h2>${icon('layers')} Level stacks</h2><small>Cards</small></header>
        <nav aria-label="Highlight cards by level">
          ${choices.map(({name, count}) => `
            <button type="button" aria-label="${name}, ${count} ${count === 1 ? 'card' : 'cards'}">
              ${name}<strong>${count}</strong>
            </button>`).join('')}
        </nav>
      </section>
      <section>
        <header><h2>${icon('users')} Instructors</h2><span class="summary" role="status"></span><small>Payroll total</small></header>
        <ul></ul>
      </section>
    </div>`

  const buttons = root.querySelectorAll('.stacks button')
  const summary = root.querySelector('.stacks .summary')
  const list = root.querySelector('.stacks ul')

  function highlight(index) {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)))
    const { name, count } = choices[index]
    const quantities = rows.map(row => index === 0 ? row.total :
      row.levels.find(level => level.name === name)?.count ?? 0)
    const recipients = quantities.filter(quantity => quantity > 0).length
    summary.textContent = `${name} · ${count} ${count === 1 ? 'card' : 'cards'} for ${recipients} ${recipients === 1 ? 'instructor' : 'instructors'}`
    list.innerHTML = rows.map((row, i) => {
      const parts = index === 0 ? row.levels : [{ name, count: quantities[i] }]
      return `
        <li>
          <h3>${row.name}</h3>
          <div class="parts">
            ${parts.map(part => `
              <span class="${index && part.count ? 'picked' : ''}"><b>${part.count}</b> × ${part.name}</span>
            `).join('') || 'No cards'}
          </div>
          <div class="amount">
            <strong aria-label="Payroll total ${row.total}">${row.total}</strong>
            ${guest ? '' : `<small>Saved ${row.saved}</small>`}
          </div>
        </li>`
    }).join('')
  }

  buttons.forEach((button, index) => button.addEventListener('click', () => highlight(index)))
  highlight(0)
}
