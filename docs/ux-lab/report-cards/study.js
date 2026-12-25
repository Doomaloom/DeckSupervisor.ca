import ledger from './ledger.js';
import matrix from './matrix.js';
import focus from './focus.js';
import stacks from './stacks.js';
import cards from './cards.js';
import { icon } from './icons.js';
import { bookings, roster } from './roster.js';

const study = new URLSearchParams(location.search).get('study');
const rowStudy = study === 'rows';
const cardStudy = rowStudy || study === 'cards';
const variants = rowStudy ? (await import('./rows/index.js')).default :
    cardStudy ? (await import('./variants/index.js')).default : [
    ['ledger', 'Ledger', 'list', ledger],
    ['matrix', 'Matrix', 'grid', matrix],
    ['focus', 'By instructor', 'focus', focus],
    ['stacks', 'By level', 'layers', stacks],
    ['cards', 'Cards', 'panels', cards],
];
const get = selector => document.querySelector(selector);
const role = get('#role');
let saved = false;
let night = false;
let dismiss;

function announce(message) {
    const status = get('#message');
    clearTimeout(dismiss);
    status.textContent = message;
    dismiss = setTimeout(() => status.textContent = '', 2800);
}

function navigation() {
    const guest = role.value === 'Guest';
    const item = (label, name) => `<div class="rail-item" ${label === 'Report Cards' ? 'aria-current="page"' : ''}>
        ${icon(name, 20)}${label}</div>`;
    get('#context').textContent = role.value + ' · Cedar Pool';
    get('#rail').innerHTML = `
        <div class="brand">DeckSupervisor.ca
            <button id="theme" aria-label="${night ? 'Day swim' : 'Night swim'}">${icon(night ? 'sun' : 'moon', 21)}</button>
        </div>
        ${guest ? '<h2>Current session</h2><p>Cedar Pool · Saturday</p>' : ''}
        ${item('Home', 'home')}
        <h2>Session</h2>
        ${item('Manage Session', 'settings')}
        ${item('Schematic', 'calendar')}
        ${guest ? item('Session Planning', 'swap') : ''}
        ${item('Rosters', 'users')}
        ${guest ? '' : item('Print', 'print')}
        <h2>On deck</h2>
        ${guest ? '' : item('Device Exports', 'download') + item('Attendance and Results', 'calendar')}
        ${item('Report Cards', 'report')}
        ${item('Notes', 'note')}
        ${guest ? item('Print', 'print') + item('Device Exports', 'download') + item('Sign In', 'login') :
            '<h2>Staff</h2>' + item('Coverage', 'swap') + item('Teams', 'users') +
            '<h2>Other tools</h2>' + item('Session Planning', 'swap') + item('Full Timer Tools', 'settings') + item('Account', 'people')}`;
    get('#theme').onclick = () => {
        night = !night;
        document.documentElement.dataset.scheme = night ? 'night' : 'day';
        navigation();
        get('#theme').focus({ preventScroll: true });
    };
}

function render() {
    get('#message').textContent = '';
    const [slug, label, , mount] = variants.find(([id]) => location.hash === '#' + id) || variants[0];
    document.title = label + ' · Report Cards · DeckSupervisor.ca';
    for (const link of get('#variants').children) {
        if (link.hash === '#' + slug) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    }
    const guest = role.value === 'Guest';
    const refined = cardStudy && slug !== 'original';
    document.body.classList.toggle('refined', refined);
    const data = roster(saved);
    const { rows, total, savedTotal } = data;
    const changes = rows.filter(r => r.total !== r.saved).length;
    const reviewText = guest ? 'Booked swimmers · Saturday' :
        saved ? 'Saved for this session' : `${savedTotal} saved · ${changes} instructors changed`;
    get('#review').innerHTML = refined ? `
        <div class="summary-line">
            <h2>${guest ? 'Report cards' : 'Payroll total'} <strong>${total}</strong></h2>
            ${guest || saved ? '' : `<span>${changes} instructors changed</span>`}
        </div>
        ${guest ? '' : saved ? `<span class="saved">${icon('check')} Counts saved</span>` :
            '<button id="save">Review and save</button>'}` : `
        <div class="sum"><strong>${total}</strong><div>
        <h2>${guest ? 'Report cards' : 'Calculated payroll total'}</h2>
        <p>${reviewText}</p></div></div>
        ${guest ? '' : saved ? `<span class="saved">${icon('check')} Counts saved</span>` :
            '<button id="save">Save calculated counts</button>'}`;
    if (get('#save')) get('#save').onclick = refined ? () => review(data) : save;
    const counts = get('#counts');
    if (rowStudy) counts.dataset.track = slug;
    mount(counts, { ...data, guest, saved, icon });
    const prior = [26, 31, 28, 36, 18, 14];
    const termTotal = savedTotal + prior.reduce((a, b) => a + b, 0);
    get('#term').innerHTML = role.value === 'Programmer' ? `
        <details><summary>Centre and term totals · ${termTotal} saved</summary>
        <p>Cedar Pool · Winter 2040</p>
        ${rows.map((r, i) => `<div>${r.name}<b>${r.saved + prior[i]}</b></div>`).join('')}</details>` : '';
}

function review({ rows, total, savedTotal }) {
    get('#comparison-data').innerHTML = `<table aria-label="Saved and calculated payroll totals">
        <thead><tr><th>Instructor</th><th>Saved</th><th>Calculated</th></tr></thead>
        <tbody>${rows.map(r => `<tr>
            <th scope="row">${r.name}</th><td>${r.saved}</td>
            <td>${r.saved === r.total ? r.total : `<strong>${r.total}</strong>`}</td>
        </tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">Total</th><td>${savedTotal}</td><td>${total}</td></tr></tfoot>
    </table>`;
    get('#comparison').showModal();
}

function save() {
    saved = true;
    render();
    get('#review').tabIndex = -1;
    get('#review').focus({ preventScroll: true });
    announce('Sample counts saved in this preview only.');
}

function menu(open) {
    get('#shade').hidden = !open;
    get('#rail').classList.toggle('open', open);
    get('#menu').setAttribute('aria-expanded', String(open));
    get('#menu').setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    get('#menu').innerHTML = icon(open ? 'close' : 'menu', 24);
}

if (cardStudy) {
    get('.lab strong').innerHTML = rowStudy
        ? '<span>DEC-85</span><a href="?study=cards#plain">All cards</a>'
        : '<span>DEC-85</span><a href="?study=rows">Row designs</a>';
    get('.lab').classList.add('card-study');
} else {
    get('.lab strong').innerHTML = '<span>DEC-85</span><a href="?study=cards">Refine cards</a>';
}
get('#variants').innerHTML = variants.map(([id, label, glyph]) =>
    `<a href="#${id}">${glyph ? icon(glyph) : ''}${label}</a>`).join('');
get('#comparison form button').innerHTML = icon('close');
get('#cancel').onclick = () => get('#comparison').close();
get('#confirm').onclick = () => { get('#comparison').close(); save(); };
get('#comparison').onclose = () => get('#comparison-data').replaceChildren();
get('#reset').innerHTML = icon('restart', 20);
get('#reset').onclick = () => {
    saved = false;
    render();
    announce('Sample counts reset.');
};
get('#roster button').innerHTML = icon('close');
get('#sample').insertAdjacentHTML('afterbegin', icon('users'));
get('#sample').onclick = () => {
    get('#bookings').innerHTML = roster(saved).rows.map((r, i) => `
        <h3>${r.name}<b>${r.total} cards</b></h3>
        ${bookings.filter(b => b.instructor === i).map(b => `<div>
            <span>${b.type} · ${b.level}</span>
            <span>${b.count}${b.type === 'Waitlist' ? ' excluded' : ''}</span>
        </div>`).join('') || 'No bookings'}`).join('');
    get('#roster').showModal();
};
role.onchange = () => { navigation(); render(); };
window.addEventListener('hashchange', () => {
    menu(false);
    render();
    // Keep the same instructor in view when comparing row treatments.
    if (!rowStudy) get('main').scrollTop = 0;
});
get('#menu').onclick = () => menu(get('#shade').hidden);
get('#shade').onclick = () => menu(false);
window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !get('#shade').hidden) { menu(false); get('#menu').focus(); }
});
matchMedia('(min-width: 768px)').onchange = () => menu(false);
menu(false);
navigation();
render();
