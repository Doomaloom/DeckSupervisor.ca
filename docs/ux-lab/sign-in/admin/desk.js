export default function render({ mode, form, brand, lanes }) {
    const signup = mode === 'signup';
    return `
    <style>
        .desk {
            flex: 1;
            display: flex;
            flex-direction: column;
            background: #fbfdff;
        }
        .desk header {
            position: relative;
            overflow: hidden;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 14px clamp(12px, 5cqi, 72px);
        }
        .desk header > :is(.admin-brand, .outline) { position: relative }
        .desk header .outline { min-height: 44px; font-size: 14px }
        .desk header .outline:hover { background: #ffffff18 }
        .desk section {
            width: min(100%, 428px);
            margin: auto;
            padding: 32px 24px 64px;
            display: grid;
            gap: 12px;
        }
        .desk h1 { margin-bottom: 12px }
        .desk .desk-register { gap: 0 }
        .desk .desk-note {
            color: var(--muted);
            font-size: 15px;
            margin-bottom: 24px;
        }
        .desk-register .auth {
            padding-top: 22px;
            border-top: 1px solid var(--line);
            margin-bottom: 10px;
        }
        @container (min-width: 640px) {
            .desk .desk-register {
                width: min(100%, 676px);
                grid-template-columns: 1fr auto;
                row-gap: 0;
            }
            .desk-register > :is(h1, .desk-note) { grid-column: 1 / -1 }
            .desk-register .auth {
                display: contents;
            }
            .desk-register .auth > :is(label, div) {
                display: grid;
                grid-column: 1 / -1;
                grid-template-columns: 184px minmax(0, 1fr);
                column-gap: 12px;
                align-items: center;
                margin-bottom: 18px;
            }
            .desk-register .row { align-self: start; min-height: 46px }
            .desk-register .password-hint { grid-column: 2 }
            .desk-register .desk-note {
                padding-bottom: 22px;
                border-bottom: 1px solid var(--line);
            }
            .desk-register .auth::before {
                content: '';
                order: 1;
                grid-column: 1 / -1;
                border-top: 1px solid var(--line);
                margin: 6px 0 20px;
            }
            .desk-register .auth .primary {
                order: 2;
                grid-column: 2;
                padding-inline: 24px;
                margin: 0;
            }
            .desk-register > .link {
                order: 2;
                grid-column: 1;
                grid-row: 6;
                justify-self: start;
            }
        }
        @container (max-width: 440px) {
            .desk header { padding: 10px 12px }
            .desk header .admin-brand { font-size: 16px; gap: 5px }
            .desk header .outline { padding-inline: 10px; font-size: 13px }
            .desk section { padding: 24px 18px 40px }
        }
        @container (max-width: 360px) {
            .desk header .admin-brand { font-size: 14px }
            .desk header .admin-brand svg { width: 21px }
            .desk header .outline { padding-inline: 7px; font-size: 12px }
        }
    </style>
    <div class="desk">
        <header class="admin-blue">
            ${lanes}
            ${brand}
            <button class="outline" data-go="${signup ? 'signin' : 'signup'}">${signup ? 'Sign in' : 'Create account'}</button>
        </header>
        <section class="${signup ? 'desk-register' : 'desk-login'}">
            <h1>${signup ? 'Create account' : 'Sign in'}</h1>
            ${signup ? '<p class="desk-note">You’ll add your name the first time you sign in.</p>' : ''}
            ${form(mode)}
            <button class="link" data-go="guest">Continue as guest</button>
        </section>
    </div>`;
}
