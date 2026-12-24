export default function render({ mode, form, icon }) {
  const registering = mode === 'signup';
  return `
    <style>
      .auth-pages {
        width: min(100%, 560px);
        margin-inline: auto;
        padding: 40px 16px 24px;
        display: grid;
        gap: 12px;
      }
      .auth-pages h1 { margin-bottom: 24px; }
      .auth-pages .pages-switch {
        border-top: 1px solid var(--line);
        margin-top: 24px;
        padding-top: 12px;
        margin-bottom: -12px;
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        align-items: center;
        column-gap: 8px;
      }
      .auth-pages .link { gap: 6px; }
      .auth-pages .pages-guest { justify-self: center; }
      @container (max-width: 420px) {
        .auth-pages { padding-top: 36px; }
        .auth-pages h1 { margin-bottom: 20px; }
        .auth-pages .pages-switch { margin-top: 20px; margin-bottom: -8px; }
      }
      @media (prefers-reduced-motion: no-preference) {
        @keyframes pages-enter { from { opacity: 0; } to { opacity: 1; } }
        .auth-pages .card { animation: pages-enter 160ms ease-out; }
      }
    </style>
    <div class="auth-pages">
      <section class="card">
        <h1>${registering ? 'Create account' : 'Sign in'}</h1>
        ${form(mode)}
        <div class="pages-switch">
          ${registering
            ? `<button class="link" data-go="signin">${icon('back', 17)} Back to sign in</button>`
            : `<p class="muted">New here?</p>
               <button class="link" data-go="signup">Create account ${icon('arrow', 17)}</button>`}
        </div>
      </section>
      <button class="link pages-guest" data-go="guest">Continue as guest</button>
    </div>
  `;
}
