export default function mount(root, { rows, guest, icon }) {
    function instructor(row) {
        return `
            <article aria-labelledby="card-${row.id}">
                <div class="rc-heading">
                    <div>
                        <h3 id="card-${row.id}">${row.name}</h3>
                        ${guest ? '' : `<p>Saved ${row.saved}</p>`}
                    </div>
                    <div class="rc-payroll">Payroll<strong>${row.total}</strong></div>
                </div>
                ${row.levels.length ? `
                    <dl>${row.levels.map(level => `
                        <div><dt>${level.name}</dt><dd>${level.count} ${level.count === 1 ? 'card' : 'cards'}</dd></div>
                    `).join('')}</dl>
                ` : '<p class="rc-empty">No cards needed</p>'}
            </article>`;
    }

    root.innerHTML = `
        <style>
            .rc-cards { --space: 12px; --row: 7px; }
            .rc-cards.is-compact { --space: 7px; --row: 3px; }
            .rc-cards .rc-tools, .rc-cards .rc-heading, .rc-cards dl div {
                display: flex; align-items: center; justify-content: space-between; gap: 8px;
            }
            .rc-cards .rc-tools { margin-bottom: 10px; }
            .rc-cards h2, .rc-cards h3 { font-size: 17px; font-weight: 600; }
            .rc-cards button {
                display: flex; align-items: center; gap: 6px; padding: 7px 10px;
                background: var(--surface); border: 1px solid var(--line);
                border-radius: 6px; font-size: 14px;
            }
            .rc-cards button:hover, .rc-cards button[aria-pressed="true"] {
                color: var(--accent); border-color: currentColor; background: var(--wash);
            }
            .rc-cards .rc-grid {
                display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space);
            }
            .rc-cards article {
                border: 1px solid var(--line); border-radius: 8px; overflow: hidden;
                background: var(--surface); box-shadow: var(--shadow);
            }
            .rc-cards .rc-heading {
                background: var(--wash); padding: var(--space) 15px; border-bottom: 1px solid var(--line);
            }
            .rc-cards p { color: var(--muted); font-size: 14px; }
            .rc-cards .rc-payroll { text-align: right; color: var(--accent); font-size: 13px; font-weight: 500; }
            .rc-cards strong { display: block; font-size: 26px; line-height: 1.1; font-weight: 600; }
            .rc-cards dl { margin: 0 15px; }
            .rc-cards dl div { padding: var(--row) 0; }
            .rc-cards dl div + div { border-top: 1px solid var(--line); }
            .rc-cards dd { margin: 0; font-weight: 500; }
            .rc-cards .rc-empty { padding: var(--row) 15px; }
            @container (max-width: 780px) {
                .rc-cards .rc-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            }
            @container (max-width: 515px) {
                .rc-cards .rc-grid { grid-template-columns: minmax(0, 1fr); }
            }
        </style>
        <div class="rc-cards">
            <div class="rc-tools">
                <h2>Instructors</h2>
                <button type="button" aria-pressed="false">${icon('list', 16)} Compact</button>
            </div>
            <div class="rc-grid">${rows.map(instructor).join('')}</div>
        </div>`;

    const cards = root.querySelector('.rc-cards');
    const toggle = cards.querySelector('button');
    toggle.addEventListener('click', () => {
        toggle.setAttribute('aria-pressed', String(cards.classList.toggle('is-compact')));
    });
}
