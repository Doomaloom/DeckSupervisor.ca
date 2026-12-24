function pool() {
  const flags = Array.from({ length: 19 }, (_, i) => {
    const x = 6 + i * 26
    const y = 24 - (x - 240) ** 2 / 2300
    const color = ['#005988', '#fff7e0', '#ec6849'][i % 3]
    return `<path transform="translate(${x} ${y}) rotate(${(240 - x) / 20})" fill="${color}" d="M-10 0H10L0 19Z"/>`
  })
  const ropes = [80, 136, 192, 248, 304, 360, 416, 472].map((x, i) => {
    const end = x + (x - 285) * 1.82
    const color = i % 2 ? '#ff7658' : '#005985'
    return `<path d="M${x} 89L${end} 160" stroke="#00557e" opacity=".38" stroke-width="5"/>
      <path d="M${x} 87L${end} 158" stroke="#fff9dc" stroke-width="4"/>
      <path d="M${x} 87L${end} 158" stroke="${color}" stroke-width="4" stroke-dasharray="7 6"/>`
  })
  return `
    <svg aria-hidden="true" viewBox="0 0 480 156" width="100%" style="display:block">
      <defs>
        <linearGradient id="dawn-sky" x2="0" y2="1">
          <stop stop-color="#75cce4"/><stop offset=".49" stop-color="#ffe2aa"/><stop offset="1" stop-color="#ff916c"/>
        </linearGradient>
        <linearGradient id="dawn-water" x2="0" y2="1">
          <stop stop-color="#a7f4e7"/><stop offset=".4" stop-color="#32c6d9"/><stop offset="1" stop-color="#0089bf"/>
        </linearGradient>
        <pattern id="dawn-glints" width="108" height="23" patternUnits="userSpaceOnUse">
          <path d="M3 5h15m4 0h3m30 10h27m5 0h6M32 21h9" stroke="#e2ffff" stroke-linecap="round" opacity=".48" stroke-width="2"/>
        </pattern>
      </defs>
      <path fill="url(#dawn-sky)" d="M0 0H480V88H0Z"/>
      <circle cx="327" cy="68" r="34" fill="#fff4bc" opacity=".34"/>
      <circle cx="327" cy="68" r="26" fill="#fffad4"/>
      <path fill="#fff0c9" d="M0 43h94l-22-3H41l-6-3H0Zm177 14h95l-17-3h-39l-12-2zm191-17h112v-5h-81Z"/>
      <path fill="#91899b" d="M0 48Q44 41 97 63L143 53L214 72L247 63L315 77L367 67L403 53L428 58L480 41V86H0Z"/>
      <path fill="#396d83" d="M0 52L19 46L45 54L72 57L104 70L147 65L213 76L274 73L334 80L397 67L425 69L480 52V86H0Z"/>
      <path fill="#164f68" d="M0 63Q66 61 130 77L172 74L264 82L400 76L480 64V85H0Z"/>
      <path fill="#ffe4b6" d="M0 82H480V89H0Z"/>
      <path fill="url(#dawn-water)" d="M0 87H480V156H0Z"/>
      <path fill="url(#dawn-glints)" d="M0 87H480V156H0Z"/>
      <path stroke="#ffefad" stroke-width="3" stroke-linecap="round" d="M297 89h61m-51 5h36m-27 6h29m-34 7h24m7 9h13m-29 8h12m5 12h6"/>
      ${ropes.join('')}
      <path fill="#ffdeb1" d="M0 113L244 156H0Z"/>
      <path stroke="#e99d82" fill="none" d="M0 127L152 156M47 121L4 156M123 135L98 156"/>
      <path fill="#336381" opacity=".4" d="M42 134L91 130L155 149L93 146Z"/>
      <path fill="#fff6db" d="M44 92L81 97V136L44 130Z"/>
      <path fill="#17577c" d="M81 97L101 90V129L81 136Z"/>
      <path fill="#fff6db" d="M23 84L61 73L122 82V90L83 103L23 94Z"/>
      <path fill="#006493" d="M23 84L61 73L122 82L83 94Z"/>
      <path fill="#60bdce" d="M83 94L122 82V90L83 103Z"/>
      <path stroke="#06486c" stroke-width="5" fill="none" d="M55 112L63 109V127"/>
      <path fill="none" stroke="#205573" stroke-width="1.5" d="M0 -1Q240 49 480 -1"/>
      ${flags.join('')}
    </svg>`
}

export default function render({ form }) {
  return `
    <style>
      .sunrise {
        min-height: 100%;
        display: grid;
        justify-items: center;
        align-content: center;
        gap: 13px;
        padding: 16px 12px;
        background: linear-gradient(#e6f7ff, #fff4df);
        color: #073958;
        --accent: #006497;
        --muted: #476779;
        --button: white;
      }
      .sunrise strong { font-size: 19px; letter-spacing: -.6px }
      .sunrise strong span { color: #087898 }
      .sunrise section {
        width: min(460px, 100%);
        min-width: 0;
        border-radius: 20px;
        background: white;
        overflow: hidden;
        box-shadow: 0 12px 36px #1554701c, 0 1px 4px #15547020;
      }
      .sunrise-fields { padding: 22px 36px 10px }
      .sunrise p { color: var(--muted); font-size: 14px; margin: 5px 0 18px }
      .sunrise .auth { gap: 14px }
      .sunrise input { background: white; border-color: #839dab; border-radius: 8px }
      .sunrise .primary { border-radius: 8px }
      .sunrise footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 8px;
        font-size: 14px;
      }
      .sunrise footer button { min-width: 52px }
      @container (max-width: 480px) {
        .sunrise-fields { padding: 20px clamp(16px, 5cqi, 24px) 10px }
        .sunrise h1 { font-size: 25px }
      }
    </style>
    <div class="sunrise">
      <strong>DeckSupervisor<span>.ca</span></strong>
      <section>
        ${pool()}
        <div class="sunrise-fields">
          <h1>Create your account</h1>
          <p>Add your name at first sign-in.</p>
          ${form('signup')}
          <footer>
            <button class="link" data-go="signin">Sign in</button>
            <button class="link" data-go="guest">Continue as guest</button>
          </footer>
        </div>
      </section>
    </div>`
}
