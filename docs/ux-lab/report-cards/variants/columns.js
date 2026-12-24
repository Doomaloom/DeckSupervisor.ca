export default function mount(root, { rows }) {
    function instructor({ id, name, total, levels }) {
        return `
            <article aria-labelledby="columns-${id}">
                <div class="columns-heading">
                    <h3 id="columns-${id}">${name}</h3>
                    <p>Payroll total <strong>${total}</strong></p>
                </div>
                ${levels.length ? `
                    <dl>${levels.map(level => `
                        <div><dt>${level.name}</dt><dd>${level.count}</dd></div>
                    `).join('')}</dl>
                ` : '<p class="columns-empty">No cards needed</p>'}
            </article>`;
    }

    root.innerHTML = `
        <style>
            .rc-columns {
                display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px;
                font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
            }
            .rc-columns article {
                background: var(--surface); border: 1px solid var(--line); border-radius: 8px;
                padding: 16px 20px;
            }
            .rc-columns .columns-heading, .rc-columns .columns-heading p {
                display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
            }
            .rc-columns .columns-heading { justify-content: space-between; }
            .rc-columns h3 { font-size: 18px; font-weight: 600; }
            .rc-columns p, .rc-columns dt { font-size: 14px; color: var(--muted); }
            .rc-columns strong { color: var(--accent); font-size: 24px; font-weight: 600; line-height: 1.2; }
            .rc-columns dl, .rc-columns .columns-empty { margin: 16px 0 0; text-align: center; }
            .rc-columns dl {
                display: grid; gap: 12px; align-items: end;
                grid-template-columns: repeat(auto-fit, minmax(max(108px, (100% - 24px) / 3), 1fr));
            }
            .rc-columns dd { margin: 3px 0 0; font-size: 20px; font-weight: 600; line-height: 1.2; }
            @container (max-width: 810px) {
                .rc-columns { grid-template-columns: minmax(0, 1fr); }
            }
            @container (max-width: 400px) {
                .rc-columns article { padding: 14px; }
            }
        </style>
        <div class="rc-columns">${rows.map(instructor).join('')}</div>`;
}
