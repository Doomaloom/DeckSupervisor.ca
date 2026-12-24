export default function render({form}) {
    return `<style>
        .simple-signup {
            min-height: 100%;
            background: var(--surface);
            display: grid;
            place-items: center;
            padding: 24px clamp(18px, 6cqw, 40px);
        }
        .simple-signup section { width: min(100%, 432px); min-width: 0 }
        .simple-signup .wordmark {
            font-size: 18px;
            font-weight: 650;
            letter-spacing: -.5px;
            color: var(--accent);
            padding-bottom: 12px;
            border-bottom: 3px solid currentColor;
        }
        .simple-signup h1 {
            margin: 32px 0 8px;
            font-size: clamp(32px, 10.5cqw, 52px);
            letter-spacing: -.05em;
            line-height: 1.08;
            font-weight: 650;
        }
        .simple-signup .auth { margin: 28px 0 14px; gap: 18px }
        .simple-signup input { background: var(--surface) }
        .simple-signup .primary { min-height: 50px }
        .simple-signup #length-tip {
            display: flex;
            align-items: center;
            gap: 7px;
            margin-top: 8px;
            font-size: 14px;
            color: var(--muted);
        }
        .simple-signup #length-tip::before {
            content: '';
            width: 14px;
            height: 14px;
            border: 1px solid currentColor;
            border-radius: 50%;
        }
        .simple-signup #length-tip.met { color: #126944 }
        .simple-signup #length-tip.met::before {
            content: '✓';
            display: grid;
            place-content: center;
            background: #126944;
            border-color: #126944;
            color: white;
            font-size: 12px;
        }
        .simple-signup footer {
            display: flex;
            align-items: center;
            justify-content: space-between;
            flex-wrap: wrap;
            gap: 0 12px;
        }
        @container (max-width: 480px) {
            .simple-signup h1 { margin-top: 24px }
            .simple-signup .auth { margin-top: 22px; gap: 14px }
            .simple-signup .muted { font-size: 14px }
        }
    </style>
    <div class="simple-signup">
        <section>
            <div class="wordmark">DeckSupervisor.ca</div>
            <h1>Create account</h1>
            <p class="muted">Add your name at first sign-in.</p>
            ${form('signup')}
            <footer>
                <button class="link" data-go="signin">Sign in</button>
                <button class="link" data-go="guest">Continue as guest</button>
            </footer>
        </section>
    </div>`;
}

export function mount(stage) {
    const password = stage.querySelector('.simple-signup #pw');
    if (!password) return;
    let tip = stage.querySelector('#length-tip');
    if (!tip) {
        tip = document.createElement('p');
        tip.id = 'length-tip';
        tip.setAttribute('role', 'status');
        password.closest('.pw').after(tip);
        password.setAttribute('aria-describedby', tip.id);
        password.placeholder = 'Enter a password';
        password.addEventListener('input', update);
    }
    function update() {
        const met = password.value.length >= password.minLength;
        const message = met ? 'Minimum length met' : `Use at least ${password.minLength} characters`;
        if (tip.textContent !== message) {
            tip.classList.toggle('met', met);
            tip.textContent = message;
        }
    }
    update();
}
