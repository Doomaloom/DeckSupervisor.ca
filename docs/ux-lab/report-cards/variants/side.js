export default function mount(root, { rows }) {
    function instructor(row) {
        return `
            <article aria-labelledby="side-${row.id}">
                <dl class="side-payroll">
                    <dt>Payroll</dt>
                    <dd>${row.total}</dd>
                </dl>
                <div class="side-details">
                    <h3 id="side-${row.id}">${row.name}</h3>
                    ${row.levels.length ? `
                        <dl class="side-levels">${row.levels.map(level => `
                            <div><dt>${level.name}</dt><dd>${level.count}</dd></div>
                        `).join('')}</dl>
                    ` : '<p>No cards needed</p>'}
                </div>
            </article>`;
    }

    root.innerHTML = `
        <style>
            .rc-side {
                display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px;
                font-variant-numeric: tabular-nums;
            }
            .rc-side article {
                display: grid; grid-template-columns: minmax(78px, max-content) minmax(0, 1fr);
                background: var(--surface); border: 1px solid var(--line); border-radius: 8px;
                padding: 16px 16px 16px 0;
            }
            .rc-side dl, .rc-side dd { margin: 0; }
            .rc-side .side-payroll {
                display: flex; flex-direction: column; align-items: center; justify-content: center;
                gap: 3px; padding: 0 12px; border-right: 1px solid var(--line);
                color: var(--muted); font-size: 13px;
            }
            .rc-side .side-payroll dd {
                order: -1; color: var(--accent); font-size: 34px; font-weight: 600; line-height: 1.1;
            }
            .rc-side .side-details { padding-left: 16px; align-self: center; overflow-wrap: anywhere; }
            .rc-side h3 { font-size: 17px; font-weight: 600; margin-bottom: 7px; }
            .rc-side .side-levels { display: grid; gap: 3px; }
            .rc-side .side-levels div { display: flex; justify-content: space-between; gap: 12px; }
            .rc-side .side-levels dt, .rc-side p { color: var(--muted); }
            .rc-side .side-levels dd { font-weight: 500; flex-shrink: 0; }
            @container (max-width: 890px) {
                .rc-side { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            }
            @container (max-width: 590px) {
                .rc-side { grid-template-columns: minmax(0, 1fr); }
            }
        </style>
        <div class="rc-side">${rows.map(instructor).join('')}</div>`;
}
