export default function render({ mode, form, icon, home }) {
  const signingIn = mode === 'signin'
  return `
    <style>
      .account-drawer {
        --panel-width: clamp(380px, 49%, 470px);
        position: relative;
        display: flex;
        justify-content: flex-end;
        min-height: 100%;
      }
      .account-drawer__home {
        position: absolute;
        inset: 0 var(--panel-width) 0 0;
        overflow: hidden;
      }
      .account-drawer__home::after {
        content: "";
        position: absolute;
        inset: 0;
        background: rgb(0 35 59 / 22%);
      }
      .account-drawer__panel {
        position: relative;
        width: var(--panel-width);
        padding: 24px 32px 36px;
        background: var(--surface);
        box-shadow: -6px 0 24px rgb(0 35 59 / 12%);
      }
      .account-drawer__actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding-bottom: 20px;
        border-bottom: 1px solid var(--line);
      }
      .account-drawer__actions .link {
        width: 44px;
        justify-content: center;
        color: var(--ink);
      }
      .account-drawer__body {
        padding-top: clamp(28px, 6vh, 64px);
        view-transition-name: account-form;
      }
      .account-drawer__body h1 { margin-bottom: 22px; }
      .account-drawer__switch {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        align-items: center;
        gap: 0 6px;
        margin-top: 18px;
      }
      @container (max-width: 735px) {
        .account-drawer { padding-top: 64px; align-items: flex-end; }
        .account-drawer__home { inset: 0; }
        .account-drawer__panel {
          width: 100%;
          border-radius: 18px 18px 0 0;
          box-shadow: 0 -6px 24px rgb(0 35 59 / 12%);
          padding: 16px 16px 24px;
        }
        .account-drawer__actions,
        .account-drawer__body { max-width: 420px; margin-inline: auto; }
        .account-drawer__actions { padding-bottom: 14px; }
        .account-drawer__body { padding-top: 22px; }
        .account-drawer__body h1 { margin-bottom: 16px; }
      }
    </style>
    <div class="account-drawer">
      <div class="account-drawer__home" inert aria-hidden="true">${home()}</div>
      <section class="account-drawer__panel" aria-labelledby="drawer-title">
        <div class="account-drawer__actions">
          <button class="outline" data-go="guest">${icon('home', 18)} Continue as guest</button>
          <button class="link" data-go="guest" aria-label="Close and continue as guest">${icon('close', 22)}</button>
        </div>
        <div class="account-drawer__body">
          <h1 id="drawer-title">${signingIn ? 'Sign in' : 'Create account'}</h1>
          ${form(mode)}
          <p class="account-drawer__switch muted">
            ${signingIn ? 'New here?' : 'Already registered?'}
            <button class="link" data-go="${signingIn ? 'signup' : 'signin'}">
              ${signingIn ? 'Create account' : 'Sign in'}
            </button>
          </p>
        </div>
      </section>
    </div>
  `
}
