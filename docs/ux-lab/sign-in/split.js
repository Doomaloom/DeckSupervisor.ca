export default function render({ mode, form, icon }) {
  const registering = mode === 'signup'
  return `
    <style>
      .split-wrap {
        max-width: 836px;
        margin: auto;
        padding: 48px 16px 24px;
        text-align: center;
      }
      .split-wrap .split-card {
        display: flex;
        overflow: hidden;
        padding: 0;
        text-align: left;
      }
      .split-card.is-registering { flex-direction: row-reverse }
      .split-fields {
        width: 60%;
        padding: clamp(24px, 4cqi, 40px);
        align-self: center;
        --split-start: 66.667%;
      }
      .split-fields h1 { margin-bottom: 24px }
      .split-switch {
        position: relative;
        isolation: isolate;
        width: 40%;
        display: grid;
        place-items: center;
        align-content: center;
        gap: 18px;
        padding: 32px 16px;
        text-align: center;
        background: linear-gradient(145deg, #006da6, #004873);
        color: white;
        --split-start: -150%;
      }
      .split-switch h2 { margin: 0; font-size: 21px; line-height: 1.25 }
      .split-switch .outline {
        color: white;
        border-color: #c5eeff;
        background: transparent;
        min-width: min(184px, 100%);
      }
      .split-switch .outline:hover { background: #ffffff20 }
      .split-switch .outline:focus-visible { outline: 3px solid white; outline-offset: 4px }
      .split-lanes {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        z-index: -1;
      }
      .split-wrap > .link { margin-top: 12px }
      @keyframes split-slide {
        from { transform: translateX(var(--split-start)) }
        to { transform: translateX(0) }
      }
      @media (prefers-reduced-motion: no-preference) {
        @container (min-width: 661px) {
          .split-fields, .split-switch { animation: split-slide 340ms ease-in-out }
          .is-registering .split-fields { --split-start: -66.667% }
          .is-registering .split-switch { --split-start: 150% }
        }
      }
      @container (max-width: 660px) {
        .split-wrap { padding-top: 24px; max-width: 492px }
        .split-wrap .split-card { flex-direction: column }
        .split-fields, .split-switch { width: 100%; padding: 20px }
        .split-fields h1 { margin-bottom: 18px }
        .split-switch { gap: 10px; padding: 16px }
        .split-switch h2 { font-size: 17px }
        .split-lanes { opacity: .4 }
      }
    </style>
    <div class="split-wrap">
      <div class="card split-card${registering ? ' is-registering' : ''}">
        <section class="split-fields">
          <h1>${registering ? 'Create account' : 'Sign in'}</h1>
          ${form(mode)}
        </section>
        <section class="split-switch">
          <svg class="split-lanes" aria-hidden="true" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice">
            <g transform="rotate(-22 150 200)" fill="none" stroke="#85e3ff">
              <g stroke-width="7" stroke-dasharray="10 3" opacity=".36">
                <path d="M-90 16H390M-90 94H390M-90 306H390M-90 384H390"/>
              </g>
              <g stroke-width="6" opacity=".24">
                <path d="M-90 55H187M187 35V75M390 345H113M113 325V365"/>
              </g>
            </g>
          </svg>
          <h2>${registering ? 'Already have an account?' : 'New here?'}</h2>
          <button class="outline" data-go="${registering ? 'signin' : 'signup'}">
            ${registering ? icon('back', 18) + ' Sign in' : 'Create account ' + icon('arrow', 18)}
          </button>
        </section>
      </div>
      <button class="link" data-go="guest">Continue as guest</button>
    </div>
  `
}
