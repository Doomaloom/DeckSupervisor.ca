export default function render({ mode, form, icon, brand, lanes }) {
  const signup = mode === 'signup'
  return `
    <style>
      .account-sheet {
        --inset: clamp(20px, 4cqi, 32px);
        flex: 1;
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        justify-items: center;
        align-content: center;
        gap: 8px;
        padding: 16px clamp(12px, 4cqi, 32px);
      }
      .account-sheet .card {
        width: min(100%, 426px);
        overflow: hidden;
        padding: 0;
        text-align: left;
      }
      .account-sheet header {
        position: relative;
        overflow: hidden;
        display: grid;
        place-items: center;
        min-height: 68px;
      }
      .account-sheet .admin-brand { position: relative }
      .account-sheet .sheet-body { padding: var(--inset) }
      .account-sheet h1 { margin-bottom: 20px }
      .account-sheet .outline {
        width: 100%;
        font-size: 16px;
        margin-top: 12px;
      }
      .account-sheet .sheet-intro h1 { margin-bottom: 10px }
      .account-sheet .sheet-intro p { color: var(--muted); line-height: 1.5 }
      .account-sheet .sheet-intro .link { margin-top: 8px }
      .account-sheet .sheet-intro {
        padding-bottom: 12px;
        border-bottom: 1px solid var(--line);
        margin-bottom: 20px;
      }
      @container (min-width: 720px) {
        .account-sheet .sheet-signup { width: min(100%, 764px) }
        .account-sheet .sheet-signup .sheet-body {
          display: grid;
          grid-template-columns: 44% minmax(0, 1fr);
          gap: var(--inset);
        }
        .account-sheet .sheet-intro {
          margin: 0;
          padding: 0 var(--inset) 0 0;
          border-bottom: none;
          border-right: 1px solid var(--line);
        }
      }
      @container (max-width: 480px) {
        .account-sheet header { min-height: 58px }
        .account-sheet .sheet-intro .link { margin-top: 0 }
        .account-sheet .sheet-intro { padding-bottom: 6px; margin-bottom: 16px }
      }
    </style>
    <div class="account-sheet">
      <div class="card${signup ? ' sheet-signup' : ''}">
        <header class="admin-blue">${lanes}${brand}</header>
        <div class="sheet-body">
          ${signup ? `
            <div class="sheet-intro">
              <h1>Create account</h1>
              <p>You’ll add your name the first time you sign in.</p>
              <button class="link" data-go="signin">${icon('back', 17)} Back to sign in</button>
            </div>` : '<h1>Sign in</h1>'}
          ${form(mode)}
          ${signup ? '' : '<button class="outline" data-go="signup">Create account</button>'}
        </div>
      </div>
      <button class="link" data-go="guest">Continue as guest</button>
    </div>
  `
}
