# Private workspace service

Framework-free library that keeps customer names and other private working data encrypted at rest in the
browser, locked when unattended, and gone when expired. It imports nothing from `features/`, `workflows/`,
`app/`, `lib/`, React or Redux. It is NOT wired into the application yet.

Source tags: `PRIV` = `docs/architecture/privacy.md`, `DEC` = `docs/architecture/decisions.md`,
`AUTH` = `docs/architecture/authentication.md`, `FE` = `docs/architecture/frontend.md`,
`F3` = `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`.

## Public API (decided before the code)

```ts
const ws = createPrivateWorkspace({ scope, schemaEpoch, keyProvider, env?, persistence?, tabId? });
await ws.prepare();                 // MUST be awaited before rendering anything. state: preparing -> locked | unlocked | unavailable
ws.getState(); ws.getSnapshot();    // codes, counts, booleans only; JSON.stringify(ws) === JSON.stringify(snapshot)
ws.subscribe(listener);             // typed events: state, locked, warning, purged
await ws.unlock({ permissionEndsAtWall? });  // after the caller re-authenticated the same person online
ws.lock('manual'); ws.noteActivity();        // activity = real user input only
ws.setPermissionDeadline(atWall | null); ws.countdowns();
// records are addressed by opaque handles; the API never returns a record to be stored
await ws.putRoster(workId, value) -> RecordHandle
await ws.updateRecord(handle, value) -> RecordHandle   // new revision, original expiry kept
ws.peek(handle)  // render-time accessor, synchronous, throws when locked/revoked/expired
await ws.load(handle); await ws.listHandles('roster' | 'handoff'); ws.remainingMs(handle); await ws.discard(handle)
await ws.putPendingEdit({ workId, editId, revision, value }); await ws.listPendingEdits() -> PendingEditInfo[]
await ws.sealHandoff(handoffId, value) -> { handle, transport: SealedHandoff }; await ws.acceptHandoff(sealed, rosterWorkId)
ws.summarizeSignOut() -> SignOutSummary; await ws.signOut() -> SignOutResult; await ws.switchScope(scope)
ws.onClear(hook)   // app-owned previews / object URLs to revoke on lock, sign-out, expiry
await ws.settled(); ws.dispose();
```

`RecordHandle` is `{ id, purpose, workId, revision }`: no private field, safe for shared state and logs. Decrypted
values exist only in a cache inside the service (for `peek`) and are dropped, with the keys and the handles, by every lock.
Callers must not copy a `peek`/`load` result into shared state (F3 "Allowed data").

`KeyProvider` (the later wiring implements it against `workspace_keys` and the handoff key record):

```ts
interface KeyProvider {
  create(req: { accountId, schemaEpoch, purpose, workId }): Promise<{ keyRef, material: Uint8Array, expiresAtWall }>;
  release(req): Promise<ReleasedKey>;                 // server checks identity, current permission and expiry
  assertAccess?(accountId): Promise<void>;            // the reauthentication / access check done by unlock()
}
```
Errors are `WorkspaceError` with a `code`; no message carries content.
