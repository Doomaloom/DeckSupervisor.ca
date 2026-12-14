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

## Rules, sources and the tests that pin them

Citations are `file:line` in this tree. Test names are `file > name` under this directory.

| Rule | Source | Pinned by |
| --- | --- | --- |
| AES-GCM, fresh random IV per record, never reused | PRIV:58 (distinct keys, protected storage) | `sealing` > "ciphertext differs for equal plaintext", "never reuses an IV across many seals", "refuses to proceed when the random source repeats an IV" |
| Associated data binds account, `schema_epoch`, purpose, work, record, revision, key reference, created and expiry | PRIV:64-66, DEC D11/D30 (account ID alone is not enough), F3 protocol | `sealing` > "rejects a record whose associated %s differs" (9 fields), "associated data is an unambiguous encoding"; `signout` > "the other account cannot replay", "a value moved to another slot" |
| Distinct, non-extractable keys per purpose (roster, pending edits, handoffs) | PRIV:58 | `sealing` > "imported and generated keys are non-extractable", `privacy` > "are non-extractable and cannot be exported", "are distinct per purpose" |
| Keys kept apart from ciphertext, never in any web storage, dropped on lock, sign-out, expiry | PRIV:58 (OWASP separation of keys and data) | `privacy` > "never reach storage", "are dropped on lock, expiry and sign-out"; `startup` > "accounts write nothing to localStorage..." |
| Key release enforces expiry and identity (server side); client refuses a key past its expiry | PRIV:58, DB `workspace_keys` | `expiry` > "a key the server refuses to release...", `signout` > "the server refusing the pending-edit key" |
| Roster limit 8 h from import or claim, never extended | PRIV:54, DEC D29 | `expiry` > "is readable 1 ms before 8:00:00 and gone...", "is not extended by reads, edits, unlock or refresh signals" |
| Coverage window: offline at 12:26, coverage end 12:30, four minutes left | PRIV:54 | `locking` > "coverage ending 12:30 and going offline at 12:26 leaves four minutes, not fifteen"; `expiry` > "coverage window" (3 tests) |
| Pending edits 24 h from the original edit; expiry never writes | PRIV:56, DEC D30 | `expiry` > "is present at 23:59:59.999 and gone at 24:00:00, and expiry never writes", "a retry with the same edit ID keeps one record and the original deadline" |
| Handoff content 15 min; a claim at exactly 15:00 fails; one claim | PRIV:37, DEC D31 | `expiry` > "handoff limit (15 minutes)" (4 tests) |
| Monotonic plus wall clock, the more conservative wins; rollback detected; forward jump handled | PRIV:72 (controlled clock), PRIV:58 | `expiry` > "clock handling" (4 tests), `locking` sleep cases |
| Lock after manual request, 10 min idle, 15 min offline, whichever first, both orders, exact boundaries | DEC D29, PRIV:49, AUTH:31 | `locking` > "lock timing" (all) |
| Activity is real input only; background refresh never counts | PRIV:42, FE:138, AUTH:31 | `locking` > "background refresh never postpones the idle lock", "a background refresh in one tab does not keep the other..." |
| Lock drops keys and revokes handles; nothing readable remains in the library, storage or exported state | PRIV:49, PRIV:42, F3 "Allowed data" | `privacy` > "no readable data after lock" (5 triggers, plus positive control) |
| Cross-tab: activity in one tab counts, a lock locks all, two unattended tabs both lock; degrade by locking more | AUTH:31, PRIV:72 | `locking` > "two tabs" (10 tests) |
| Start locked after refresh or reopen; unlock needs reauthentication online and an access check | PRIV:47, PRIV:49, DEC D29 | `startup` > "walks preparing -> locked -> unlocked -> locked", `locking` > "unlock requires being online", "unlock is refused when the access check fails" |
| `prepare()` purges expired and foreign bytes before anything can render | PRIV:60 | `startup` > "nothing is readable... while prepare() is still pending", "purge on start" (8 tests) |
| Recheck elapsed time after sleep, tab restore, visibility change | PRIV:58 | `expiry` > "sleep, restore and visibility" (4 tests) |
| Sign-out summary, then clear names, keys, previews; keep only encrypted pending edits with opaque IDs | DEC D30 and Q3, PRIV:51, PRIV:56 | `signout` > "sign-out" (5 tests) |
| Another account can neither see nor replay; same account recovers within the window; none after 24 h | PRIV:56, PRIV:73 (tests 4), DEC Q3 acceptance | `signout` > "account switch", "returning after sign-out" |
| Guest: memory only, nothing persisted, no pending edits, handoffs or recovery | DEC D28, PRIV:46, FE:13 | `startup` > "guest mode" (5 tests) |
| Storage failure: memory only, typed warning, never plaintext, warning retrievable later | PRIV:58 | `startup` > "storage failure" (7 tests) |
| No data in Redux: handles and snapshots only; no private field in anything exported | DEC D20, FE:134, F3 "Allowed data" | `privacy` > "API-visible values contain no private field" |
| No logging, no private values in errors; self-contained module | task rules, PRIV:42 | `privacy` > "every error is a code, never content", "module boundaries" (3 tests) |

## Key lifecycle

- Account scope: the server releases 32 raw bytes per (account, `schema_epoch`, purpose, work ID) after checking identity,
  current permission and expiry (`KeyProvider.release`; first use calls `create`). The bytes are imported as a non-extractable
  `CryptoKey`, the buffer is zeroed, and the key lives only in the in-memory keyring. It is destroyed by lock, sign-out, scope
  switch, dispose and its own expiry. After a reload the ciphertext is unreadable until the server releases the key again
  (this is how recovery and the 8-hour and 24-hour limits are enforced server-side as well).
- Guest scope: an ephemeral non-extractable key per purpose is generated locally and never leaves memory. A guest never
  calls the server and never writes a record anywhere (see below for the one read-and-purge IndexedDB visit).
- Handoff: the sender's `KeyProvider.create` issues the handoff key; the recipient's `release` happens only at a successful
  server claim (D31). The library never exports a key; the server holds the key record, the ciphertext goes in a separate table.

## What the later wiring must supply

1. A `KeyProvider` over `workspace_keys` and the handoff key record (`create`, `release`, optional `assertAccess` for the reauthentication check).
2. `schemaEpoch` (the data version string) and the scope (`{kind:'account', accountId}` or `{kind:'guest'}`), re-supplied through
   `switchScope` on every real identity change (F3 generation rule), after `signOut()` resolved.
3. Real-input signals only: call `noteActivity()` from keydown, pointerdown, touchstart, wheel handlers. Never from fetch, polling, token refresh or reconnect.
4. `await prepare()` before rendering any private view; render by state (`locked` shows the unlock prompt, which re-authenticates online, then `unlock()`).
5. `setPermissionDeadline` from the access check (coverage end, loss of authority), and `unlock({ permissionEndsAtWall })` after resume.
6. `onClear` hooks for print previews and object URLs it owns; subscribe to events to show warnings (`storage-unavailable`, `clock-rollback`, `cross-tab-unavailable`).
7. Keep only handles and `getSnapshot()` in Redux. Never copy the result of `peek`/`load` into shared state.
8. Purge legacy browser copies outside this library (`cob:*` session keys, `rec-tablet-export:*` in `localStorage`): this library never reads or deletes them.

## Points the documents leave undefined, and the conservative choice made

- Where keys live: documents say keys are separate from ciphertext and released by the service; chose server release, memory only, never persisted.
- Pending-edit key scope: one key per (account, work). A pending edit expires at the earlier of 24 h from its first write and its key's expiry.
- Another account's roster or handoff bytes are purged at startup; its pending edits are kept (isolated, unreadable, invisible) until their own 24 h,
  because purging them would defeat D30 recovery after an account switch.
- A guest start opens IndexedDB read-and-purge only (it can create an empty database) so a shared computer does not keep a previous roster. It writes no record and no meta row.
- "15 minutes offline" is continuous: reconnecting restarts the count; reconnecting is not activity. A known permission end caps the offline window and
  also ends roster and handoff records, not pending edits (D30 keeps them up to 24 h; the server re-checks on replay).
- An exact tie between idle and offline reports "idle". The idle lock also applies to guests.
- A lock or sign-out message from any tab locks this tab whatever its scope. Activity counts only for the same scope. Activity broadcasts are leading-edge
  throttled to one per second, so receivers may count activity up to one second older than it was (locks earlier, never later).
- Wall clock: high-water mark persisted in the database plus the newest record timestamp as a second witness; a start with the clock behind either purges
  everything (rollback), a forward jump ages records at once and also trips the idle lock. Tolerance 5 s.
- Handoff expiry at claim time is measured on the recipient's wall clock against the sealed expiry; the server clock is authoritative. A received roster lasts 8 h from the claim.
- IDs (work, edit, handoff) must be opaque tokens (letters, digits, `-`, `_`, up to 80); the library cannot prove opacity, it only refuses name-shaped strings.
- A failed deletion at sign-out leaves ciphertext, so a marker makes the next start purge every roster and handoff record.
- Rolling a record back to an older ciphertext revision is not detected (needs a server-held counter); expiry still bounds it.
- Web Locks serialise the startup sweep and sign-out purge across tabs; no presence locks. Without Web Locks or BroadcastChannel the library warns and runs on.

## Unverified here (jsdom and Node cannot prove)

Real background timer throttling and tab freezing; real IndexedDB eviction, quota and private-mode behaviour in each browser; bfcache and the Page
Lifecycle `resume` event; Safari, Firefox and mobile behaviour of Web Locks and BroadcastChannel; WebCrypto side channels; memory remanence after a key is dropped
(a garbage-collected `CryptoKey` or decrypted string may linger until overwritten); a script running in the page can read unlocked data (PRIV:58).
