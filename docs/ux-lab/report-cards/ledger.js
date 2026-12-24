export default function mount(root, { rows, guest, saved }) {
  const prior = row => saved ? row.total : row.saved
  const difference = row => row.total - prior(row)
  const changes = !guest && rows.filter(difference).length

  root.innerHTML = `
    <style>
      .ledger {
        background: var(--surface);
        border: 1px solid var(--line);
        border-radius: 8px;
        box-shadow: var(--shadow);
        color: var(--ink);
      }
      .ledger-tools, .ledger-tools label {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 10px;
      }
      .ledger-tools { justify-content: space-between; padding: 10px 16px; }
      .ledger-tools label { font-size: 14px; font-weight: 500; }
      .ledger-tools select {
        background: var(--surface);
        color: inherit;
        border: 1px solid var(--line);
        border-radius: 6px;
        padding: 8px;
        font: inherit;
        cursor: pointer;
        max-width: 100%;
      }
      .ledger-tools input { width: 18px; height: 18px; accent-color: var(--accent); margin: 0; }
      .ledger-tools label:has(input) { cursor: pointer; min-height: 36px; }
      .ledger table { width: 100%; border-collapse: collapse; text-align: left; }
      .ledger th, .ledger td { padding: 10px 14px; border-top: 1px solid var(--line); }
      .ledger thead { color: var(--muted); background: var(--wash); font-size: 14px; }
      .ledger th { font-weight: 500; }
      .ledger tbody th { width: 21%; overflow-wrap: anywhere; }
      .ledger tbody tr { height: 60px; }
      .ledger tbody tr:hover { background: var(--wash); }
      .ledger .ledger-num { text-align: right; width: 1%; white-space: nowrap; }
      .ledger .ledger-pay { color: var(--accent); }
      .ledger td.ledger-pay { font-size: 22px; font-weight: 700; }
      .ledger-alt { color: var(--muted); }
      .ledger-delta { color: var(--ink); font-weight: 600; }
      .ledger .ledger-detail { padding-left: 26px; }
      .ledger-levels { display: flex; flex-wrap: wrap; gap: 4px 0; margin: 0; padding: 0; list-style: none; }
      .ledger-levels li { font-size: 14px; color: var(--muted); white-space: nowrap; }
      .ledger-levels li + li::before {
        content: ''; display: inline-block; height: 1em; vertical-align: middle;
        border-left: 1px solid var(--line); margin: 0 11px;
      }
      .ledger-levels b { color: var(--ink); margin-right: 5px; font-size: 15px; }
      .ledger-mobile { display: none; }
      @container (max-width: 740px) {
        .ledger-tools { padding: 12px; gap: 4px 14px; }
        .ledger table, .ledger tbody { display: block; }
        .ledger thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
        .ledger tbody tr {
          display: grid; grid-template-columns: 1fr auto auto; height: auto;
          align-items: center; gap: 6px 12px; padding: 12px;
          border-top: 1px solid var(--line);
        }
        .ledger tbody th, .ledger tbody td.ledger-num, .ledger tbody td.ledger-detail {
          border: 0; width: auto; padding: 0;
        }
        .ledger tbody th { grid-column: 1 / 3; font-size: 16px; }
        .ledger-mobile { display: inline; font-size: 13px; font-weight: 400; color: var(--muted); }
        .ledger-alt { font-size: 14px; }
        .ledger tbody .ledger-alt { text-align: left; }
        .ledger tbody td.ledger-pay + td { grid-column: 1 / 3; justify-self: start; }
        .ledger tbody td.ledger-pay + td + td { justify-self: end; }
        .ledger-detail { grid-column: 1 / -1; }
      }
    </style>
    <section class="ledger" aria-label="Instructor payroll">
      <div class="ledger-tools">
        <label>Sort by
          <select>
            <option value="name">Instructor (A–Z)</option>
            <option value="high">Payroll (high to low)</option>
            <option value="low">Payroll (low to high)</option>
          </select>
        </label>
        ${changes ? `<label><input type="checkbox"> Show changes first (${changes})</label>` : ''}
      </div>
      <table role="table" aria-label="Report cards by instructor">
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">Instructor</th>
          <th scope="col" role="columnheader" class="ledger-num ledger-pay">Payroll</th>
          ${guest ? '' : `<th scope="col" role="columnheader" class="ledger-num">Saved</th>
            <th scope="col" role="columnheader" class="ledger-num">Change</th>`}
          <th scope="col" role="columnheader" class="ledger-detail">Cards by level</th>
        </tr></thead>
        <tbody role="rowgroup"></tbody>
      </table>
    </section>`

  const sort = root.querySelector('select')
  const changedFirst = root.querySelector('input')
  const body = root.querySelector('tbody')

  function render() {
    const direction = { name: 0, high: -1, low: 1 }[sort.value]
    const ordered = [...rows].sort((a, b) => {
      if (changedFirst?.checked && Boolean(difference(a)) !== Boolean(difference(b))) {
        return difference(a) ? -1 : 1
      }
      return direction * (a.total - b.total) || a.name.localeCompare(b.name)
    })
    body.innerHTML = ordered.map(row => {
      const delta = difference(row)
      return `<tr role="row">
        <th role="rowheader" scope="row">${row.name}</th>
        <td role="cell" class="ledger-num ledger-pay"><span class="ledger-mobile" aria-hidden="true">Payroll </span>${row.total}</td>
        ${guest ? '' : `
          <td role="cell" class="ledger-num ledger-alt"><span class="ledger-mobile" aria-hidden="true">Saved </span>${prior(row)}</td>
          <td role="cell" class="ledger-num ledger-alt ${delta ? 'ledger-delta' : ''}"><span class="ledger-mobile" aria-hidden="true">Change </span>${delta > 0 ? '+' : ''}${delta}</td>`}
        <td role="cell" class="ledger-detail">
          ${row.levels.length ? `<ul class="ledger-levels">${row.levels.map(level =>
            `<li><b>${level.count}</b> ${level.name}</li>`).join('')}</ul>` : '<span class="ledger-alt">No cards</span>'}
        </td>
      </tr>`
    }).join('')
  }

  sort.addEventListener('change', render)
  changedFirst?.addEventListener('change', render)
  render()
}
