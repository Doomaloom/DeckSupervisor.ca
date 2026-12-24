export default function render({form}) {
    return `<style>
    .steps {
        min-height: 100%;
        display: grid;
        place-content: center;
        grid-template-columns: min(100%, 432px);
        justify-items: center;
        gap: 20px;
        padding: 28px 16px;
        position: relative;
        isolation: isolate;
        color: white;
        background: radial-gradient(ellipse at 50% 0%, #096b97, #033865 65%, #02274a);
    }
    .steps::before, .steps::after {
        content: "";
        position: absolute;
        inset-block: 0;
        width: 12px;
        background: repeating-linear-gradient(#6cecff 0 7px, transparent 7px 10px);
        mask-image: repeating-linear-gradient(black 0 70px, #0003 70px 140px);
        opacity: .55;
        z-index: -1;
    }
    .steps::before { left: 16% }
    .steps::after { right: 16% }
    .steps-brand { font-weight: 650; font-size: 21px; letter-spacing: -.5px }
    .steps-brand span { color: #79ebfa }
    .steps-panel {
        width: 100%;
        background: white;
        color: var(--ink);
        border-radius: 18px;
        padding: 30px 34px 18px;
        box-shadow: 0 18px 60px #00183152;
    }
    .steps-progress {
        display: flex;
        align-items: center;
        gap: 6px;
        color: #056383;
        font-size: 13px;
        font-weight: 550;
        margin-bottom: 16px;
    }
    .steps-progress span { margin-right: 6px }
    .steps-progress i { height: 5px; flex: 1; border-radius: 4px; background: #0088ac }
    .steps-progress[data-step="1"] i:last-child { background: #d7e9f0 }
    .steps-panel p { margin: 7px 0 24px; font-size: 14px; color: var(--muted) }
    .steps .auth input { background: #f6fbff; border-radius: 8px }
    .steps .primary { border-radius: 8px; min-height: 48px }
    .steps-return {
        margin-top: 22px;
        padding-top: 9px;
        border-top: 1px solid #d7e9f0;
        text-align: center;
        font-size: 14px;
    }
    .steps-guest { min-height: 44px; padding-inline: 12px; margin-top: -10px }
    .steps-guest:hover { text-decoration: underline }
    @container (max-width: 720px) {
        .steps::before { left: 5% }
        .steps::after { right: 5% }
        .steps::before, .steps::after { width: 7px }
        .steps { padding-block: 20px; gap: 16px }
        .steps-panel { padding: 24px clamp(16px, 6cqw, 28px) 12px }
    }
    </style>
    <div class="steps">
        <div class="steps-brand">DeckSupervisor<span>.ca</span></div>
        <section class="steps-panel">
            <div class="steps-progress" data-step="1" role="status">
                <span>Step 1 of 2</span><i></i><i></i>
            </div>
            <h1>Create account</h1>
            <p>You’ll add your name at first sign-in.</p>
            ${form('signup')}
            <div class="steps-return">Already have an account? <button class="link" data-go="signin">Sign in</button></div>
        </section>
        <button class="steps-guest" data-go="guest">Continue as guest</button>
    </div>`;
}

export function mount(stage) {
    const form = stage.querySelector('.steps form');
    const password = form.querySelector('#pw');
    const field = password.closest('.pw').parentElement;
    const submit = form.querySelector('[type="submit"]');
    const progress = stage.querySelector('.steps-progress');

    field.hidden = true;
    password.disabled = true;
    submit.textContent = 'Continue';
    form.addEventListener('submit', event => {
        event.preventDefault();
        event.stopPropagation();
        field.hidden = false;
        password.disabled = false;
        submit.textContent = 'Create account';
        progress.dataset.step = '2';
        progress.querySelector('span').textContent = 'Step 2 of 2';
        password.focus();
    }, {once: true});
}
