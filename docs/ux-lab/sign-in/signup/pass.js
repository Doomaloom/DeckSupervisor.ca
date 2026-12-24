export default function render({ form }) {
  return `
    <style>
      .pool-pass {
        min-height: 100%;
        padding: 24px 14px;
        display: grid;
        place-items: center;
        background: linear-gradient(155deg, #edfaff, #cceaf6);
        --inset: clamp(20px, 6cqi, 36px);
      }
      .pool-pass article {
        width: min(100%, 438px);
        min-width: 0;
        filter: drop-shadow(0 1px 1px #063d5926) drop-shadow(0 12px 22px #0646641c);
      }
      .pool-pass header {
        background: #003b61;
        color: white;
        border-radius: 18px 18px 0 0;
        padding: 24px var(--inset);
      }
      .pool-pass strong {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 16px;
        font-weight: 500;
      }
      .pool-pass h1 { font-size: clamp(26px, 6cqi, 32px); margin: 18px 0 5px }
      .pool-pass p { color: #d6f2ff; font-size: 14px }
      .pool-pass .auth {
        padding: 24px var(--inset) 28px;
        background: white;
        mask: radial-gradient(circle at bottom left, transparent 10px, black 11px),
              radial-gradient(circle at bottom right, transparent 10px, black 11px);
        mask-composite: intersect;
      }
      .pool-pass .auth input { background: #f8fcfe; border: 1px solid #7899ad }
      .pool-pass .auth .primary { min-height: 48px; margin-top: 6px }
      .pool-pass footer {
        background: white;
        border-radius: 0 0 18px 18px;
        padding: 14px var(--inset) 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        position: relative;
        mask: radial-gradient(circle at top left, transparent 10px, black 11px),
              radial-gradient(circle at top right, transparent 10px, black 11px);
        mask-composite: intersect;
      }
      .pool-pass footer::before {
        content: "";
        position: absolute;
        inset: 0 18px auto;
        height: 2px;
        background: repeating-linear-gradient(90deg, #bdd3df 0 6px, transparent 6px 11px);
      }
      .pool-pass footer button { min-width: 52px }
      @container (max-width: 420px) {
        .pool-pass { padding: 16px 12px }
        .pool-pass footer { font-size: 14px }
      }
    </style>
    <div class="pool-pass">
      <article>
        <header>
          <strong>
            <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
              <circle cx="17" cy="17" r="17" fill="#83e5ea"/>
              <path d="M6 14q5.5-5 11 0t11 0M6 20q5.5-5 11 0t11 0" stroke="#003b61" stroke-width="2.6" stroke-linecap="round" fill="none"/>
            </svg>
            DeckSupervisor.ca
          </strong>
          <h1>Create account</h1>
          <p>You’ll add your name at first sign-in.</p>
        </header>
        ${form('signup')}
        <footer>
          <button class="link" data-go="signin">Sign in</button>
          <button class="link" data-go="guest">Continue as guest</button>
        </footer>
      </article>
    </div>`
}
