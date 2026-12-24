export default function mount(root, { rows, icon }) {
    function instructor({ name, total, levels }) {
        const heading = `
            <span class="fold-name">${name}</span>
            <span class="fold-total">Payroll <strong>${total}</strong></span>`;

        if (!levels.length) {
            return `<article class="fold-heading" aria-label="${name}, payroll total ${total}">${heading}</article>`;
        }

        return `
            <details>
                <summary class="fold-heading" aria-label="${name}, payroll total ${total}, toggle counts by level">
                    ${heading}
                    <span class="fold-arrow" aria-hidden="true">${icon('down')}</span>
                </summary>
                <dl aria-label="Cards by level">
                    ${levels.map(level => `
                        <div><dt>${level.name}</dt><dd>${level.count}</dd></div>
                    `).join('')}
                </dl>
            </details>`;
    }

    root.innerHTML = `
        <style>
            .rc-fold {
                display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 16px; align-items: start; font-variant-numeric: tabular-nums;
            }
            .rc-fold details, .rc-fold article {
                background: var(--surface); border: 1px solid var(--line); border-radius: 8px;
            }
            .rc-fold .fold-heading {
                display: grid; grid-template-columns: minmax(0, 1fr) auto 18px;
                align-items: center; gap: 12px; padding: 18px 16px;
            }
            .rc-fold summary { cursor: pointer; list-style: none; border-radius: 8px; }
            .rc-fold summary::-webkit-details-marker { display: none; }
            .rc-fold summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
            .rc-fold summary:hover .fold-name { color: var(--accent); }
            .rc-fold .fold-name { font-size: 17px; font-weight: 500; overflow-wrap: anywhere; }
            .rc-fold .fold-total { color: var(--muted); font-size: 14px; text-align: right; }
            .rc-fold strong {
                display: block; color: var(--ink); font-size: 26px; line-height: 1.15; font-weight: 600;
            }
            .rc-fold .fold-arrow { display: flex; color: var(--accent); }
            .rc-fold details[open] .fold-arrow { transform: rotate(180deg); }
            .rc-fold dl { display: grid; gap: 8px; margin: 0 46px 18px 16px; }
            .rc-fold dl div { display: flex; justify-content: space-between; gap: 14px; }
            .rc-fold dt { color: var(--muted); overflow-wrap: anywhere; }
            .rc-fold dd { margin: 0; font-weight: 500; }
            @container (max-width: 870px) {
                .rc-fold { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            }
            @container (max-width: 570px) {
                .rc-fold { grid-template-columns: minmax(0, 1fr); gap: 14px; }
            }
        </style>
        <div class="rc-fold">${rows.map(instructor).join('')}</div>`;
}
