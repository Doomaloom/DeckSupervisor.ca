export default function render({ mode, form, icon }) {
  const signingIn = mode === 'signin';
  return `
    <style>
      .account-tabs {
        max-width: 504px;
        margin: 0 auto;
        padding: 48px 16px 32px;
      }
      .account-tabs .card { padding-bottom: 12px; }
      .account-tabs-switch {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px;
        padding: 4px;
        background: var(--wash);
        border: 1px solid var(--line);
        border-radius: 7px;
      }
      .account-tabs-switch button {
        min-height: 44px;
        padding: 4px;
        color: var(--ink);
        border: 1px solid transparent;
        border-radius: 4px;
        background: transparent;
        font-size: 15px;
      }
      .account-tabs-switch button:hover { text-decoration: underline; }
      .account-tabs-switch button[aria-pressed="true"] {
        color: var(--accent);
        font-weight: 700;
        border-color: currentColor;
        background: var(--surface);
        box-shadow: 0 1px 3px #00355820;
      }
      .account-tabs header { margin: 24px 0 20px; }
      .account-tabs header p { margin-top: 6px; }
      .account-tabs-guest {
        margin-top: 20px;
        padding-top: 10px;
        border-top: 1px solid var(--line);
        text-align: center;
      }
      .account-tabs-guest .link { gap: 8px; }
      @container (max-width: 480px) {
        .account-tabs { padding-top: 36px; }
        .account-tabs header { margin: 18px 0 16px; }
        .account-tabs-switch { grid-template-columns: 2fr 3fr; }
        .account-tabs-switch button { font-size: 14px; }
      }
    </style>
    <div class="account-tabs">
      <section class="card">
        <div class="account-tabs-switch" role="group" aria-label="Account access">
          <button data-go="signin" aria-pressed="${signingIn}">Sign in</button>
          <button data-go="signup" aria-pressed="${!signingIn}">Create account</button>
        </div>
        <header>
          <h1>${signingIn ? 'Sign in' : 'Create account'}</h1>
          <p class="muted">${signingIn
            ? 'Use your email and password to access your sessions.'
            : 'Enter your email and choose a password. You’ll add your name when you first sign in.'}</p>
        </header>
        ${form(mode)}
        <div class="account-tabs-guest">
          <button class="link" data-go="guest">Continue as guest ${icon('arrow', 17)}</button>
        </div>
      </section>
    </div>
  `;
}
