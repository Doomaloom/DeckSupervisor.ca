export default function render({ mode, form, icon }) {
  const choosing = mode === 'choose';
  const signingIn = mode === 'signin';

  function action(target, symbol, title, description) {
    return `
      <button class="card choice-action" data-go="${target}">
        <span class="choice-symbol">${icon(symbol, 26)}</span>
        <span class="choice-title">${title} ${icon('arrow')}</span>
        <span class="choice-description">${description}</span>
      </button>`;
  }

  const content = choosing ? `
    <h1>How would you like to continue?</h1>
    <div class="choice-options">
      ${action('signin', 'login', 'Sign in', 'Return to your saved sessions.')}
      ${action('signup', 'plus', 'Create account', 'Set up a new account with your email and a password.')}
    </div>` : `
    <div class="card choice-form">
      <button class="link" data-go="choose">${icon('back', 17)} Back to choices</button>
      <h1>${signingIn ? 'Sign in' : 'Create account'}</h1>
      ${form(mode)}
      <div class="choice-switch">
        ${signingIn
          ? 'New here? <button class="link" data-go="signup">Create account</button>'
          : 'Already have an account? <button class="link" data-go="signin">Sign in</button>'}
      </div>
    </div>`;

  return `
    <style>
      .choice-page { max-width: 720px; margin: auto; padding: 48px 16px 32px; text-align: center; }
      .choice-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-top: 28px; }
      .choice-options .choice-action {
        display: grid; align-content: start; gap: 10px; text-align: left;
        color: var(--ink); border: 1px solid var(--accent); background: var(--surface);
      }
      .choice-options [data-go="signin"] { background: var(--rail); color: white; border-color: var(--rail); }
      .choice-symbol {
        display: grid; place-items: center; width: 48px; height: 48px; margin-bottom: 10px;
        background: var(--wash); color: var(--accent); border-radius: 50%;
      }
      .choice-action[data-go="signin"] .choice-symbol { background: #ffffff24; color: white; }
      .choice-title { display: flex; align-items: center; justify-content: space-between; font-size: 20px; font-weight: 700; }
      .choice-description { font-size: 15px; line-height: 1.45; font-weight: 400; }
      .choice-action:hover .choice-title { text-decoration: underline; text-underline-offset: 4px; }
      .choice-form { max-width: 500px; margin: auto; text-align: left; }
      .choice-form > .link { margin-top: -10px; padding-inline: 0; gap: 6px; }
      .choice-form h1 { margin: 8px 0 22px; }
      .choice-switch { margin-top: 16px; border-top: 1px solid var(--line); padding-top: 8px; text-align: center; font-size: 15px; }
      .choice-page > .link { margin-top: 14px; }
      @container (max-width: 590px) {
        .choice-page { padding-top: 36px; max-width: 460px; }
        .choice-options { grid-template-columns: 1fr; gap: 12px; margin-top: 20px; }
        .choice-options .choice-action { padding: 18px; gap: 6px 12px; grid-template-columns: auto 1fr; }
        .choice-symbol { grid-row: span 2; width: 36px; height: 36px; margin: 0; }
        .choice-symbol svg { width: 21px; }
        .choice-title { font-size: 18px; }
      }
    </style>
    <section class="choice-page">
      ${content}
      <button class="link" data-go="guest">Continue as guest</button>
    </section>`;
}
