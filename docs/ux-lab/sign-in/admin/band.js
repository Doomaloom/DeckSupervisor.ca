export default function render({ mode, form, icon, brand, lanes }) {
    const signup = mode === 'signup'
    return `
        <style>
            .band-page {
                --gutter: clamp(18px, 6cqi, 32px);
                flex: 1;
                display: grid;
                grid-template-columns: minmax(0, 1fr);
                justify-items: center;
                align-content: center;
                padding: 20px 14px;
            }
            .band-page .admin-brand { margin-bottom: 22px }
            .band-page > .link { margin-top: 10px }
            .band-page .card { width: min(100%, 440px); overflow: hidden; padding: 0 }
            .band-page .band-register { width: min(100%, 644px) }
            .band-body { padding: var(--gutter) }
            .band-body h1 { margin-bottom: 22px }
            .band-body p { font-size: 14px; color: var(--muted) }
            .band-body > p { margin-bottom: 22px }
            .band-strip {
                position: relative;
                overflow: hidden;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 18px var(--gutter);
            }
            .band-strip > :is(h1, span, button) { position: relative }
            .band-strip .outline { font-size: 14px; min-height: 44px }
            @container (min-width: 590px) {
                .band-register { --label-width: 166px }
                .band-register .auth > :is(label, div) {
                    display: grid;
                    grid-template-columns: var(--label-width) minmax(0, 1fr);
                    gap: 0;
                    align-items: center;
                }
                .band-register .row { margin: 0 }
                .band-register .password-hint { grid-column: 2 }
                .band-register .auth .primary {
                    margin-left: var(--label-width);
                    width: calc(100% - var(--label-width));
                }
            }
            @container (max-width: 420px) {
                .band-strip { padding-block: 14px; font-size: 14px }
                .band-strip .outline { padding-inline: 10px }
                .band-strip h1 { font-size: 23px }
            }
            @container (max-width: 358px) {
                .band-strip { flex-direction: column }
                .band-strip .outline { width: 100% }
            }
        </style>
        <div class="band-page">
            ${brand}
            <section class="card${signup ? ' band-register' : ''}">
                ${signup ? `
                    <header class="admin-blue band-strip">
                        ${lanes}
                        <h1>Create account</h1>
                        <button class="outline" data-go="signin">${icon('back', 17)} Sign in</button>
                    </header>
                    <div class="band-body">
                        <p>You’ll add your name when you first sign in.</p>
                        ${form(mode)}
                    </div>
                ` : `
                    <div class="band-body">
                        <h1>Sign in</h1>
                        ${form(mode)}
                    </div>
                    <footer class="admin-blue band-strip">
                        ${lanes}
                        <span>Need an account?</span>
                        <button class="outline" data-go="signup">Create account</button>
                    </footer>
                `}
            </section>
            <button class="link" data-go="guest">Continue as guest</button>
        </div>
    `
}
