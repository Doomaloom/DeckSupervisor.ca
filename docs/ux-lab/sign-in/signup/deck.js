export default function render({ form, icon }) {
  const rope = `
    <svg class="deck-rope" aria-hidden="true" width="100%" height="8">
      <line x2="100%" y1="4" y2="4" stroke="#8bd8e4" stroke-width="2"/>
      <g stroke-width="8">
        <line x2="100%" y1="4" y2="4" stroke="#40b8c9" stroke-dasharray="12 3"/>
        <line x2="100%" y1="4" y2="4" stroke="#00749e" stroke-dasharray="12 3 12 123"/>
      </g>
    </svg>`

  return `
    <style>
      .deck-signup {
        min-height: 100%;
        display: flex;
        flex-direction: column;
        justify-content: center;
        background: white;
        padding: 32px 0 56px;
        --deck-width: min(1040px, 88%);
      }
      .deck-signup header, .deck-signup form, .deck-signup footer {
        width: var(--deck-width);
        margin-inline: auto;
      }
      .deck-signup header { margin-bottom: 36px }
      .deck-signup strong {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 19px;
        letter-spacing: -.5px;
        color: var(--accent);
      }
      .deck-signup h1 {
        margin: 32px 0 10px;
        font-size: clamp(36px, 6cqi, 76px);
        letter-spacing: -.045em;
        line-height: 1.08;
      }
      .deck-signup p { color: var(--muted); font-size: 18px }
      .deck-band { background: #d7f6fa }
      .deck-rope { display: block }
      .deck-signup .auth {
        padding: 48px 0;
        grid-template-columns: 1fr 1fr minmax(180px, 22%);
        gap: 20px;
        align-items: end;
      }
      .deck-signup .auth > * { min-width: 0 }
      .deck-signup .auth input, .deck-signup .primary { height: 52px }
      .deck-signup .auth input { background: white }
      .deck-signup .pw button { top: 4px }
      .deck-signup .primary { margin: 0; background: var(--ink) }
      .deck-signup footer {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-top: 22px;
      }
      .deck-signup .outline { margin-left: auto }
      @container (max-width: 820px) {
        .deck-signup { --deck-width: min(460px, 89%); padding: 24px 0 }
        .deck-signup header { margin-bottom: 24px }
        .deck-signup h1 { margin: 22px 0 8px; font-size: clamp(32px, 9.8cqi, 48px) }
        .deck-signup p { font-size: clamp(14px, 4cqi, 16px) }
        .deck-signup .auth { grid-template-columns: 1fr; padding: 24px 0; gap: 16px }
        .deck-signup .primary { margin-top: 4px }
        .deck-signup footer { flex-wrap: wrap; justify-content: center; margin-top: 10px }
        .deck-signup .outline { width: 100% }
      }
    </style>
    <section class="deck-signup">
      <header>
        <strong>
          <svg aria-hidden="true" width="34" height="26" viewBox="0 0 34 26" fill="none" stroke-width="3">
            <path d="M8 18V6a4 4 0 0 1 8 0M21 18V6a4 4 0 0 1 8 0M8 10h13M8 15h13" stroke="currentColor"/>
            <path d="M1 23q4-4 8 0t8 0t8 0t8 0" stroke="#0696ab"/>
          </svg>
          DeckSupervisor.ca
        </strong>
        <h1>Create account</h1>
        <p>You’ll add your name at first sign-in.</p>
      </header>
      <div class="deck-band">
        ${rope}
        ${form('signup')}
        ${rope}
      </div>
      <footer>
        <span>Already have an account?</span>
        <button class="link" data-go="signin">Sign in ${icon('arrow', 17)}</button>
        <button class="outline" data-go="guest">Continue as guest</button>
      </footer>
    </section>
  `
}
