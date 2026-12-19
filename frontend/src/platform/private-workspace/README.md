# Private workspace service

Framework-free library that keeps customer names and other private working data encrypted at rest in the
browser, locked when unattended, and gone when expired. It imports nothing from `features/`, `workflows/`,
`app/`, `lib/`, React or Redux. React uses it through [PrivateWorkspaceContext](../../app/providers/PrivateWorkspaceContext.tsx).

Source tags: `PRIV` = `docs/architecture/privacy.md`, `DEC` = `docs/architecture/decisions.md`,
`AUTH` = `docs/architecture/authentication.md`, `FE` = `docs/architecture/frontend.md`,
`F3` = `docs/frontend-refactor/frontend-refactor-and-redux-plan-2026-12-revised.md`.

## Public API (decided before the code)

```ts
const ws = createPrivateWorkspace({ scope, schemaEpoch, keyProvider, env?, persistence?, tabId? });
await ws.prepare();                 // MUST be awaited before rendering anything. state: preparing -> locked | unlocked | unavailable
ws.getState(); ws.getSnapshot();    // codes, counts, booleans only; JSON.stringify(ws) === JSON.stringify(snapshot)
ws.subscribe(listener);             // typed events: state, locked, warning, purged
await ws.unlock({ permissionEndsAtWall? });  // checks online access for the signed-in account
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
  assertAccess?(accountId): Promise<void>;            // online account access check during unlock()
}
```
Errors are `WorkspaceError` with a `code`; no message carries content.

## Rules, sources and the tests that pin them

Citations are `file:line` in this tree. Test names are `file > name` under this directory.

| Rule | Source | Pinned by |
| --- | --- | --- |
| AES-GCM, fresh random IV per record, never reused | PRIV:58 (distinct keys, protected storage) | `sealing` > "ciphertext differs for equal plaintext", "never reuses an IV across many seals", "refuses to proceed when the random source repeats an IV" |
| Associated data binds account, `schema_epoch`, purpose, work, record, revision, key reference, created and expiry (the nine fields are this library's DESIGN CHOICE; the documents only require that stored data be isolated per workspace and account: PRIV:64-66, DEC D11, F3 protocol) | design choice, grounded in PRIV:64-66 | `sealing` > "rejects a record whose associated %s differs" (9 fields), "associated data is an unambiguous encoding"; `signout` > "the other account cannot replay", "a value moved to another slot" |
| Distinct, non-extractable keys per purpose (roster, pending edits, handoffs) | PRIV:58 | `sealing` > "imported and generated keys are non-extractable", `privacy` > "are non-extractable and cannot be exported", "are distinct per purpose" |
| Keys kept apart from ciphertext, never in any web storage, dropped on lock, sign-out, expiry | PRIV:58 (OWASP separation of keys and data) | `privacy` > "never reach storage", "are dropped on lock, expiry and sign-out"; `startup` > "accounts write nothing to localStorage..." |
| Key release enforces expiry and identity (server side); client refuses a key past its expiry | PRIV:58, DB `workspace_keys` | `expiry` > "a key the server refuses to release...", `signout` > "the server refusing the pending-edit key" |
| Roster limit 8 h from import or claim, never extended | PRIV:54, DEC D29 | `expiry` > "is readable 1 ms before 8:00:00 and gone...", "is not extended by reads, edits, unlock or refresh signals" |
| Coverage window: offline at 12:26, coverage end 12:30, four minutes left | PRIV:54 | `locking` > "coverage ending 12:30 and going offline at 12:26 leaves four minutes, not fifteen"; `expiry` > "coverage window" (3 tests) |
| Pending edits 24 h from the original edit; expiry never writes | PRIV:56, DEC D30 | `expiry` > "is present at 23:59:59.999 and gone at 24:00:00, and expiry never writes", "a retry with the same edit ID keeps one record and the original deadline" |
| Handoff content 15 min; a claim at exactly 15:00 fails; one claim | PRIV:37, DEC D31 | `expiry` > "handoff limit (15 minutes)" (4 tests) |
| Monotonic plus wall clock, the more conservative wins; rollback detected (persisted high-water mark, purge on reload); forward jump handled. A DESIGN CHOICE: the documents only require tests with a controlled clock (PRIV:72) and a recheck after sleep (PRIV:58) | design choice | `expiry` > "clock handling" (4 tests), `locking` sleep cases |
| Lock after manual request, 10 min idle, 15 min offline, whichever first, both orders, exact boundaries | DEC D29, PRIV:49, AUTH:31 | `locking` > "lock timing" (all) |
| Activity is real input only; background refresh never counts | PRIV:42, FE:138, AUTH:31 | `locking` > "background refresh never postpones the idle lock", "a background refresh in one tab does not keep the other..." |
| Lock drops keys and revokes handles; nothing readable remains in the library, storage or exported state | PRIV:49, PRIV:42, F3 "Allowed data" | `privacy` > "no readable data after lock" (5 triggers, plus positive control) |
| Cross-tab: activity in one tab counts, a lock locks all, two unattended tabs both lock; degrade by locking more | AUTH:31, PRIV:72 | `locking` > "two tabs" (10 tests) |
| Account workspaces start locked until the online access check succeeds | PRIV:47, PRIV:49, DEC D29 | `startup` > "walks preparing -> locked -> unlocked -> locked", `locking` > "unlock requires being online", "unlock is refused when the access check fails" |
| `prepare()` purges expired and foreign bytes before anything can render | PRIV:60 | `startup` > "nothing is readable... while prepare() is still pending", "purge on start" (8 tests) |
| Recheck elapsed time after sleep, tab restore, visibility change | PRIV:58 | `expiry` > "sleep, restore and visibility" (4 tests) |
| Sign-out summary, then clear names, keys, previews; keep only encrypted pending edits with opaque IDs | DEC D30 and Q3, PRIV:51, PRIV:56 | `signout` > "sign-out" (5 tests); `review` > "review SF3" |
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

## Integration responsibilities

1. A `KeyProvider` over `workspace_keys` and the handoff key record (`create`, `release`, `assertAccess` to verify the current session and account access).
2. `schemaEpoch` (the data version string) and the scope (`{kind:'account', accountId}` or `{kind:'guest'}`), re-supplied through
   `switchScope` on every real identity change (F3 generation rule), after `signOut()` resolved.
3. Real-input signals only: call `noteActivity()` from keydown, pointerdown, touchstart, wheel handlers. Never from fetch, polling, token refresh or reconnect.
4. Await `prepare()` before rendering any private view. On startup, the provider automatically calls `unlock()` for a signed-in account, including when a cookie restores the session. After a lock, one click repeats the online account access check without asking for a password. If access fails, private data stays locked.
5. `setPermissionDeadline` from the access check (coverage end, loss of authority), and `unlock({ permissionEndsAtWall })` after resume.
6. `onClear` hooks for print previews and object URLs it owns; subscribe to events to show warnings (`storage-unavailable`, `clock-rollback`, `cross-tab-unavailable`).
7. Keep only handles and `getSnapshot()` in Redux. Never copy the result of `peek`/`load` into shared state.
8. Purge legacy browser copies outside this library (`cob:*` session keys, `rec-tablet-export:*` in `localStorage`): this library never reads or deletes them.

## Points the documents leave undefined, and the conservative choice made

- Where keys live: documents say keys are separate from ciphertext and released by the service; chose server release, memory only, never persisted.
- Pending-edit key scope: one key per (account, work). A pending edit expires at the earlier of 24 h from its first write and its key's expiry.
- Another account's roster or handoff bytes are purged at startup only when abandoned (see the Web Locks bullet); its pending edits are kept (isolated, unreadable, invisible) until their own 24 h,
  because purging them would defeat D30 recovery after an account switch.
- A guest start opens IndexedDB read-and-purge only (it can create an empty database) so a shared computer does not keep an abandoned roster. It writes no record and no meta row.
- "15 minutes offline" is continuous: reconnecting restarts the count; reconnecting is not activity. A known permission end caps the offline window and
  also ends roster and handoff records, not pending edits (D30 keeps them up to 24 h; the server re-checks on replay).
- An exact tie between idle and offline reports "idle". The idle lock also applies to guests.
- A lock or sign-out message from any tab locks this tab whatever its scope. Activity counts only for the same scope. Activity broadcasts are leading-edge
  throttled to one per second, so receivers may count activity up to one second older than it was (locks earlier, never later).
- Wall clock: high-water mark persisted in the database plus the newest record timestamp as a second witness; a start with the clock behind either purges
  everything (rollback), a forward jump ages records at once and also trips the idle lock. Tolerance 5 s.
- Handoff expiry at claim time is measured on the recipient's wall clock against the sealed expiry; the server clock is authoritative. A received roster lasts 8 h from the claim.
- A failed deletion at sign-out leaves ciphertext, so a marker makes the next start purge every roster and handoff record.
- Rolling a record back to an older ciphertext revision is not detected (needs a server-held counter); expiry still bounds it.
- Web Locks: an exclusive lock serialises the startup sweep and the sign-out purge across tabs. Every account-scope workspace also holds a
  shared presence lock for its life (`cob-private-workspace:live:<account>`); a sweep tests it with `ifAvailable` to learn whether any tab of that
  account is alive. Without Web Locks or BroadcastChannel the library warns and runs on.
- Another scope's roster or handoff on disk: a different scope (a guest, or another account) never reads it (no key, wrong associated data) and does
  NOT delete it while the owning account may still be using it. It removes it at startup only when it is expired, corrupt, of another epoch, or
  provably abandoned (no tab of that account holds the presence lock). The owning account's sign-out deletes it at once (the sign-out scan covers every
  record of the account on disk, including those another tab wrote) and expiry removes it otherwise. Without Web Locks abandonment cannot be proven, so the
  bytes stay (unreadable) until expiry or the owner's sign-out. `review` > "review SF4" tests both directions.
- Timestamps: createdAt/expiresAt are plaintext in the record and are inside the associated data. They are never reused for a re-seal unless proven by an
  authenticated decrypt (or written by this page); a record whose stored life exceeds the purpose limit is purged as tampered. A re-seal clamps expiry to
  created + the purpose limit and to the key's expiry.
- Identifiers (work, edit, handoff, account): this is a FORMAT CHECK ONLY. Callers must generate identifiers randomly; a name-like string of exactly 22, 32 or 43 allowed characters (for example `AveryAdamsAveryAdamsAv`, 22 characters) passes. Allowed: a UUID, or hex / base64url of exactly 128, 192 or 256 bits. That is a FORMAT check: it refuses names,
  addresses and short text, but it cannot prove an identifier is random. Callers must generate them randomly.
- The coverage / permission cap survives a lock; `signOut` and `switchScope` clear it.
- The persisted wall-clock mark is refreshed at most once a minute from `noteActivity` and from every deadline check.
- The in-memory "seen IV" set only guards against a broken random source within one page; it is bounded (4096, oldest first).
- Hashing the account ID in storage keys was NOT done: the account ID is a UUID, not a name, and an unkeyed hash of a UUID protects against nobody who can
  already read the server or the session; it would add async plumbing to every key, AAD and sweep comparison. The account ID, work ID, edit ID, revision,
  timestamps and key reference are therefore visible in clear in the database, and the ciphertext length reveals roughly how large a roster is.

## Unverified here (jsdom and Node cannot prove)

Real background timer throttling and tab freezing; real IndexedDB eviction, quota and private-mode behaviour in each browser; bfcache and the Page
Lifecycle `resume` event; Safari, Firefox and mobile behaviour of Web Locks and BroadcastChannel; WebCrypto side channels; memory remanence after a key is dropped
(a garbage-collected `CryptoKey` or decrypted string may linger until overwritten); a script running in the page can read unlocked data (PRIV:58).

## Accepted inherent limits

- BroadcastChannel is unauthenticated. A forged `lock` or `signout` message only locks more. A forged same-scope `activity` message can postpone the
  idle lock; that is the same trust as any same-origin script, which could already read unlocked data.
- A wall-clock rollback with no persisted witness (a cleared database, or a rollback longer than the mark's age plus tolerance) is undetectable here; the
  strong limit is the server refusing to release a key past its expiry.
- Rolling a record back to an older, valid ciphertext revision cannot be detected without a server-held counter. Expiry still bounds it.
- `peek` and `load` hand the caller a reference to plaintext. Callers must never put those values, or the workspace instance, in Redux or any shared
  state; browser devtools keep copies of whatever they observe.
- A handle id is the capability. Anything holding a live handle object can call `peek` on it; handles die with every lock.
- On a shared device, someone with devtools can see the database name, account ID, work IDs, edit IDs, revisions, timestamps, key references and ciphertext
  sizes of retained pending edits, and the plaintext of anything currently unlocked in memory. They cannot read locked data without a key from the server.
- Anyone with devtools can delete retained pending edits (or a roster); this is a loss, not a disclosure, and recovery is by reimport.
- The associated data and the clock design are this library's own choices (see the table), not statements in the privacy document.
- The presence lock `cob-private-workspace:live:<accountId>` puts the account ID in a lock name, so same-origin code can read it through `navigator.locks.query()`
  (same exposure as the account ID stored in clear in the database). A `lock()` does NOT release the presence lock (a locked-but-open tab keeps its roster safe
  from other scopes' sweeps; pinned by `review` "N10"); sign-out, scope switch and dispose release it ("N6").
- Residual: a foreign, non-expired roster is not tracked by a timer in another scope's tab. In a long-running other-scope tab it is removed by that scope's
  next startup sweep, by its owner's sign-out, or by its owner's own expiry timer, not exactly at expiry. It is unreadable meanwhile. A timer was not added:
  a different scope cannot authenticate the record's timestamps, so acting on them from there would be trusting unauthenticated metadata.
- Residual: a sibling tab's in-flight write that lands after another tab's sign-out scan persists as ciphertext until its expiry (the writing tab's own
  sign-out guard deletes it only when that tab signs out; the next startup sweep of the owning account does not remove a live own roster).
