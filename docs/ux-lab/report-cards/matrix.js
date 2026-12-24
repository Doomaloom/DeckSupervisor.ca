export default function mount(root, { rows, levels, total, savedTotal, guest }) {
  const payroll = (current, previous) => `
    <strong>${current}</strong>
    ${guest ? '' : `<small>Saved ${previous}</small>`}`;
  const countFor = (row, level) => row.levels.find(item => item.name === level.name)?.count ?? 0;
  const cells = row => levels.map((level, index) => {
    const count = countFor(row, level);
    return `<td data-level="${index}">${count || '<span class="mx-zero">0</span>'}</td>`;
  }).join('');
  const everyone = { name: 'All instructors', total, saved: savedTotal, levels };

  root.innerHTML = `
    <style>
      .mx-panel { background:var(--surface); border:1px solid var(--line); border-radius:8px; box-shadow:var(--shadow); }
      .mx-panel table { width:100%; table-layout:fixed; border-spacing:0; text-align:center; }
      .mx-panel th, .mx-panel td { padding:8px 4px; border-bottom:1px solid var(--line); font-weight:500; }
      .mx-panel th:first-child { text-align:left; width:22%; padding-left:16px; overflow-wrap:anywhere; }
      .mx-panel tr > :nth-child(2) { width:12%; border-inline:1px solid var(--line); }
      .mx-panel thead { color:var(--muted); font-size:14px; }
      .mx-panel thead th[data-level] { padding:0; }
      .mx-panel thead button { width:100%; min-height:64px; background:none; border:0; padding:6px; line-height:1.25; color:var(--accent); text-decoration:underline; text-decoration-style:dotted; text-underline-offset:4px; }
      .mx-panel thead button:hover { text-decoration-style:solid; background:var(--wash); }
      .mx-panel thead button:focus-visible { outline-offset:-4px; }
      .mx-panel strong { display:block; font-size:20px; line-height:1.2; }
      .mx-panel small { display:block; font-size:13px; color:var(--muted); font-weight:400; }
      .mx-panel td { font-size:16px; font-weight:600; }
      .mx-panel .mx-zero { font-size:14px; color:var(--muted); font-weight:400; }
      .mx-panel tfoot > tr > * { background:var(--wash); border-bottom:0; font-weight:600; }
      .mx-panel .mx-active { background:var(--wash); box-shadow:inset 2px 0 var(--accent),inset -2px 0 var(--accent); }
      .mx-panel thead .mx-active button, .mx-panel tfoot .mx-active { color:var(--on-action); background:var(--accent); }
      .mx-panel .mx-phone { display:none; }
      .mx-panel .mx-status { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
      @container (max-width:780px) {
        .mx-panel table { display:none; }
        .mx-panel .mx-phone { display:block; }
        .mx-panel label { display:flex; align-items:center; justify-content:space-between; padding:12px; gap:8px; font-weight:500; }
        .mx-panel select { font:inherit; background:var(--surface); color:var(--accent); padding:8px; border:1px solid var(--line); border-radius:6px; min-height:44px; max-width:60%; }
        .mx-panel article { border-top:1px solid var(--line); padding:12px; }
        .mx-panel .mx-heading { display:flex; justify-content:space-between; align-items:baseline; gap:8px; }
        .mx-panel h3 { font-size:16px; font-weight:500; overflow-wrap:anywhere; margin:0; }
        .mx-panel .mx-pay { text-align:right; white-space:nowrap; }
        .mx-panel .mx-items { display:flex; flex-wrap:wrap; gap:6px 14px; margin-top:6px; font-size:14px; align-items:center; color:var(--muted); }
        .mx-panel .mx-items b { color:var(--ink); }
        .mx-panel .mx-highlight { color:var(--accent); background:var(--wash); border-left:3px solid currentColor; padding:3px 7px; font-weight:500; }
        .mx-panel article:last-child { background:var(--wash); }
      }
    </style>
    <div class="mx-panel">
      <table aria-label="Report cards by instructor and level">
        <thead><tr><th scope="col">Instructor</th><th scope="col">Payroll</th>
          ${levels.map(({name}, index) => `<th scope="col" data-level="${index}"><button type="button"
            aria-pressed="false" aria-label="Highlight ${name}">${name}</button></th>`).join('')}
        </tr></thead>
        <tbody>${rows.map(row => `<tr><th scope="row">${row.name}</th>
          <td>${payroll(row.total, row.saved)}</td>${cells(row)}</tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">All instructors</th>
          <td>${payroll(total, savedTotal)}</td>${cells(everyone)}</tr></tfoot>
      </table>
      <div class="mx-phone">
        <label>Highlight<select><option value="-1">All levels</option>
          ${levels.map(({name}, index) => `<option value="${index}">${name}</option>`).join('')}
        </select></label>
        <div class="mx-rows"></div>
      </div>
      <div role="status" class="mx-status"></div>
    </div>`;

  const select = root.querySelector('select');
  const buttons = root.querySelectorAll('thead button');
  function highlight(index) {
    const focus = levels[index];
    select.value = String(index);
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    root.querySelectorAll('[data-level]').forEach(cell =>
      cell.classList.toggle('mx-active', Number(cell.dataset.level) === index));
    root.querySelector('.mx-rows').innerHTML = [...rows, everyone].map(row => {
      const others = row.levels.filter(item => item.name !== focus?.name);
      return `<article>
        <div class="mx-heading"><h3>${row.name}</h3>
          <div class="mx-pay"><strong>Payroll ${row.total}</strong>
            ${guest ? '' : `<small>Saved ${row.saved}</small>`}</div>
        </div>
        <div class="mx-items">
          ${focus ? `<span class="mx-highlight">${focus.name} × ${countFor(row, focus)}</span>` : ''}
          ${others.map(item => `<span>${item.name} <b>× ${item.count}</b></span>`).join('')}
          ${!focus && !row.total ? 'No cards' : ''}
        </div>
      </article>`;
    }).join('');
    root.querySelector('.mx-status').textContent = focus
      ? `${focus.name} highlighted, ${focus.count} ${focus.count === 1 ? 'card' : 'cards'} in total` : 'All levels shown';
  }
  buttons.forEach((button, index) => button.addEventListener('click', () =>
    highlight(button.getAttribute('aria-pressed') === 'true' ? -1 : index)));
  select.addEventListener('change', () => highlight(Number(select.value)));
  highlight(-1);
}
