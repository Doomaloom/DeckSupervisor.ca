export default function render({ mode, form, icon, brand, lanes }) {
  const signup = mode === 'signup'
  return `
    <style>
      .compact-study {
        flex: 1;
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        align-content: center;
        justify-items: center;
        padding: 20px 16px;
      }
      .compact-study .admin-brand { margin-bottom: 22px }
      .compact-study > .link { margin-top: 10px }
      .compact-study .card {
        padding: 0;
        overflow: hidden;
        width: min(448px, 100%);
      }
      .compact-study .compact-split {
        width: min(804px, 100%);
        display: grid;
        grid-template-columns: 3fr 2fr;
      }
      .compact-study .admin-blue {
        position: relative;
        isolation: isolate;
        overflow: hidden;
        display: grid;
        place-items: center;
        align-content: center;
        text-align: center;
        gap: 18px;
        padding: 24px 16px;
      }
      .compact-study .admin-lanes { z-index: -1 }
      .compact-study h2 { font-size: 20px; font-weight: 550 }
      .compact-study .outline:hover { background: #ffffff20 }
      .compact-study .outline:focus-visible { outline-color: white }
      .compact-fields { padding: 26px 32px }
      .compact-split .compact-fields { padding: clamp(26px, 4cqi, 40px) }
      .compact-fields h1 { margin-bottom: 22px }
      .compact-note { color: var(--muted); font-size: 14px; margin-top: 16px }
      .compact-study footer {
        text-align: center;
        border-top: 1px solid var(--line);
        padding: 5px;
        background: #f6fafc;
      }
      @container (max-width: 660px) {
        .compact-study { padding: 12px }
        .compact-study .admin-brand { margin-bottom: 14px }
        .compact-study .compact-split { width: min(448px, 100%); grid-template-columns: 100% }
        .compact-study .compact-fields { padding: 20px }
        .compact-fields h1 { margin-bottom: 16px }
        .compact-study .admin-blue { padding: 16px; gap: 10px }
        .compact-study h2 { font-size: 17px }
        .compact-study > .link { margin-top: 4px }
      }
    </style>
    <div class="compact-study">
      ${brand}
      ${signup ? `
        <section class="card">
          <header class="admin-blue">${lanes}<h1>Create account</h1></header>
          <div class="compact-fields">
            ${form(mode)}
            <p class="compact-note">You’ll add your name when you first sign in.</p>
          </div>
          <footer>
            <button class="link" data-go="signin">${icon('back', 18)} Back to sign in</button>
          </footer>
        </section>
      ` : `
        <div class="card compact-split">
          <section class="compact-fields">
            <h1>Sign in</h1>
            ${form(mode)}
          </section>
          <section class="admin-blue">
            ${lanes}
            <h2>Need an account?</h2>
            <button class="outline" data-go="signup">Create account ${icon('arrow', 18)}</button>
          </section>
        </div>
      `}
      <button class="link" data-go="guest">Continue as guest</button>
    </div>
  `
}
