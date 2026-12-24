import tabs from './tabs.js';
import pages from './pages.js';
import split from './split.js';
import choice from './choice.js';
import drawer from './drawer.js';
import sunrise from './signup/sunrise.js';
import pass from './signup/pass.js';
import deck from './signup/deck.js';
import simple, { mount as mountSimple } from './signup/simple.js';
import steps, { mount as mountSteps } from './signup/steps.js';
import guide from './admin/guide.js';
import compact from './admin/compact.js';
import sheet from './admin/sheet.js';
import band from './admin/band.js';
import desk from './admin/desk.js';
import { brand, lanes } from './admin/theme.js';
import { icon } from './icons.js';

const params = new URLSearchParams(location.search);
const studies = {
    login: { title: 'Sign-in study', variants: { tabs, pages, split, choice, drawer } },
    signup: { title: 'Sign-up study', variants: { sunrise, pass, deck, simple, steps } },
    admin: { title: 'Account access', variants: { guide, compact, sheet, band, desk } }
};
const study = Object.hasOwn(studies, params.get('study')) ? params.get('study') : 'signup';
const { title: studyTitle, variants } = studies[study];
const admin = study === 'admin';
const mounts = { simple: mountSimple, steps: mountSteps };
const label = slug => slug[0].toUpperCase() + slug.slice(1);
const $ = selector => document.querySelector(selector);
const stage = $('#stage');
const menu = $('#menu');
const sidebar = $('#sidebar');
const info = $('#info');
let variant, mode, firstLogin = false;
let email = 'alex@example.test';

function form(state) {
    const signup = state === 'signup';
    const recover = state === 'recover';
    const hint = admin && signup;
    return `<form class="auth" autocomplete="off">
        <label>Email address<input id="email" type="email" placeholder="alex@example.test" required autocomplete="off"></label>
        ${recover ? '' : `<div>
            <div class="row"><label for="pw">${signup ? 'Create a password' : 'Password'}</label>
            ${signup ? '' : '<button type="button" data-go="recover" class="link">Forgot password?</button>'}</div>
            <div class="pw"><input type="password" id="pw" placeholder="${signup && !hint ? 'At least 6 characters' : 'Enter password'}" minlength="6" autocomplete="new-password" required ${hint ? 'aria-describedby="password-hint"' : ''}>
            <button type="button" id="show" aria-label="Show password">Show</button></div>
            ${hint ? '<p id="password-hint" class="password-hint">At least 6 characters</p>' : ''}
        </div>`}
        <button class="primary" type="submit">${recover ? 'Send reset link' : signup ? 'Create account' : 'Sign in'}</button>
    </form>`;
}

function home() {
    return `<div class="home">
        <button class="outline tutorial" data-info="Tutorial videos">${icon('play',17)} Tutorial videos</button>
        <button class="card upload" data-info="Upload CSV">Upload CSV and Choose Session</button>
        <button class="card" data-info="Start New Session">Start New Session</button>
        <button class="card" data-info="Select Existing Session">Select Existing Session</button>
        <button class="link" data-go="signin">Sign in</button>
    </div>`;
}

function followUp() {
    const back = '<button class="link" data-go="signin">Back to sign in</button>';
    const screens = {
        recover: ['mail', 'Reset password', 'Enter your email to request a password reset link.', form('recover') + back],
        sent: ['mail', 'Check your inbox', 'In the app, you’d receive a reset link if the address belongs to an account. This demo sends no email.', back],
        created: ['check', 'Account created', 'Sign in to finish setting up your profile.', '<button class="primary" data-go="signin">Sign in</button>'],
        name: ['people', 'What’s your name?', 'This is how your team will recognize you.',
            '<form class="auth" autocomplete="off"><label>First name<input required value="Alex"></label><label>Last name<input required value="Reed"></label><button class="primary">Save and continue</button></form>'],
        signed: ['check', 'You’re signed in', 'You’ve reached the end of this sample sign-in.', '<button class="primary" data-go="start">Try another flow</button>']
    };
    const [symbol, title, description, body] = screens[mode];
    return `<section class="follow card"><span class="badge">${icon(symbol,26)}</span><h1>${title}</h1><p class="muted">${description}</p>${body}</section>`;
}

function navigation() {
    const item = (name, symbol, target, classes = '') =>
        `<button class="item ${classes}" ${target ? 'data-go="'+target+'"' : 'data-info="'+name+'"'}>${icon(symbol,18)}${name}</button>`;
    sidebar.innerHTML = `<div class="brand"><b>DeckSupervisor.ca</b>
        <button id="theme" aria-label="Toggle colour mode">${icon(document.documentElement.classList.contains('dark') ? 'sun' : 'moon')}</button></div>
        <h3>Current session</h3><p>No session selected</p>
        ${item('Upload Roster','upload')}
        ${item('Home','home','guest','space active')}
        <h3>Session</h3>
        ${item('Manage Session','settings')}${item('Schematic','calendar')}
        ${item('Session Planning','swap')}${item('Rosters','people')}
        <h3>On deck</h3>
        ${item('Report Cards','report')}${item('Notes','note')}${item('Print','print')}${item('Device Exports','download')}
        ${item('Sign In','login','signin','space')}
        <div class="identity">Guest</div>`;
}

function toggleMenu(open) {
    menu.setAttribute('aria-expanded', String(open));
    menu.innerHTML = icon(open ? 'close' : 'menu');
    sidebar.classList.toggle('open', open);
    stage.inert = open;
}

function comparison() {
    const preview = (flow, title) => `<div class="pair">
        <button data-go="${flow}">${title} ${icon('arrow', 16)}</button>
        <div class="thumbnail">
            <iframe tabindex="-1" inert aria-hidden="true" title="${title} preview"
                src="?study=admin&focus=1#${variant}/${flow}"></iframe>
        </div>
    </div>`;
    return `<div class="comparison">${preview('signin', 'Sign in')}${preview('signup', 'Create account')}</div>`;
}

function screen() {
    if (mode === 'compare') return comparison();
    if (mode === 'guest') return home();
    if (!['signin', 'signup', 'choose'].includes(mode)) return followUp();
    if (study === 'signup' && mode === 'signin') {
        return `<div class="login"><div class="login-brand">DeckSupervisor.ca</div>
            ${split({ mode, form, icon })}</div>`;
    }
    const page = variants[variant]({ mode, form, icon, home, brand, lanes });
    return admin ? `<div class="admin-study">${page}</div>` : page;
}

const thumbnails = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
        target.querySelector('iframe').style.transform = 'scale(' + contentRect.width / 900 + ')';
    }
});

function render() {
    const [slug, flow] = location.hash.slice(1).split('/');
    const next = Object.hasOwn(variants, slug) ? slug : Object.keys(variants)[0];
    if (variant !== next || !flow) {
        email = 'alex@example.test';
        firstLogin = false;
    }
    variant = next;
    const start = study === 'signup' ? 'signup' : variant === 'choice' ? 'choose' : 'signin';
    mode = ['signin','signup','recover','sent','created','name','signed','guest'].includes(flow) ? flow : start;
    if (admin && flow === 'compare' && !params.has('focus')) mode = 'compare';
    document.body.classList.toggle('comparing', mode === 'compare');
    $('#compare').textContent = mode === 'compare' ? 'Try design' : 'Compare';
    if (mode === 'compare') {
        document.body.classList.remove('phone');
        $('#size').setAttribute('aria-pressed', 'false');
    }
    for (const button of $('#designs').children) {
        button.setAttribute('aria-pressed', String(button.dataset.design === variant));
    }
    toggleMenu(false);
    $('.app').classList.toggle('account', mode !== 'guest');
    if (mode === 'guest') navigation();
    else sidebar.replaceChildren();
    thumbnails.disconnect();
    stage.innerHTML = screen();
    for (const frame of stage.querySelectorAll('.thumbnail')) thumbnails.observe(frame);
    if ($('#email')) $('#email').value = email;
    if ($('#pw')) $('#pw').value = 'DemoSwim!';
    if (mode === 'signup') mounts[variant]?.(stage);
    stage.scrollTop = 0;
    const heading = stage.querySelector('h1') || stage;
    heading.tabIndex = -1;
    if (!window.frameElement?.inert) heading.focus({ preventScroll:true });
    document.title = label(variant) + ' · ' + studyTitle + ' · DeckSupervisor.ca';
    const fullPage = new URL(location.href);
    fullPage.searchParams.set('focus', '1');
    $('#focus').href = fullPage.href;
}

function go(flow, slug = variant) {
    const target = flow === 'start' || flow === 'choose' ? slug : slug + '/' + flow;
    const update = () => {
        if (location.hash !== '#' + target) history.pushState(null, '', '#' + target);
        render();
    };
    if (variant === 'drawer' && ['signin','signup'].includes(flow) && document.startViewTransition &&
        matchMedia('(prefers-reduced-motion: no-preference)').matches) document.startViewTransition(update);
    else update();
}

$('.study').hidden = params.has('focus');
$('#compare').hidden = !admin;
document.body.classList.toggle('admin', admin);
$('.title b').textContent = studyTitle;
$('#designs').innerHTML = Object.keys(variants).map((slug, i) =>
    `<button data-design="${slug}"><span>0${i+1}</span>${label(slug)}</button>`).join('');
$('#size').innerHTML = icon('phone');
$('#reset').innerHTML = icon('restart');
document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { design, go: flow, info: title } = button.dataset;
    if (title) {
        $('#info h2').textContent = title;
        info.showModal();
    } else if (button.id === 'compare') {
        go(mode === 'compare' ? 'signin' : 'compare');
    } else if (admin && design && ['compare', 'signin', 'signup'].includes(mode)) {
        go(mode, design);
    } else if (flow || design || button.id === 'reset') {
        info.close();
        go(flow || 'start', design || variant);
    } else if (button === menu) toggleMenu(!sidebar.classList.contains('open'));
    else if (button.id === 'dismiss') info.close();
    else if (button.id === 'theme') {
        document.documentElement.classList.toggle('dark');
        navigation();
        $('#theme').focus();
    } else if (button.id === 'size') {
        toggleMenu(false);
        button.setAttribute('aria-pressed', String(document.body.classList.toggle('phone')));
    } else if (button.id === 'show') {
        const show = $('#pw').type === 'password';
        $('#pw').type = show ? 'text' : 'password';
        button.textContent = show ? 'Hide' : 'Show';
        button.setAttribute('aria-label', button.textContent + ' password');
    }
});
document.addEventListener('input', event => {
    if (event.target.id === 'email') email = event.target.value;
});
stage.addEventListener('submit', event => {
    event.preventDefault();
    if (mode === 'signup') {
        firstLogin = true;
        go('created');
    } else if (mode === 'recover') go('sent');
    else if (mode === 'signin' && firstLogin) go('name');
    else {
        firstLogin = false;
        go('signed');
    }
});
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || info.open) return;
    if (sidebar.classList.contains('open')) {
        toggleMenu(false);
        menu.focus();
    } else if (variant === 'drawer' && ['signin','signup'].includes(mode)) go('guest');
});
window.addEventListener('popstate', render);
window.addEventListener('resize', () => {
    if (menu.offsetParent === null || innerWidth < 701) toggleMenu(false);
    if (innerWidth < 701) {
        document.body.classList.remove('phone');
        $('#size').setAttribute('aria-pressed','false');
    }
});
render();
