export default function render({ mode, form, icon, brand, lanes }) {
  const signup = mode === 'signup'
  const fields = `
    <section class="guide-fields">
      <h1>${signup ? 'Create account' : 'Sign in'}</h1>
      ${signup ? '<p class="muted">You’ll be signed in automatically.</p>' : ''}
      ${form(mode)}
      ${signup ? '<p>Already registered? <button class="link" data-go="signin">Sign in</button></p>' : ''}
    </section>`

  const panel = `
    <aside class="guide-panel admin-blue">
      ${lanes}
      ${signup ? `
        <ol aria-label="Account setup">
          <li aria-current="step">
            <span aria-hidden="true">1</span>
            <div><small>Now</small>Create your account</div>
          </li>
          <li>
            <span aria-hidden="true">2</span>
            <div><small>Next</small>Add your name</div>
          </li>
        </ol>` : `
        <h2>Need an account?</h2>
        <button class="outline" data-go="signup">Create account ${icon('arrow', 18)}</button>`}
    </aside>`

  return `
    <style>
      .guide-wrap {
        flex: 1;
        display: grid;
        place-items: center;
        align-content: center;
        padding: 24px 16px 12px;
      }
      .guide-wrap .guide-card {
        display: flex;
        width: min(804px, 100%);
        margin: 24px 0 12px;
        padding: 0;
        overflow: hidden;
      }
      .guide-fields {
        width: 60%;
        padding: clamp(26px, 4cqi, 40px);
        align-self: center;
      }
      .guide-fields h1 { margin-bottom: 24px }
      .guide-fields h1:has(+ .muted) { margin-bottom: 6px }
      .guide-fields > .muted { margin-bottom: 18px; font-size: 14px }
      .guide-fields p:has([data-go]) {
        text-align: center;
        color: var(--muted);
        margin: 8px 0 -10px;
        font-size: 14px;
      }
      .guide-fields [data-go="signin"] { padding: 0 4px }
      .guide-panel {
        position: relative;
        overflow: hidden;
        width: 40%;
        display: grid;
        place-items: center;
        align-content: center;
        padding: 32px 16px;
        gap: 18px;
      }
      .guide-panel :is(h2, button, ol) { position: relative }
      .guide-panel h2 { font-size: 21px }
      .guide-panel .outline { min-width: min(190px, 100%) }
      .guide-panel .outline:hover { background: #ffffff20 }
      .guide-panel .outline:focus-visible { outline: 3px solid white; outline-offset: 4px }
      .guide-panel ol {
        --marker: 32px;
        --spacing: 30px;
        margin: 0;
        padding: 0;
        list-style: none;
        font-size: 17px;
        font-weight: 500;
      }
      .guide-panel li {
        position: relative;
        display: flex;
        gap: 14px;
        align-items: flex-start;
      }
      .guide-panel li:first-child { padding-bottom: var(--spacing) }
      .guide-panel li:first-child::before {
        content: '';
        position: absolute;
        top: var(--marker);
        bottom: 0;
        left: calc(var(--marker) / 2 - 1px);
        width: 2px;
        background: #9acfe6;
      }
      .guide-panel li span {
        flex: none;
        width: var(--marker);
        height: var(--marker);
        display: grid;
        place-items: center;
        border: 1.5px solid #bde7fa;
        border-radius: 50%;
        font-size: 15px;
      }
      .guide-panel [aria-current] span { background: white; color: #005687; border-color: white }
      .guide-panel small {
        display: block;
        color: #d2f1ff;
        font-size: 14px;
        font-weight: 400;
        margin-bottom: 2px;
      }
      @container (max-width: 680px) {
        .guide-wrap { padding: 14px 12px 4px }
        .guide-wrap .guide-card { flex-direction: column; max-width: 450px; margin: 14px 0 4px }
        .guide-fields, .guide-panel { width: 100%; padding: 18px }
        .guide-fields h1 { margin-bottom: 16px }
        .guide-panel { gap: 10px; padding-block: 14px }
        .guide-panel h2 { font-size: 17px }
        .guide-panel ol { --marker: 23px; --spacing: 9px; font-size: 14px }
        .guide-panel li { gap: 10px; line-height: 23px }
        .guide-panel li span { font-size: 13px; line-height: 1 }
        .guide-panel small { display: inline; font-size: inherit }
        .guide-panel small::after { content: ' · ' }
      }
      @container (max-width: 360px) {
        .guide-panel ol { font-size: 13px }
        .guide-panel { padding-inline: 10px }
        .guide-fields { padding-inline: 14px }
      }
    </style>
    <div class="guide-wrap">
      ${brand}
      <div class="card guide-card">${signup ? panel + fields : fields + panel}</div>
      <button class="link" data-go="guest">Continue as guest</button>
    </div>`
}
