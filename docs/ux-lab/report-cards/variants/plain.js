export default function mount(root, { rows }) {
    function instructor(row) {
        return `
            <article aria-labelledby="plain-${row.id}">
                <div class="plain-heading">
                    <h3 id="plain-${row.id}">${row.name}</h3>
                    <div class="plain-payroll" role="group" aria-label="Payroll total for ${row.name}: ${row.total}">
                        Payroll <strong>${row.total}</strong>
                    </div>
                </div>
                ${row.levels.length ? `
                    <dl>${row.levels.map(level => `
                        <div><dt>${level.name}</dt><dd>${level.count}</dd></div>
                    `).join('')}</dl>
                ` : '<p>No cards needed</p>'}
            </article>`;
    }

    root.innerHTML = `
        <style>
            .rc-plain {
                display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px;
                font-variant-numeric: tabular-nums;
            }
            .rc-plain article {
                background: var(--surface); color: var(--ink); padding: 16px 18px 18px;
                border: 1px solid var(--line); border-radius: 8px;
            }
            .rc-plain .plain-heading, .rc-plain dl div {
                display: flex; align-items: baseline; justify-content: space-between; gap: 12px;
            }
            .rc-plain .plain-heading { margin-bottom: 14px; }
            .rc-plain h3 { font-size: 17px; font-weight: 600; overflow-wrap: anywhere; }
            .rc-plain .plain-payroll {
                display: flex; align-items: baseline; gap: 8px;
                color: var(--muted); font-size: 14px;
            }
            .rc-plain strong { color: var(--accent); font-size: 24px; font-weight: 700; line-height: 1.1; }
            .rc-plain dl { display: grid; gap: 7px; margin: 0; }
            .rc-plain dt, .rc-plain p { color: var(--muted); }
            .rc-plain dd { margin: 0; font-weight: 500; }
            @container (max-width: 920px) {
                .rc-plain { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            }
            @container (max-width: 610px) {
                .rc-plain { grid-template-columns: minmax(0, 1fr); }
            }
        </style>
        <div class="rc-plain">${rows.map(instructor).join('')}</div>`;
}
