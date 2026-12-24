export default function mount(root, { rows }) {
    function instructor(row) {
        const total = `${row.total} ${row.total === 1 ? 'card' : 'cards'}`;
        return `
            <article aria-labelledby="inline-${row.id}">
                <div class="rc-inline-heading">
                    <h3 id="inline-${row.id}">${row.name}</h3>
                    <strong aria-label="Payroll total, ${total}">${total}</strong>
                </div>
                <p>${row.levels.map(level =>
                    `<span><strong>${level.count}</strong> × ${level.name}</span>`
                ).join('') || 'No cards needed'}</p>
            </article>`;
    }

    root.innerHTML = `
        <style>
            .rc-inline {
                display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 14px; font-variant-numeric: tabular-nums;
            }
            .rc-inline article {
                padding: 14px 17px; background: var(--surface);
                border: 1px solid var(--line); border-radius: 8px;
            }
            .rc-inline-heading {
                display: flex; align-items: baseline; justify-content: space-between;
                gap: 12px; font-size: 17px;
            }
            .rc-inline h3 { font-size: inherit; font-weight: 600; overflow-wrap: anywhere; }
            .rc-inline strong { color: var(--ink); font-weight: 600; white-space: nowrap; }
            .rc-inline-heading strong { color: var(--accent); }
            .rc-inline p {
                display: flex; flex-wrap: wrap; gap: 3px 20px; overflow: hidden;
                margin-top: 6px; color: var(--muted);
            }
            .rc-inline p span { position: relative; white-space: nowrap; }
            /* Clip the separator before the first pair on each wrapped line. */
            .rc-inline p span + span::before {
                content: '·'; position: absolute; left: -20px; width: 20px; text-align: center;
            }
            @container (max-width: 740px) {
                .rc-inline { grid-template-columns: minmax(0, 1fr); }
                .rc-inline article { padding: 12px 14px; }
            }
        </style>
        <div class="rc-inline">${rows.map(instructor).join('')}</div>`;
}
