# Upstream Divergence Log

This fork (`DanielGGordon/t3code`, tracked as `origin`) is based on
[`pingdotgg/t3code`](https://github.com/pingdotgg/t3code) (`upstream`). We periodically
review upstream commits and pull in the ones we want. This file is the running record of
**what we pulled, what we skipped, and why** — so future syncs don't re-litigate decisions
already made, and so anyone reading the fork understands how it diverges.

## How to use this log

- When reviewing a batch of upstream commits, add a dated section below.
- Record the upstream review point (last upstream commit considered), what was pulled,
  and — just as important — what was **deliberately skipped** and the reasoning.
- Keep decisions durable: if we skip something now but might revisit it, say so explicitly.

## Standing policy

- Claude usage limits follow the signed-in account (`requireUsageAccount`, `readAccount`). Keep this
  fork-only change on merge until upstream handles account switches itself. When a usage read fails
  (Anthropic rate limits them), reports from the confirmed login's own sessions still fill the
  limits in (`isConfirmedUsageAccount`).
- **Android / native mobile: taken as-is, not tested.** Since the 2026-07 move to true merges we
  no longer cherry-pick around upstream's mobile work — `apps/mobile` comes in wholesale with each
  sync. We are not investing in the mobile app on this fork: mobile changes are not tested, fixed,
  or maintained here, and resolving a sync never waits on mobile. (Policy updated 2026-10-06 at the
  user's direction; previously "do not pull".)
- **Paired browser sessions renew while used (2026-12-31).** Upstream ends a cookie session 30 days
  after pairing, however much it is used. The fork's `getSessionState` moves the session row out
  (`extendUsedSession`, shared with peer links) unless the second factor is due, `SessionStore.verify`
  takes a cookie session's deadline from its row, and `/api/auth/session` always re-sets the cookie.
  This removed the fork's `isSecureRequest` helper (`auth/browserOrigin.ts`).
- **Telemetry is opt-in (2026-11-30; moved 2026-12-23).** Upstream sends product analytics (PostHog
  via `ingest.t3.codes`) and relay traces (Axiom) at its Minimal tier by default. Since upstream's
  tiered telemetry (#56412) every path asks `resolveTelemetryStatus` in
  `packages/shared/src/otelEnvironment.ts` (server analytics, server and desktop relay tracing, the
  published relay-tracing config). The fork's gate lives there: unless `T3CODE_TELEMETRY_ENABLED`
  is an explicit true, the tier is Off and locked, whatever the saved tier or
  `T3CODE_TELEMETRY_TIER` say. With the opt-in, the saved tier applies (a saved Off stays Off).
  At every sync, re-check that gate line (`if (!T3CODE_TRUE.includes(enabled)) return locked("off", …)`),
  and grep upstream's diff for any new telemetry default, tier switch or analytics/trace sender.

---

## 2027-01-01 — True merge of upstream through `7af51ccf4` (2027-01-01)

484 upstream commits since `faf6f8866`, from the scheduled 08:00 UTC run. 34 files conflicted
(one mobile, taken as upstream's; no modify/delete). Four parallel Opus subagents resolved the
server and web files (Claude provider, server core, web chat, web shell); the coordinator took
migrations and docs. The commits split into 420 `fix`, 47 `perf` and 6 `feat`. Web-facing
highlights:

- **Command palette** copies a highlighted thread (`#69007`); the version in Settings opens its
  GitHub release (`#63733`).
- **Queued skills:** a queued skill can stop the current turn and send (`#69653`).
- **Phone alerts** for finished turns wait while you're at a computer (`#70434`; relay-side,
  untested here).
- **Claude usage by token:** usage limits are now keyed per credential (OAuth token hash) as well as
  per login.
- **Docs:** upstream cut most user guides down to short pages (README index, remote access,
  telemetry, keybindings, thread sidebar, voice input, Claude provider, FAQ).
- Hundreds of small web fixes (Escape/Enter/focus handling in menus and previews, pop-out
  windows, diff and preview details) and perf work on the client runtime.

### Migration numbering (offset +4 continues)

Upstream's 192 `RunInstanceExecutionOrder` (an index rebuild on projection runs) runs at fork id
**196**; `BUILD_MIGRATION_HEAD` is 196. No new long, prefetch or deadline-breaking ids. The
ledger tests follow (`034_035` contiguous 36..196, the reconcile fixtures and the stock-adoption
range through 196). Rehearsed on a full copy of prod's 15.6 GB `statev2.sqlite`: ledger
195 → 196, a second run did nothing, `quick_check` ok.

### Resolutions worth knowing

- **Claude usage accounts:** upstream's token-keyed credentials (`tokenHash`,
  `workspaceTokenKey`, `stampCredential`) come in whole; the fork's "usage follows the signed-in
  account" rule is layered on top for saved logins only. `readAccount` returns nothing when a
  token is in use from any source, and `ClaudeProvider` shows token-login usage without an email
  (tokens are told apart by upstream's credential key). Upstream's `readOrganizationId` /
  `resolveCapabilities` are dropped (the fork's `readAccount` supplies the workspace). Known gap:
  `managedProvider.applyUsageLimits` still requires `update.account.email` under
  `requireUsageAccount`, so live rate-limit events for _token_ logins are ignored (their limits
  refresh on health/usage checks only). Saved logins, which prod uses, are unaffected.
- **Orchestrator disk hold:** upstream's new `queueBehindRun === limitedRun` was true when both
  were `undefined`, which the fork's disk-space hold reaches; it is now guarded with
  `limitedRun !== undefined`.
- **Usage-limit recovery query:** the fork's keep-alive exclusion now sits inside
  `CASE WHEN json_valid(r.payload_json)`, so upstream's corrupt-row test no longer aborts the sweep.
- **Auth:** the fork's shared `extendUsedSession` replaces upstream's `renewPeerLinkSession`;
  upstream's `authenticateMcpClient(request, { keepLinkExpiry })` is kept.
- **Right panel:** `openFile(ref, path, line, tabMode, cwd, dialogRequestId)`: the fork's `cwd`
  stays fifth, upstream's request id is sixth (`FilePreviewDialog` passes `undefined` for cwd).
- **Sidebar:** upstream's deferred snooze menu (`prepare`) is combined with the fork's exported
  snooze button (TileWall uses it) and touch swipe row.
- **Composer:** the editor handle has upstream's `focusWhereLeft` plus the fork's keyboard-on-demand
  methods; the fork still hides upstream's mic and keeps `mod+shift+d` off. The archive shortcut
  in the draft hero got the same hold-to-repeat guard upstream gave the pin shortcut.
- **QueuedRunsControl:** upstream dropped `resume` / `thrownErrorMessage`; the fork's "Start
  anyway" (disk hold) needs them, so they are back.
- **MCP `t3_queue`:** upstream's shorter description plus the fork's `resume` action.
- **Docs:** upstream's shortened pages taken; fork-only content re-added (two-factor and
  new-device alerts in remote access, the opt-in telemetry section and precedence, fork commands
  in keybindings, quick voice button, cache keep-alive, small servers, test deployments,
  notifications API).
- **Agent context budget:** re-measured 6936 / 8727 / 65791 (the fork's tools add 725 bytes).
- **Translations:** no conflicts; `i18n:check` passes after `i18n:generate`.

### Known baseline failures

- **Server (19):** unchanged (ProjectionStore 9, Orchestrator control-reads 1, ServerBrowser 6,
  ServerBrowserPage 1, Antigravity 2; Node 24 lacks `StatementSync.stat` /
  `Uint8Array.fromBase64`).
- **Web browser:** `ThreadDetailsPanel.browser.test.tsx` has 3 failures that also fail on
  `origin/main` before this merge (branch combobox, Changes row and linked-issue link not found),
  plus upstream's new "opens uncommitted changes from a pinned checkout under a plain folder",
  which fails the same way. Suspected cause: the fork's condensed-chrome visibility gating in the
  test setup.
- **Typecheck:** clean in all six packages. Contracts, client-runtime, shared, provider-core and
  web unit tests all pass.

---

## 2026-12-30 — True merge of upstream through `faf6f8866` (2026-12-30)

394 upstream commits since `09a265b66`, run on Dan's request a day after the last sync (the
scheduler now uses a single 08:00 UTC trigger; see the skill). 19 files conflicted (none
mobile, no modify/delete); the coordinator resolved them without subagents. The commits split
into 335 `fix`, 31 `perf` and 16 `feat`, and the feats are all mobile except one. Web-facing
highlights:

- **Labs cleanup** (`af9d744d9`): settings that graduated left Labs (boring sidebar → General,
  fast worktree checkout → Worktrees), and the riskier toggles (for now "fold background
  updates") moved to a hidden **Slop** section that typing `i love slop` into Settings search
  unlocks. It stays visible while one of its toggles is on.
- **Performance:** the composer model picker opens on press without re-rendering the editor;
  streaming markdown reuses finished nodes; the composer skips full-document scans while typing;
  pending file comments refresh without re-splitting the file; repeat Find in Thread searches
  are faster; sends no longer look up the owner of every subagent provider thread (new
  migration below); idle threads open with one history scan fewer; Antigravity threads share one
  process; turns starting together share one agent-server check.

### Migration numbering (offset +4 continues)

Upstream's 191 `SubagentThreadIndex` runs at fork id **195**; `BUILD_MIGRATION_HEAD` is 195. No
new long, prefetch or deadline-breaking ids. The ledger tests follow (`034_035` contiguous
36..195, the reconcile fixtures through 195). Rehearsed on a full copy of prod's 15.6 GB
`statev2.sqlite`: ledger 194 → 195, a second run did nothing, `quick_check` ok.

### Resolutions worth knowing

- **Queue hold on create:** upstream added `promotedRun?.queueHeld !== false` (Send now released
  this message) to the inherited-hold clause. The fork keeps that clause in its own branch so it
  carries the held queue's disk-space reason; the new condition went into that branch.
- **Queue resume:** upstream's `worktreeSetupBlocksQueue(projection)` replaces the reload of
  failed/interrupted runs; the fork's `ensureQueueProviderAvailable(..., undefined, nextRun)`
  arguments stay.
- **Model picker:** upstream's docked `focusSearchOnOpen` and press-to-open ref plus the fork's
  touch layout: touch or coarse pointers still focus the popup. Upstream moved the picker's open
  state into a store; the fork's touch "Model" row in the folded composer menu now calls
  `modelPickerOpen.setState(true)` (`ComposerControlsBar.tsx`, caught by typecheck).
- **Composer placeholder:** upstream's `keepsOfferSpace` invisibility on top of the fork's shared
  `COMPOSER_PLACEHOLDER_CLASS`.
- **Thinking rows:** the fork's "Thinking · about N tokens" label stays, using upstream's new
  `collapseWorkEntryWhitespace`.
- **Scrollable output:** upstream's `aria-keyshortcuts="Space Shift+Space"` added inside the
  fork's `TouchCollapsibleBlock` wrappers (`TimelineWorkEntryRow`, `V2ItemInspector`).
- **File preview:** the fork keeps its own worker pool (`WorkerPoolContext`) rather than
  upstream's `DiffWorkerPoolProvider` wrapper; upstream's fix that drops the theme from the
  editable surface's key (comments survive an appearance switch) is applied to the fork's
  `viewerTheme` prop.
- **Keybindings:** the fork's per-project new-thread slots, tile wall and "my shortcuts" plus
  upstream's new browser preview commands.
- **Notifications:** the fork's cache keep-alive nudge exclusion plus upstream's
  `inSidebarScope` rename.
- **AGENTS.md:** upstream condensed its generic half (Protect the running app, Working locally,
  Hit every surface, …); taken as-is below the fork notes, except the Pull requests line, which
  states the fork's "every change goes through a PR you merge yourself" rule.
- **Agent context budget:** re-measured 6938 / 8729 / 66206 (the fork's tools still add 738
  bytes).
- **Translations:** no conflicts; `i18n:check` passes with no regeneration needed.

### Known baseline failures

- **Server (19):** unchanged from the 2026-12-29 entry (ProjectionStore 9, Orchestrator
  control-reads 1, ServerBrowser 6, ServerBrowserPage 1, Antigravity 2; Node 24 lacks
  `StatementSync.stat` / `Uint8Array.fromBase64`).
- **Shared:** all pass this time (the gt-i18n failures are gone).
- **Typecheck:** clean in all six packages (the `markdownLinks.ts` error is gone).
- **Web browser:** `FilePreviewPanel` "types where the user clicked in a file shown in another
  window" failed once in a parallel run under load and passed on rerun (37/37 alone).

---

## 2026-12-29 — True merge of upstream through `09a265b66` (2026-12-29)

780 upstream commits since `0fbfdfe2c`, done by the `upstream-sync` skill on a scheduled run. Only
14 files conflicted (none mobile, no modify/delete), so the coordinator resolved them without
subagents. Again almost all fixes (688 `fix`, 72 `perf`, 8 `feat`; upstream reverted its "agents can see usage limits" feature in the same window). Web-facing highlights:

- Settings → Sharing lists shared threads and can stop sharing them;
- a Labs toggle folds background updates once a newer reply replaces them;
- ChatGPT connections recommend switching to the Codex CLI;
- Grok Build replaces Cursor in the editor picker;
- `notifyOnCompletion` watches now survive a server restart (new `launch_notices` table);
- status.t3.codes (upstream's own infra; not deployed here).

### Migration numbering (offset +4 continues)

Upstream's 187 `RunningNativeSubagentIndex` … 190 `LaunchNotices` (4 new) run at fork ids
**191–194**; `BUILD_MIGRATION_HEAD` is 194. Upstream marked 188 long; `LONG_MIGRATION_IDS` stays in
upstream ids mapped through `upstreamMigrationId`. No new prefetch or deadline-breaking ids.
Upstream's new `Migrations.test.ts` case (multiline inline-code search text) runs to fork 191 then 192. The ledger tests follow. Rehearsed on a full copy of prod's 15.6 GB `statev2.sqlite`:
ledger 190 → 194 in 1.2 s, a second run did nothing, `quick_check` ok.

### Resolutions worth knowing

- **Queue order:** upstream replaced renumbering the queue behind a steer follow-up with sort keys
  (`lastQueuePosition`, `steerQueuePosition`, `moveQueuedRun`); the fork's shuffle loop is gone.
  Every hold release still goes through `withQueueHold`, so the fork's disk-space hold reason is
  cleared too, including upstream's two new release sites (promote-to-steer and the
  answered-request release).
- **Queue resume:** upstream moved the usage-limit and disabled-instance checks into
  `ensureQueueProviderAvailable`; it gained the fork's `queuedRun` argument so a usage-limit
  continuation that low disk queued can still start.
- **Thread launch (MCP):** the fork's "sooner-resetting subscription" pick for an inherited Claude
  model sits ahead of upstream's new `replaceHiddenModel` defaults and `agentStartedSelection`.
- **Thread groups on create:** upstream's "a launched thread joins its launcher's group" logic,
  reading the fork's already-loaded `settings`.
- **Server startup:** `allowLegacySeed` wraps upstream's new `ServeError` → `UserError` mapping.
- **Codex models:** the fork's preferred-default warning keeps its precomputed `models`; upstream's
  reasoning-effort step is applied after it.
- **`t3_queue` tool:** upstream's shorter promote_to_steer wording plus the fork's `resume` action.
- **Command palette:** upstream's required `searchScope: "group"` went into the fork's shared
  new-thread input, so the archived-projects section gets it too.
- **Keybindings settings:** the fork's chord-aware `parseKeybindingKey` stays; upstream's
  `normalizeEventKey` import is added.
- **Context menu fallback:** upstream's titlebar-aware max height plus the fork's touch sizing.
- **Two new upstream tests** needed fork props: `FileBrowserPanel.browser.test.tsx` passes the
  re-root props, and `operations/commands.test.ts` stubs the fork's `EnvironmentThreads.prefetch`.
- **Agent context budget:** re-measured 6965 / 8756 / 66219 (the fork's tools still add 738 bytes).
- **Translations:** no conflicts; `i18n:check` passes with no regeneration needed.

### Known baseline failures

Same classes as the 2026-12-26 entry (Node 24.22.1 on this box):

- **Server (19):** `ProjectionStore` (9) and `Orchestrator.control-reads` (1) need Node 26's
  `StatementSync.stat`; `ServerBrowser` (6, up from 3: upstream added recording tests) and
  `ServerBrowserPage` (1) need `Uint8Array.fromBase64`; `AntigravityDriver` (1) and
  `AntigravityRuntimeHealth` (1).
- **Shared (9):** the 8 gt-i18n "I18nConfig … not initialized" failures plus upstream's new
  `codexMarkdownDirectives` case of the same kind (file identical to upstream).
- **Typecheck:** only the `markdownLinks.ts` `"inlineMath"` comparison; the `Map.groupBy` errors
  from the last entry are gone.
- **Lint / knip:** no new lint errors in the files the merge resolved. Knip lists the same 43 unused
  fork exports and `SidebarProjectScopeMenu.tsx`, plus the mobile `CacheKeepAliveToggle.tsx`
  (mobile is not maintained here).

---

## 2026-12-26 — True merge of upstream through `0fbfdfe2c` (2026-12-26)

820 upstream commits since `31c16ec5c`, done by the `upstream-sync` skill on a scheduled run with
conflicts split across four parallel subagents (server, web shell, chat and packages,
translations); the coordinator took the migrations. Again mostly fixes (644 `fix`, 98 `perf`,
43 `feat`). Web-facing highlights:

- **GitHub Copilot is a built-in provider** (runs through its SDK; sign in and out from T3, and
  historical token and API cost tracking). It comes in as-is; the fork has no Copilot-specific code.
- T3 Code Wrapped 2026 (a sidebar item and a `/wrapped` page);
- moving a thread with the project picker;
- Settings → Sharing & access shows who has access across environments, and its switches change
  every environment in scope; the layers menu can apply a setting to every environment;
- editing a project's own MCP server; an MCP server's arguments are a list of rows;
- Bitbucket Data Center source control; OpenAI Sound clips in Codex threads;
- `t3 thread settle|unsettle` and `t3 thread start --local` on the CLI;
- the MCP gateway and Simlock pools leave Labs.

70 files conflicted (one modify/delete), none mobile.

### The contracts barrel is gone

Upstream #64051 deleted `packages/contracts/src/index.ts`; every import names a module
(`@t3tools/contracts/<module>`). The fork-only modules `asks`, `notification` and `voice` were added
to `exports` in `packages/contracts/package.json`. About 100 fork files that imported from the
barrel were rewritten by a one-off codemod (each name goes to the module that declares it); new fork
code must import from the module too.

### Migration numbering (offset +4 continues)

Upstream's 180 `ScopedMessageSearchThreadTriggers` … 186 `ResumingMessageIndex` (7 new) run at fork
ids **184–190**; `BUILD_MIGRATION_HEAD` is 190. Upstream marked 181, 184, 185 and 186 long and added
185 to the prefetch list; both lists stay in upstream ids mapped through `upstreamMigrationId`
(`PREFETCH_MIGRATION_IDS` is now `[139, 149, 153, 185]`). The deadline-breaking id is still upstream 139. Upstream's new `Migrations.test.ts` case runs to fork 187 then 190. The ledger tests follow.
Rehearsed on a full copy of prod's 15.6 GB `statev2.sqlite`: ledger 183 → 190 in 2.5 s, a second
run did nothing, `quick_check` ok.

### Resolutions worth knowing

- **Usage scan:** upstream's new `UsageService` scan (scan lock, read concurrency 2) comes in; the
  fork's quick first pass (preview files, 16 MB cap, "Loading usage history") is re-applied on top,
  and the fork's thread-spend pricing sits beside upstream's new `readRates`.
- **Device shutdown by name:** upstream #65528 fails `close(shutdown)` when the thread has no matching
  session. The fork keeps shutting down a named device (serial or AVD) the thread never opened;
  upstream's error applies with no `deviceId`, or for a pool alias. One line of upstream's
  `DeviceService.test.ts` now passes no `deviceId` (as written it named another thread's device).
- **Emulator GPU:** upstream's flag list (`-gpu host` on Macs) is wrapped in the fork's GPU-less
  `swangle_indirect` fallback in `sshDevice.raw.cjs`. Upstream's "imagefile-capable SDK on Linux"
  case in `LocalDeviceHost.test.ts` now expects the fork's fallback when the host has no render node.
- **`t3 project` CLI:** upstream moved the offline layer into `projectOffline.ts`; the fork's
  `layerProjectCliRuntime` (used by `t3 import` and `t3 session`) lazy-imports it.
- **Command palette:** upstream's `buildNewThreadInProjectItems` builds both the open projects and
  the fork's archived-projects section.
- **Sidebar:** the fork's project-scope picker runs on upstream's `resolveProjectScope`; upstream's
  "Show all projects" chip renders under it (the picker gained an optional `triggerRef`). The fork's
  Asks item sits before upstream's Wrapped item.
- **Access settings:** upstream wrapped the page in `AccessSettings`; the fork's two-factor settings
  moved to its end, so they show whichever environment is selected.
- **Thread status:** upstream's quiet-scheduled-run rule plus the fork's keep-alive rule (a keep-alive
  ping after the user read the thread is not Done).
- **Orchestrator:** the keep-alive refusal still runs first in `dispatchMessage`.
- **Translations:** a key-wise three-way merge kept the 61 fork-only keys per locale; `i18n:check`
  passes with no regeneration needed.
- **Agent context budget:** re-measured 6968 / 8759 / 66085 (the fork's tools still add 738 bytes).

### Known baseline failures

All of these also fail on a pure `upstream/main` checkout on this box (Node 24.22.1), as recorded
in the 2026-12-23 entry:

- **Server:** `ProjectionStore` (9) and `Orchestrator.control-reads` (1) call Node 26's
  `StatementSync.stat`; `ServerBrowser` (3) and `ServerBrowserPage` (1) need
  `Uint8Array.fromBase64`; `AntigravityDriver` (1) and `AntigravityRuntimeHealth` (1).
- **Shared (8):** `openVsxThemes` (3), `vscodeThemeImport` (1), `threadLinks` (3) and
  `thirdPartyLicenses` (1), all gt-i18n "I18nConfig … not initialized".
- **Typecheck:** the `markdownLinks.ts` `"inlineMath"` comparison (provider-core), and new from
  upstream: `packages/shared/src/wrappedReport.ts` uses `Map.groupBy`, which apps/web's `lib`
  (ES2023) does not declare (44 errors in the apps/web typecheck; the file is identical to upstream).
- **Lint:** all 532 `check:changed` lint errors are on lines unchanged from `origin/main`. Knip lists
  the same 43 unused fork exports and upstream's `SidebarProjectScopeMenu.tsx`.

---

## 2026-12-23 — True merge of upstream through `31c16ec5c` (2026-12-23)

1,177 upstream commits since `797aa748f`, done by the `upstream-sync` skill on a scheduled run with
conflicts split across five parallel subagents (migrations, server, web shell, chat and packages,
translations). Again mostly fixes and performance (875 `fix`, 228 `perf`). Web-facing highlights:

- tiered telemetry (Off / Minimal / Full in Settings → Privacy & telemetry), kept opt-in here;
- chat file links open in a dialog; one click opens the thread a message, launch or notice came
  from;
- adding a secret to a message from the composer;
- desktop notifications can skip finished turns;
- a Labs setting that deletes old tool calls to shrink the database;
- managed policies from a signed remote file; ML-DSA relay keys for T3 Connect;
- Claude Opus 5.6 and Sonnet 5.6 in the model list; Cursor SDK 1.7.0;
- root `engines.node` is now 26.15.1 (security fixes). The server still accepts `>=24.10`, and
  prod keeps running Node 24 under mise; the only Node-26 APIs used (`StatementSync.stat`,
  `Uint8Array.fromBase64`) are in tests and in the preview recording page script, which runs in
  Chromium.

49 files conflicted (no modify/delete), none mobile.

### Migration numbering (offset +4 continues)

Upstream's 170 `TaskFolderBaseBranch` … 179 `ContextHandoffWindowIndex` (10 new) run at fork ids
**174–183**; `BUILD_MIGRATION_HEAD` is 183. Upstream added no new long, prefetch or
deadline-breaking ids. The ledger tests (`reconcileMigrationLedger.test.ts`,
`034_035_ForkMigrationOffset.test.ts`) follow. Rehearsed on a full copy of prod's 15.6 GB
`statev2.sqlite`: ledger 173 → 183 in 1.4 s, a second run did nothing, `quick_check` ok.

### Resolutions worth knowing

- **Telemetry:** upstream deleted `enabledByDefault` and the flag in `isRelayTracingEnabled`; the
  fork's opt-in moved into `resolveTelemetryStatus` (see Standing policy). Settings shows the level
  as "Locked by T3CODE_TELEMETRY_ENABLED" until the host opts in. Upstream's CI detection was dropped
  as redundant. `docs/user/telemetry.md` and `docs/user/faq.md` say the fork is off by default.
  `AnalyticsService.test.ts` and `otelEnvironment.test.ts` opt in for upstream's tier tests, plus a
  test that a saved Full sends nothing without the opt-in.
- **Orchestrator:** the keep-alive refusal still runs first in `dispatchMessage`, ahead of upstream's
  answer routing; `dispatchMessage` keeps upstream's `options` and takes `maxPings` after it.
- **Server launch:** upstream moved the launch into `serverStartup.ts`; the fork's
  `allowLegacySeed` wrapper moved with it, and the voice transcription layer is re-added in
  `server.ts`.
- **SSH device script:** upstream moved it to `device/sshDevice.raw.cjs`; the fork's GPU-less
  emulator fallback is ported there.
- **Workspace writes:** the fork's `~/` expansion moved into upstream's new `writeFile` path.
- **Chat header:** upstream's origin link (`originTitle` / `onOpenOrigin`) replaces the fork's
  parent-thread link; the fork's context-window and restart-flag props stay.
- **Composer:** the fork footer keeps its touch "Secure keys" button (now
  `onClick={() => secureKeysStable()}` since `secureKeys` takes arguments). Upstream's "Add a
  secret" item reaches the desktop footer through `ComposerAttachButton`; the fork's touch footer
  has no entry for it yet.
- **Command palette:** the fork's archived-projects section stays; the fork's "new thread goes to
  the current thread's project" rule gave way to upstream's target pick (preferred project, then a
  machine with a ready provider).
- **Moved helpers:** `NotificationBell.tsx` and `ProjectPickerStage.tsx` import the relative-time
  helpers from `@t3tools/client-runtime/relative-time`.
- **Terminal paste:** upstream's stricter macOS rule taken; the fork's Linux Ctrl+V paste kept.
- **Translations:** a key-wise three-way merge kept 40 fork-only keys per locale; `i18n:generate`
  then dropped 55 keys nothing uses.
- **Agent context budget:** re-measured 6972 / 8763 / 66135 (the fork's tools still add 738 bytes).

### Known baseline failures

All of these also fail on a pure `upstream/main` checkout on this box (Node 24.22.1):

- **Server (16):** `ProjectionStore` (9) and `Orchestrator.control-reads` (1) call Node 26's
  `StatementSync.stat`; `ServerBrowser` (3) and `ServerBrowserPage` (1) need
  `Uint8Array.fromBase64`; `AntigravityDriver` (1) and `AntigravityRuntimeHealth` (1).
- **Shared (8):** `openVsxThemes` (3), `vscodeThemeImport` (1), `threadLinks` (3) and
  `thirdPartyLicenses` (1), all gt-i18n "I18nConfig … not initialized".
- **Typecheck:** the `markdownLinks.ts` `"inlineMath"` comparison, as before.
- **Lint:** `check:changed` now lints most of the tree; every error in a fork file the merge
  touched is on a line unchanged from `origin/main`. Knip lists 43 unused fork exports and
  upstream's `SidebarProjectScopeMenu.tsx` (the fork uses its own project picker).

## 2026-12-20 — True merge of upstream through `797aa748f` (2026-12-20)

953 upstream commits since `803b640bf`, done by the `upstream-sync` skill on a scheduled run with
conflicts split across four parallel subagents. Mostly fixes and performance work (about 450
`fix(server|web)` and 110 `perf(web|server)` commits). Web-facing highlights:

- filter the sidebar's projects and threads by environment;
- review pasted API keys inline and secure them together;
- `/fork` from the last agent reply;
- mask sensitive details while screen sharing;
- an option to share the right panel's width across threads;
- an offer to move heavy threads off an overloaded machine;
- workflow definitions stay open across servers;
- agent feedback in Maintenance, defaulting to "When I ask";
- read-only `t3 usage` CLI commands, Bitbucket Pipelines checks, Cohere Transcribe 2 dictation.

33 files conflicted (no modify/delete); none were mobile.

### Migration numbering (offset +4 continues)

Upstream's 161 `TimelineHistoryReadIndexes` … 169 `LiveWindowReadIndexes` (9 new) run at fork ids
**165–173**; `BUILD_MIGRATION_HEAD` is 173. The auto-merge had registered them at their upstream
ids, colliding with the fork's 161–164; they were moved. Two id-sensitive spots upstream added
also go through `upstreamMigrationId`: `LATEST_DEADLINE_BREAKING_MIGRATION_ID` (upstream 139 →
fork 143, compared against the reconciled ledger in `cloud/servicePreflight.ts`) and the
migration-prefetch trigger in `runMigrations` (upstream 139/149/153 → fork 143/153/157).
Upstream's rewrite of the existing `149_HomeWidgetInlineWorkOutput.ts` (query only) was taken.

Prod's ledger was still at 137 (the 2026-12-17 sync was never redeployed; prod served
`fa5858e82` from 2026-12-08). A full prod-copy rehearsal was skipped: the 15.6 GB database plus
10 GB headroom did not fit the 20 GB free. Instead prod's real schema and ledger (no rows) were
copied and migrated: 137 → 173, 36 migrations, and a second run did nothing.

### Resolutions worth knowing

- **Environment filter in the fork's project picker:** upstream built it into
  `SidebarProjectScopeMenu`, which the fork does not use, so `SidebarEnvironmentFilter` is
  rendered at the foot of `SidebarProjectScopePicker` (phone dropdown) and `ProjectPickerStage`
  (new optional `footer` prop). It shows with more than one environment or an active filter.
- **Secure pasted keys:** upstream's "Secure key" / "Secure all" button is ported into the
  fork's composer footer, desktop and touch, since sending is blocked while keys are pending.
  The fork footer otherwise stays (no upstream speech controls).
- **Keybindings:** upstream renamed the late-default fields (`match` / `add` / `replaceWith`);
  the fork's `preferred` flag and `chat.newLocal: alt+shift+n` default ride the new shape.
  Upstream's one-time move of saved Ctrl+Tab to sidebar order was taken.
- **Orchestrator:** the fork's keep-alive refusal runs before upstream's new stopped-follow-up
  logic; a stopped follow-up gets a plain `queueHeld`.
- **Imported resume:** `nativeThreadHasTurns` keeps the fork's imported-history clause ahead of
  upstream's two new clauses.
- **Right panel:** upstream's kept Office documents are taken; the fork's re-rooted explorer is
  re-applied, and `settleFileReveal` takes an optional `cwd` so it finds re-rooted tabs.
- **Tile-wall prefetch:** `EnvironmentThreads.prefetch(ref)` sits beside upstream's new
  `saveLatestPage(ref)` and reads upstream's `cache`.
- **Terminal paste:** the fork's Ctrl+V rule moved with the surface into
  `packages/terminal-ghostty`.
- **Untranslated fork copy:** nine older fork strings in the resolved files were wrapped in
  `gt` and translated.
- **Managed policy baseline:** upstream's new "covers every manageable setting" test requires
  the fork's `cacheKeepAliveByDefault`, `cacheKeepAliveMaxPings` and `newThreadProjectSlots`
  in `apps/server/src/policy/fixtures/current.json`; they were added.
- **Agent context budget:** re-measured 6972 / 8763 / 65940 (the fork's tools still add 738
  bytes).
- **Telemetry policy re-checked:** `enabledByDefault = false` and `telemetry.value === true`
  hold; upstream added no new sender.

### Known baseline failures

In addition to the 2026-12-17 list:

- **Shared, fail on pure `upstream/main` here:** `openVsxThemes` (3) and `vscodeThemeImport`
  (1), with `gt-i18n` "I18nConfig … not initialized". `mcpApp` "reads the app from both…"
  times out only under a parallel full run.
- **Typecheck:** `packages/shared/src/markdownLinks.ts:543` (`"inlineMath"` comparison) fails
  when compiled from `provider-core` / `terminal-ghostty`; the file is byte-identical to
  upstream.
- **Web:** `FilePreviewPanel.browser` "quotes a multi-line highlighted selection into the
  composer" fails only when batched with other browser files, also on the pre-merge fork.
- **Lint:** `check:changed` reports 42 `no-untranslated-copy` (and three test-style) errors in
  fork code; every flagged line is unchanged from `origin/main`.

## 2026-12-17 — True merge of upstream through `803b640bf` (2026-12-17)

3,792 upstream commits since `dc6505f09`. This was the first sync done by the `upstream-sync`
skill (`.agents/skills/upstream-sync/`), with conflicts split across four parallel subagents. It
was reviewed for web and server only; mobile and the Windows desktop app came in as-is.
Web-facing highlights:

- threads: thread groups across projects and machines (icon, color, tint, pinning), Ctrl+Tab
  between recent threads, open a thread at your last message (opt-in), and dragging a thread onto
  a project to move it;
- thread pop-outs open files, diffs and the terminal in their own window;
- Git actions hidden by default, and a push can be stopped;
- GitHub artifacts next to PR changes, approving a PR from its header, and PR stacks merged in
  one call;
- terminal find (Cmd+F), quoting selected file lines into the composer, and expanding local skills
  with a colon;
- per-account quota and reset times, and usage limits in thread details;
- question options as numbered rows, a pending approval as one card;
- zero-token gate scripts for scheduled tasks;
- Home Screen widgets made by agents;
- voice and dictation reworks;
- GPT-6.3 Astra as the Codex default.

113 files conflicted (7 modify/delete, all upstream test deletions or moves). Three mobile files
were taken from upstream.

### Migration numbering (offset +4 continues)

Upstream's 134 `RefreshLinkLabelSearchText` … 160 `ProjectSettledThreadsIndex` (27 new) run at
fork ids **138–164**; `BUILD_MIGRATION_HEAD` is 164. Upstream rebuilt `Migrations.ts`:

- Entries are now lazy `() => import(...)`.
- An up-front `checkMigrationHistory` compares the ledger with the manifest before migrating (it
  also backs the service preflight and `checkDatabaseFile`).

On the fork that check first **simulates** upstream's preview reconcile and then the fork's
name-aware reconcile (`reconciledLedgerHistory` in `reconcileMigrationLedger.ts`, whose planner
is now pure). Without that, upstream's check would refuse production's historical stock-numbered
ledger before the fork reconcile could renumber it. Upstream's slow-migration list keeps upstream
ids and is mapped to fork ids by a helper, so later syncs can take it as-is.
`scripts/build-npm-launcher.ts` reads ids with a regex that now matches the lazy entries.
Rehearsed on a copy of prod's `statev2.sqlite`: 137 → 164 in 12.5 s, and a second run did
nothing.

### Resolutions worth knowing

- **Keep-alive compaction:** upstream's new recheck drops an idle `/compact` that its own
  idle-compaction rules reject; keep-alive commands are exempt (they are validated against the
  keep-alive schedule just before).
- **Disk hold:** provided in `server.ts` instead of the shared production layer, because its
  startup disk check sleeps under the test clock and hung upstream's full-stack
  `AgentContextBudget.test.ts`. Tests built on the production layer get no hold.
- **CLI:** upstream loads CLI commands lazily; the fork's `import`, `session`, `notice`, `nudge`,
  `freeze` and `thaw` are registered the same way.
- **Server notice:** lifecycle state moved to client-runtime `environmentServers.ts`; the fork's
  `notice` rides it.
- **Tile-wall prefetch (#138):** rebuilt as `EnvironmentThreads.prefetch(ref)`. Its test moved
  into `stories/ThreadSync.story.ts`.
- **`useThreadShells` / `useThreadShellsForProjectRefs`:** the auto-merge dropped them from
  `apps/web/src/state/entities.ts`, and they were restored (the tile wall, cache-expiry banners
  and restart banner use them).
- **Project picker:** the fork's picker stays. Upstream's new virtualized
  `sidebar/SidebarProjectScopeMenu.tsx` is unused, and its "virtualizes a large projects menu"
  test in `Sidebar.browser.test.tsx` is `it.skip`ped.
- **Composer:** the footer stays the fork's; upstream's speech controls and setup dialog are left
  out, and upstream's stop shortcut is passed to the fork's buttons.
- **Right panel:** `openFile(ref, path, line?, tabMode = "kept", cwd?)` and `keepFile(ref, path,
  cwd?)`; FilePreviewPanel keeps a preview tab itself on edit.
- **Device shutdown by name:** the fork's "shut down a named device this thread never opened"
  fallback in `DeviceService.close` skips an ambiguous pool alias the thread did open (upstream's
  "unless two leases share it" rule leaves both leases).
- **Terminal paste:** plain Ctrl+V still pastes on Linux (fork); Ctrl+Alt+V goes to the program.
- **Thread menu:** upstream's shorter menu was taken; the touch-only "Open pull request" and
  "Dismiss wake" entries stay.
- **Titles:** upstream's title style rules with the fork's 40-character, word-boundary cut
  (grapheme-safe now).
- **Agent context budget:** re-measured 6495 / 8286 / 66038 (the fork's tools add 738 bytes over
  upstream's MCP list).
- **Telemetry policy re-checked:** `enabledByDefault = false` and `telemetry.value === true` hold.

### Tests dropped with upstream's deletion

`ClaudeAdapterV2.test.ts`, `ProjectSettingsUpgrade.integration`, `ProviderTurnControlService`,
`SteeringCompletion.integration`, `serverRuntimeStartup.autoPull`, and client-runtime
`threads-atoms`. The fork cases worth keeping were moved: missing-transcript resume and per-turn
cost into `ClaudeAdapter.test.ts`, the sooner-subscription delegation into
`OrchestratorMcpService.test.ts`, and the tile-wall prefetch into `ThreadSync.story.ts`. The
harness moved to `apps/server/testkit/ProviderReplayHarness.ts` and keeps the fork's
`serverSettingsLayer` option. The preview-tunnel "lapsed second factor closes it" assertion was
lost when upstream rewrote that test onto real auth; the code still passes the session.

### Known baseline failures

Each fails the same way on a pure `upstream/main` checkout on this host:

- **Node 26 APIs:** upstream pins Node 26 (`engines`), and this host runs Node 24.22. Tests that
  call `node:sqlite` `statement.stat()` fail here; they are in `ProjectionStore.test.ts`,
  including the older "reads a fixed SQL turn-item window" case.
- **Host-dependent:** `AntigravityDriver` and `AntigravityRuntimeHealth` put the host's real
  `agy` on PATH. Also `ServerBrowser` (recording stop), `ServerBrowserPage` (cursor glide),
  `GitVcsDriver` (partial clone remote) and `Orchestrator.control-reads` (delegation).
- **Shared:** `threadLinks` and `thirdPartyLicenses`.
- **Web:** `FilePreviewPanel.browser` "hands panel focus to the file's editor" is flaky (it passes
  alone).
- **Not baseline, fixed:** new upstream tests that assumed upstream behaviour now follow the fork:
  - `relayTracing.test.ts` expects telemetry to be opt-in;
  - `FeedbackReport` lists the fork's CLI commands as feedback subjects.

## 2026-12-06 — True merge of upstream through `dc6505f09` (2026-12-06)

1,028 upstream commits since `8e1ae4e45`. Reviewed for the web client only; mobile and the
Windows desktop app came in as-is and were not reviewed (per the user, 2026-12-06: only web
matters). Web-facing highlights: optional read-aloud (speech playback, providers, word timing);
storage and per-disk breakdown in thread details; installing and signing in to Claude Code, Codex
and Antigravity from the Welcome page; pinned and renamable environments; T3 Connect connects to
every machine on the account and approves headless hosts from a signed-in device; Cmd+Enter sends
and goes to the next thread, Ctrl+Enter is Send now; MCP servers managed in Settings → Tools; a
single Workflows workspace; earlier thread history prefetched on scroll; OpenRouter sign-in.
Upstream also deleted ~21k low-value tests (#49319).

98 files conflicted (14 modify/delete, all upstream test deletions; taken).

### Migration numbering (offset +4 continues)

Upstream's 126 `ScheduledTaskPendingOutcome` … 133 `StripStoredToolOutputImageBytes` (8 new) run
at fork ids **130–137**. The ledger tests (`reconcileMigrationLedger.test.ts`,
`034_035_ForkMigrationOffset.test.ts`) list through 137; upstream's new 133 test runs at fork ids.

### Resolutions worth knowing

- **Keep-alive unread rule:** upstream moved `hasUnseenCompletion` into client-runtime
  `state/threadStatus.ts`; the fork's "a keep-alive ping after a read is not unread" rule now lives
  there (`quietCacheKeepAliveRunId`).
- **Shell wire:** upstream's new shell patch schema and wire policy must list every shell field; the
  fork's `idleContextTokens`, `restartRequest`, `cacheKeepAlive`, `cacheKeepAliveContext` are in both
  as `"keep"` (they are optional, so `"null"` breaks the round-trip tests).
- **Lifecycle notice:** upstream reads all lifecycle events through one shared subscription in
  client-runtime `state/server.ts`; the fork's `notice` atom rides it (`case "notice"`).
- **Keybindings:** fork two-key chords sit on upstream's per-key shortcut lookup (an armed chord
  checks only chord bindings; otherwise chord bindings are skipped).
- **Token usage:** upstream's `formatContextWindowTokens(value, locale)`; fork readouts (tile wall,
  usage badge/details, header usage stats) pass the app's formatting locale.
- **Sidebar filtering:** upstream removed `filterSidebarV2VisibleThreads`; the fork's project picker
  and tile wall use client-runtime's `filterVisibleThreadListThreads`.
- **Composer:** fork idle-built editor and keyboard-on-demand kept with upstream's
  `literalText` / `echoedSelection` / `workspaceUnavailable`; the composer footer stays the fork's
  (touch footer, voice input, keep-alive toggle) without upstream's speech button.
- **Agent context budget:** measured 6348 / 7936 / 63888; the MCP tool list stays above upstream's
  63244 because of the fork's tools.
- **Translations:** catalogs merged key-by-key (upstream keys plus the fork's); `i18n:generate`
  reports them current.
- **Telemetry policy re-checked:** `enabledByDefault = false` and `telemetry.value === true` hold;
  upstream's only nearby change stops sending `T3CODE_OTLP_HEADERS` to a settings-saved endpoint.

### Tests dropped with upstream's deletion

The fork-adapted `binCli.test.ts` and 14 migration tests; `serverRuntimeStartup`'s "starts without
scanning or rebuilding projection history"; fork-adapted upstream cases in
`FileBrowserPanel.browser`, `ThreadDetailsPanel.browser` and `KeybindingsSettings.logic`. Every
test of a fork-only feature was kept.

### Known baseline failures (unchanged)

`ProjectionStore.test.ts` "reads a fixed SQL turn-item window" and `FilePreviewPanel.browser.test.tsx`
"hands panel focus to the file's editor".

## 2026-12-02 — True merge of upstream through `8e1ae4e45` (2026-12-02)

5,075 upstream commits since `43ce39595`. Web-facing highlights: durable **workflows** (runs,
questions, pools, tags, a web page for them); an **Issues** page with GitHub, GitLab, Linear, Jira,
Azure DevOps, Forgejo and GitCafe trackers and issue links beside thread PRs; projects that cover
**several repositories**; moving threads between projects and recovering missing workspace folders;
per-thread MCP servers and skills; the environments page as a map of linked machines (with link
renewal and reading a linked environment's threads); image annotation before sending; multi-select
side-panel tabs; downloading files from the Files panel; indefinite snooze and thread actions from
cmd+k; a Polish translation. Upstream also replaced the Grok ACP adapter with a Grok SDK
integration (the `provider-grok` package is gone), rewrote chat Markdown rendering without remark
(#27866), removed the changed-files card under assistant turns, and pruned most of
`docs/internals` and `docs/operations` (the survivors are numbered, e.g.
`docs/internals/04_environment-auth.md`).

140 files conflicted (2 modify/delete). Nothing in `apps/mobile` conflicted; mobile and the Windows
desktop app came in as-is and were not reviewed. The fork's mobile "Attach Latest Photo" shortcut
(`d5470b74f`, `expo-media-library`) did not survive the merge (upstream's versions of its files
won); per the mobile policy it was not restored.

### Migration numbering (offset +4 continues)

Upstream's 089 `ShellThreadReadIndexes` … 125 `WorkflowRunReferenceLookup` (37 new) run at fork ids
**93–129**. The ledger tests (`reconcileMigrationLedger.test.ts`) list through 129. Upstream's new
migration tests (094, 095, 096, 100, 102, 103, 116, 120) run at fork ids.

### Resolutions worth knowing

- **Fork changes that the resolution dropped and this merge restored:** the sooner-resetting Claude
  subscription pick for a draft that changes project (PR #152) moved from `DraftHeroHeadline` into
  upstream's new `lib/seedDraftModelSelection.ts`; archived projects in the "New thread in…" and draft
  project pickers needed `buildSidebarProjectPickerEntries({ includeArchivedMembers: true })`, since
  upstream now drops archived members from picker entries.
- **Symlinks out of the workspace:** upstream now lists and reads links that leave the root (files and
  folders, except network shares and `.git`), which covers the fork's linked-`.env` change. The fork's
  `WorkspaceEntries.ts` patch is gone and its test only checks the file case.
- **Auth:** the fork's 2FA gate, CLI-session exemption, client-IP alerts and stream closing on a
  lapsed second factor sit on upstream's DPoP-renewed pairing sessions. `SessionStore.awaitInvalidation`
  takes either a bare id (upstream callers, revocation only) or the verified session (fork, also ends
  on a lapsed factor); the preview stream, device hub and upstream's new preview tunnel pass the
  session.
- **Orchestrator / projection store:** keep-alive, restart-request and imported-history rules kept on
  top of upstream's changes; `ProjectionStore` now needs a `Digest` service, so the fork's test layers
  provide `NodeCrypto.layerDigest`.
- **CLI:** `t3 project add` goes through upstream's running-server client, so a hung server is
  refused with `RunningServerNoReplyError`; `t3 import` / `t3 session` keep the fork's
  `ProjectLiveServerUnresponsiveError`. Neither writes offline.
- **Migrations:** upstream's new `binCli.test.ts` records an unknown future migration and expects the
  CLI to warn and carry on. The fork's name-aware ledger reconcile refuses an unknown id above the
  build's last one (deliberate), so that test now exercises the reconcile's renumbering warning.
- **Web:** `SideChatParentPanel` needs `hostRef` (the tile wall passes its own thread);
  `SettingResetButton` takes `ariaLabel`; `historyMetaFromCachedSnapshot` became upstream's
  `historyMetaFromSnapshot` in the fork's thread prefetch. Title prompts keep the fork's 2-6 word /
  36-character rule.
- **Telemetry policy re-checked:** `AnalyticsService.ts` keeps `enabledByDefault = false` and
  `isRelayTracingEnabled` keeps `telemetry.value === true`; upstream's diff adds DO_NOT_TRACK and CI
  opt-outs but no new default-on sender.

### Known baseline failures (not caused by this merge)

`ProjectionStore.test.ts` "reads a fixed SQL turn-item window" (host `node:sqlite` has no
`StatementSync.stat`) and `FilePreviewPanel.browser.test.tsx` "hands panel focus to the file's
editor" (also fails on `origin/main`).

### Tests adapted to the fork

- Two `ThreadDetailsPanel.browser.test.tsx` cases (one pre-existing failure on `origin/main`) render
  at 1280×800: the fork's "auto" header-control visibility hides git actions and project scripts
  at the test browser's phone-width default.
- `threads-atoms.test.ts` (fork prefetch) expects "synchronizing" on mount, since upstream marks a
  resuming subscription so at once; `rightPanelStore.test.ts` accepts upstream's global reveal counter.
- Upstream tests given the fork's extra service members: `twoFactor` / `recordClientConnection` in
  `SessionStore` mocks, `awaitReady` in a lifecycle mock, `openKeyboard` / `closeKeyboard` in a composer
  handle, `reRooted` / `onRootChange` / `onRootReset` on `FileBrowserPanel`.

## 2026-11-13 — True merge of upstream through `43ce39595` (2026-11-12)

964 upstream commits since `08af12da4` (UI language switching with 8 translations, computer-awake
while agents work, watched-PR check-suite reactions, drop folders to add projects, assistant-reply
quoting, antigravity/codex managed updates, per-migration transactions, many fixes). 42 files
conflicted; nothing in `apps/mobile` or `apps/desktop` conflicted. Android and the Windows desktop
app were not reviewed.

### Migration numbering (offset +4 continues)

Upstream's 081 `ProjectionMessageSearchText` … 088 `TurnItemTypeStatusIndex` run at fork ids
**85–92**. Ledger tests list through 92; the upstream-numbered migration tests (081, 085, 087,
`064_CanonicalizeThreadPullRequestLinks`, and the two new `Migrations.test.ts` cases) use fork ids.
`runMigrations` now runs one transaction per migration (upstream) after the fork's preview and
name-aware ledger reconciles, so the fork's `ledgerGapMigrations` stay in the executed list.

### Resolutions worth knowing

- **Orchestrator:** `shouldPrepareLegacyImportHandoff` takes both upstream's `hasNativeHistory` and
  the fork's imported-native-history flag. Dispatch reads a compacted projection (upstream) and the
  fork's cache-keep-alive checks run on it, with `cacheKeepAliveOfRunId` added to the kept runs so the
  keep-alive run's user message stays loaded.
- **Title regeneration:** upstream's `renamed` / `unchanged` / `failed` outcomes with the fork's
  unusable-title rejection and trimmed title. A regeneration retries only a rejected title (upstream
  reports a failing provider at once and its test asserts one call); an initial title still retries
  twice.
- **Usage rates:** upstream's `loadSavedRates` (saved snapshot read outside the rates lock) replaces
  the fork's `loadRatesFromDisk`; `pricingTables` still reads it first and refreshes in the background.
- **Claude adapter:** the fork's per-turn spend attribution sits beside upstream's assistant text
  coalescer; the missing-transcript explanation wraps upstream's `claudeProcessExitFailure`.
- **Project CLI:** upstream's `readLiveServerRuntimeState` (dead pids filtered) with the fork's
  live-but-unresponsive error kept.
- **Workspace paths:** upstream stops trimming the relative path (file names with spaces); the fork's
  `~` expansion of the workspace root stays.
- **Project delete:** upstream's newest-first thread order; the fork's rule that only live threads
  require `force` stays.
- **Web:** upstream dropped `MorphIcon` for plain lucide icons, so the fork's `touch:` classes sit on
  those. The composer keeps the fork's server voice button as the only mic (upstream's speech pill and
  `VoiceInputSetup` stay unrendered); `ComposerPrimaryActions` takes upstream's stop button and
  `useStopPhase`. `ui/sidebar.tsx` takes upstream's animated mobile sheet with the fork's full-screen
  toggle on top. `FilePreviewPanel` keeps the fork's worker pool, invert-theme toggle and re-rooted
  explorer with upstream's editor-change and focus hand-off. Fork-only settings labels are plain
  strings next to upstream's `msg()` labels.
- **README / voice docs:** upstream's README with the fork section re-inserted; the fork's quick voice
  button sections appended to upstream's dictation doc.

### Known baseline failures (not caused by this merge)

`RepositoryIdentityResolver.test.ts` (two cases) fails where the host's global git config rewrites
GitHub URLs (`url.https://github.com/.insteadOf`); it asserts the unrewritten remote.
`ProjectionStore.test.ts` "reads a fixed SQL turn-item window" fails on upstream too, where the host
Node's `node:sqlite` has no `StatementSync.stat`.

### Tests adapted to the fork after the full server run

- Upstream's declined-steer (`SteeringCompletion.integration.test.ts`) and recovered-question
  (`runtimeLayer.test.ts`) tests list a command's outbox effects. The fork re-titles a thread on its
  second user message, so both now ignore `thread-title.generate`.
- `migrate-dev-db.test.ts` and `servicePreflight.test.ts` use the fork's migration ids (55/56/61,
  71–74). The preflight test drops upstream's V2-preview ledger case: the fork never recorded one,
  its V2 migration is already id 56.
- `McpHttpServer.test.ts` mocks `stoppedSessionsForThread`, which the fork's `device_screenshot` calls.
- `agentContextBudget.json` `mcpToolListJsonBytes` is 48649: the fork's keep-alive `t3_thread_organize`
  actions and `device_close` text add 550 bytes over upstream's budget.
- Fix: `defaultModelSelection` joins `ATOMIC_SETTINGS_KEYS` in `serverSettings.ts`. The fork's non-null
  default made it strip field by field, so saving a model on the default provider failed to encode.

---

## 2026-11-10 — True merge of upstream through `08af12da4` (2026-11-10)

939 upstream commits since `4a5251b1c` (Effect 4.1.2 / `@effect/tsgo` toolchain, plan mode removed
from the composer (#33131), upstream dictation mic + speech setup, `/welcome` host restructure,
generic event-store prune, scheduled-task thread mode, many fixes). 43 files conflicted; nothing
in `apps/mobile` conflicted.

### Migration numbering (offset +4 continues)

Upstream's 077 `RepairBooleanSettledOverride` … 080 `ScheduledTaskThreadMode` run at fork ids
**81–84**. Ledger tests list through 84; `077_RepairBooleanSettledOverride.test.ts` uses fork ids.
`scripts/build-npm-launcher.ts` now reads the head from `migrationEntries` (84), not from file names (80).

### Resolutions worth knowing

- **Effect 4.1.2:** `effect/Crypto` is gone. Fork code uses `effect/crypto/SecureRandom`; fork tests
  that touch it provide `NodeCrypto.layer`. The language service now reports as errors, so fork
  code was moved to `Effect.fn`, `catchCauseIf`, and `Schema.TaggedError` for voice errors;
  plain-Node fork scripts carry a per-file `// @effect-diagnostics … :off` header (upstream's pattern).
  `DeviceStoppedError.name` is suppressed for now; renaming it to `deviceName` is a follow-up.
- **Auth:** `authenticateBrowserSession` retired. MCP approval goes through `authenticateHttpRequest`,
  which keeps the fork's 48 h two-factor gate. `SessionStore` signs with upstream's `PayloadSigner`.
  Security-alert device separator is now `": "` (em-dash lint rule).
- **CLI:** `layerProjectCliRuntime` and `forkLive` load their runtime layer lazily so upstream's
  deferred CLI imports keep working.
- **Event store:** upstream's generic prune replaces the fork's two compaction-list entries
  (`thread.restart-request-updated`, `thread.cache-keep-alive-updated`). The Claude import tombstone
  survives because `thread.created` is never pruned.
- **V2 seed:** upstream's `V2DatabaseImportError` pass-through combined with the fork's
  `V2DatabaseNotInitializedError`.
- **Defaults:** `sidebarAutoSettleAfterDays` is now upstream's 7 (was 3; the fork never set it).
- **Plan mode retired** from the touch controls menu and primary actions, following upstream.
- **Composer:** `lib/contextWindow.ts` layers the fork's spend/total-token fields on upstream's
  client-runtime snapshot. The footer context meter went with upstream's deletion (header usage
  stats remain). The fork's "Auto hidden unless enabled" filter is one helper,
  `filterAutoRuntimeModeOption`, used by the composer and the context-strip menu.
- **Voice route:** the fork's `POST /api/voice/transcribe` (compressed audio) moved to `/api/fork/voice/transcribe`; upstream's dictation owns the old path (raw PCM). The duplicate registration crashed the server on boot.
- **One mic:** upstream's dictation mic (`ComposerSpeechButton`, recording pill, `VoiceInputSetup`) is no
  longer rendered in the composer and its shortcut is disabled; the fork's server voice button
  (`composerVoiceInput`, via the Parakeet gateway) is the only composer mic. Upstream's speech hooks and
  Settings → Voice remain in the tree so later syncs stay clean.
- **Shell:** the fork's notification hosts moved into upstream's `appHosts`, so they also mount on
  `/welcome`. Sidebar open state uses upstream's localStorage key; the car full-screen sheet sits on
  top. The project-filter settings gear is `touch:visible` (the car reports `pointer: fine`).
- **Styles:** the fork's Solarized scrollbar overrides use upstream's `:where(:not(iframe))` guard.
- **Voice docs:** upstream's dictation doc and the fork's server voice button documented side by side.

### Known baseline failures (not caused by this merge)

`runtimeLayer.test.ts` "recovers only reconstructable user questions…", `GuestPage.browser.test.tsx`
(`.messages-timeline-scroll`), sleep/polling lint in `RestartRequestReactor.test.ts` and
`CacheKeepAliveWorker.test.ts`, and `ProjectionStore.test.ts` "fixed SQL turn-item window" (host
Node 24.22.1 lacks `statement.stat`).

---

## 2026-11-02 — True merge of upstream through `4a5251b1c` (2026-11-01)

911 upstream commits since `5211acfe9` (managed policy, side chats, combined model+effort picker,
project pin/archive, turn a No-project thread into a project, Usage filters, scheduled one-off
runs, message media shapes, Diff pane local commits, many server/web fixes). 61 files conflicted
(90 hunks); nothing in `apps/mobile` or `apps/desktop` conflicted.

### Migration numbering (offset +4 continues)

Upstream's 073 `ActiveTurnItemIndexes` … 076 `ProjectionProjectsPinArchive` run at fork ids
**77–80**. Ledger tests list through 80; `069_ThreadMessageSearch.test.ts` uses fork ids (+4);
upstream's new "registers every migration file" test in `Migrations.test.ts` is quarantined (#61)
because it compares file-name ids against the offset list.

### Resolutions worth knowing

- **Auth:** upstream's DPoP session renewal (keeps Connect sockets alive) and the fork's 2FA lapse
  check share `SessionStore.awaitInvalidation(session, proofKeyThumbprint?)`. WebSocket tickets
  are now `Redacted` upstream.
- **V2 seed:** upstream's abandoned-copy cleanup runs before the fork's seed-policy guard; the
  guard (`allowLegacySeed`) is unchanged.
- **Composer:** upstream folded effort into the model picker. The touch pill keeps its layout; in
  the folded touch menu the model row is now "Model & effort" (effort is one tap deeper than
  before). Fork `FastBolt` / `resolveTraitsTriggerDisplay` / `resolveProviderTraitsLabel` were
  dropped in favour of upstream's `EffortGlyph` / `describeComposerEffort`.
- **Thread details:** upstream's "choose what to show" card is combined with the fork's
  Features-panel auto-hiding in touch chrome.
- **Workspace:** upstream's batched symlink handling, plus the fork's rule that a symlink to a file
  outside the root (a worktree `.env`) is still listed.
- **Devices:** upstream's `DeviceService` rewrite, with the fork's stopped-device tracking on top.
- **Retired #115:** the fork's client-side "Hide from project list" was removed in favour of
  upstream's server-side project Archive. Saved `sidebarHiddenProjectKeys` values are ignored.
- **Title generation:** fork's 40-character word-boundary cut kept; upstream's surrogate-pair guard
  moved into its fallback cut.

### Known leftovers

- Upstream's `ProjectPinButton` shows an unpinned project's pin only on hover or `pointer-coarse`,
  so it is hidden in the car (`pointer: fine`) and has no `touch:` sizing.
- `scripts/build-npm-launcher.ts` reads the max migration id from file names (76), not the fork's
  ledger (80); only matters if the fork publishes the npm launcher.
- `runtimeLayer.test.ts` "recovers only reconstructable user questions … on startup" fails on fork
  `main` too (the fork's title refinement queues an extra `thread-title.generate`).
- The `TS377xxx` Effect language-service diagnostics on fork-only server files remain (25 now).

---

## 2026-10-28 — True merge of upstream through `5211acfe9` (2026-10-28)

1517 upstream commits since `f0fb0e852` (React Compiler/lint-rule sweep, test pruning #22557, peer
links and guest sharing, thread message search, timeline-row approvals, configurable snooze presets,
idle compaction). 122 files conflicted (about 300 hunks); `apps/mobile` taken as upstream's.

### Migration numbering (offset +4 continues)

Upstream's 065 `CodexUsageNativeTurnIndex` … 072 `WaitingLinkRequestIndex` run at fork ids
**69–76**. `migrationEntries` stays exported (the fork-id ledger tests import it).
`reconcileMigrationLedger.test.ts` and `034_035_ForkMigrationOffset.test.ts` list through 76.

### Resolutions worth knowing

- **Pruned tests:** upstream deleted 11k low-signal tests; conflicting fork tests were dropped when
  the whole upstream test went, and only fork-specific cases were kept.
- **Approvals:** `ComposerPendingApprovalPanel` is gone upstream; the touch approve/decline layout
  now lives on the timeline row (`TimelinePendingApprovalRow.tsx`).
- **Composer:** the access-mode select no longer exists upstream (permissions are in the effort menu).
  The keep-cache-warm toggle moved to the footer's left cluster; "hide access mode" now hides the
  permissions chip.
- **Snooze:** upstream's configurable presets win. The fork's 55-minute wake for the "after 60
  minutes" preset is kept (`HOUR_PRESET_WAKE_MINUTES`); the touch picker still offers fixed times.
  Upstream also stopped treating a completed run as ending a snooze.
- **Sessions:** upstream deleted `recordClientConnection`; the fork's new-IP alert still calls it
  (`ws.ts`, `SessionStore.ts`). The 2FA gate also runs on upstream's new WebSocket-ticket upgrade.
- **Settings/routes:** Features moved to `routes/_chat.settings.features.tsx`; two-factor settings
  live on Sharing & access; cache-expiry banner settings are under General → Notifications.
- **Dropped:** `ProjectionStore.layerMemory` (upstream removed it), the fork's `ScrollToEndButton`
  (upstream's overlay carries the touch size), the terminal Ctrl+V paste test (helper went private).

### Known leftovers

- Upstream's new Effect language-service rules and `t3code/*` lint rules flag untouched fork files
  (about 30 `TS377xxx` diagnostics under `tsc` in `apps/server`, plus `no-unreasoned-state-sync` in
  `TwoFactor.tsx`). Plain type errors are fixed; the style diagnostics are not.
- Upstream's "compact before the cache expires" may overlap the fork's keep-cache-warm pings.
- The touch approval row and touch composer footer were only linted/typechecked; they need a pass at
  the Tesla preset (773×601).

---

## 2026-10-19 — True merge of upstream through `f0fb0e852` (2026-10-19)

1149 upstream commits since `98a6246d0` (mostly React Compiler perf work, server/web fixes,
`t3 doctor` storage reclaim, delegated tasks in separate worktrees, PR link canonicalization,
telemetry via `ingest.t3.codes`). 60 files conflicted (26 server, 28 web, 6 packages).

### Migration numbering (offset +4)

Upstream's 062 `ThreadFailureLookupIndex`, 063 `DropUnusedV1Projections` and 064
`CanonicalizeThreadPullRequestLinks` run at fork ids **66, 67, 68** (fork owns 63–65). A forward
run on a snapshot of the prod ledger (fork-numbered through 64) ran exactly 65–68; a second run
was a no-op. 063 drops the dead V1 projections (`projection_thread_activities`, `projection_turns`,
`projection_thread_proposed_plans`, `projection_pending_approvals`, `projection_state`,
`checkpoint_diff_blobs`); no fork server code reads them. 062 is an unguarded `CREATE INDEX`, so
it fails loudly if `reconcileMigrationLedger` ever has to run it as a gap with the index present.

### Resolutions worth knowing

- **Auth:** upstream folded `AuthAdministrativeScopes` into `AuthStandardClientScopes`, so every
  paired device (and the `t3` CLI / dev token) now gets `access:write` and `relay:write`. Taken
  as-is; the fork's 2FA gate (`requireVerified`) runs before every authorized RPC via a new
  `verifySession` argument to `RpcAuthorization.layer`, ahead of upstream's `onAuthorized`
  analytics hook. Narrowing `/token` scopes is an open decision.
- **Workspace writes:** upstream's write hardening (`resolveWriteTarget`, `O_NOFOLLOW`, known-
  workspace containment) is taken. Saving through a symlink that escapes the workspace, or into an
  explorer root that is not a registered project/worktree, is now refused. Fork reads (symlinked
  files, re-rooted explorer) are unchanged.
- **Antigravity usage:** upstream's both-endpoints merge replaces fork `71ba6c152c`.
- **Web:** fork touch features (swipe, long-press, touch pills, keyboard-on-demand, voice input,
  restart request, header usage stats, re-rooted explorer, Solarized) ported onto upstream's
  compiler-friendly components (no manual memo, `useStableCallback`). `FilePreviewPanel` now
  passes `cwd` only when it differs from the project root, so a file opened from the explorer and
  from chat share one tab. `ComposerPendingApprovalActions.test.tsx` was replaced upstream by a
  browser test; the fork's touch case moved there. Fork files were reworked to pass upstream's new
  `no-manual-memo` / React Compiler lint rules.

### Upstream behaviour on this host (audited, no fork change)

- **Event-store compaction** now runs 1 min after start and every 6 h, deleting superseded
  events. The Claude import's "stream ever existed" tombstone survives it: compaction keeps the
  newest whole-thread event per stream, and every `claude-import-*` stream on prod has V2 events.
- Settled-worktree cleanup (`storageCleanup`) is off by default; leave it off on this host (it
  can't see test-deploy slots or external agents). Branch deletion after merge is a manual button.
- Telemetry was already on by default; only the endpoint moved to `ingest.t3.codes`. Set
  `T3CODE_TELEMETRY_ENABLED=false` in the unit to opt out.
- SQLite now runs `synchronous = NORMAL`: a host crash can lose the last commits, not corrupt.
- `t3 doctor` can delete `state.sqlite` (the pre-v2 rollback copy) only when explicitly chosen.

## 2026-10-19 — Fork migrations 64 and 65 (no upstream sync)

The fork now owns **64 `TwoFactor`** (session two-factor verification, added without an entry
here) and **65 `Notifications`** (external notifications, `CREATE TABLE IF NOT EXISTS`, so
`reconcileMigrationLedger` can run it as a gap). Fork-only ids are now 33 and 63–65. At the next
sync, upstream's **062 and later run at +4** (upstream `062_ThreadFailureLookupIndex` → 66).
Never renumber 63–65 upward once prod has recorded them. The fork-id ledger tests
(`reconcileMigrationLedger.test.ts`, `034_035_ForkMigrationOffset.test.ts`) list them.

## 2026-10-15 — Fork migration 63 (no upstream sync)

The fork adds its second own migration, **63 `AuthSessionClientIps`** (security session
alerts). Upstream has no 062 yet; at the next sync, upstream's **062 and later run at +2**
(062 → 64). Never renumber 63 upward once prod has recorded it. It is
`CREATE TABLE IF NOT EXISTS`, so `reconcileMigrationLedger` can run it as a gap safely.

## 2026-10-13 — True merge of upstream through `98a6246d0` (2026-10-13)

589 upstream commits since `ac8e9453c` (139 fork-only commits). 37 files conflicted (15
server, 1 contracts, 21 web).

### Migration numbering (offset extended)

Upstream's new 059 `McpAppModelContext`, 060 `ThreadSnapshotWindowIndexes` and 061
`PullRequestReviewGuides` run at fork ids **60, 61, 62** (file names keep upstream's numbers).
`reconcileMigrationLedger` stays, with the full migration list as canonical. Upstream's
`assertV2MigrationsCanRun` is adopted with `FIRST_V2_MIGRATION_ID = 56`. It runs after the
reconcile. A forward run on a snapshot of the prod ledger (fork-numbered 1–59) ran exactly
60–62; a second run was a no-op.

`Migrations.test.ts` differs from upstream: it uses fork ids, and where upstream lets
a database with a V2 id above the build's last id start, the fork test expects a refusal (see
below).

**Rollback caveat (first sync since the reconcile that adds migrations).** The reconcile
refuses to start on any ledger row with an unknown name above the build's last id, because it
can't tell a newer fork build from a foreign-numbered one. Upstream (`e24ea1d28`) lets such
databases start, but the fork doesn't. So once this build has migrated prod to 60–62, the
**previous prod build will refuse to start** ("migrated by a newer or foreign T3 Code build").
To roll back: snapshot `statev2.sqlite` before the deploy and restore it, or (with the server
stopped) delete ledger rows 60–62 from `effect_sql_migrations` before starting the older
build. Those migrations only add columns, tables and indexes, so the older build ignores
what they leave behind. Relaxing the reconcile to allow this is still an open decision.

### Auth

The fork's WebSocket-only same-origin check for cookie sessions (#65) is replaced by
upstream's `isBrowserOriginAllowed` (`auth/EnvironmentAuth.ts`). That check also covers HTTP
requests and compares the `Origin` host with `Host` / `X-Forwarded-Host` (or
`Sec-Fetch-Site: same-origin`). The fork's `isSecureRequest` Secure-cookie helper
(`auth/browserOrigin.ts`) is kept. The stock-quote RPC stays at `orchestration:read`, while
its neighbours moved to upstream's new `diagnostics:read` scope.

### Other resolutions

- Usage: upstream deleted `usageTranscripts.ts`, so the fork's `codexSpeed` moved into
  `codexUsage.ts`. The fork's pricing tables and rate refresh are kept.
- Web: the `DraftHeroHeadline` project picker is now upstream's `Combobox`, with the fork's
  touch pill applied on top. Upstream's operate-permission gating also covers the fork's touch
  approval buttons and restart-request controls. `TouchCollapsibleBlock` became a thread-find
  fold, so find can open it. Fork touch components were adjusted to pass upstream's new
  `no-outset-state-indicators` lint rule (`ring-inset`). The fork's row-frame padding
  replaces upstream's `messages-timeline-scroll` class.

---

## 2026-10-06 — True merge of upstream through `ac8e9453c` (2026-10-05): orchestrator v2

The big one: upstream's **new orchestrator** (`de3439142`, #2829 — "orchestration v2") plus
everything since our last sync — **2737 upstream commits** since `f4c394323`. v2 deleted the
old engine wholesale (`apps/server/src/orchestration/**`, `decider.ts`, `ProviderService`,
`ClaudeAdapter`/`CodexAdapter`, `ProviderSessionReaper`, the v1 projection repositories,
`packages/contracts/src/orchestration.ts`); threads/sessions now live in the
`orchestration_v2_*` event log + JSON-payload projections, and Claude resume comes from the
v2 provider thread's `nativeThreadRef`, **not** `provider_session_runtime.resume_cursor_json`.
88 files conflicted (53 content, 34 modify/delete, 1 rename-location). Composer moved from
Lexical to Tiptap; Sidebar v2 was promoted to `Sidebar.tsx` (old v1 → `LegacySidebar.tsx`);
typecheck moved to TS7 `tsc` (`tsgo` is gone).

### Migration numbering (offset re-applied)

Fork keeps id 033. Every upstream migration from 33 on now runs **+1**: upstream 033/034 →
034/035 (as before), and upstream **035…058 → 036…059** (`OrchestrationV2` lands at 056).
File names keep upstream's numbers. The v2-preview reconcile gate moved from `>=55` to
`>=56`. `034_035_ForkMigrationOffset.test.ts` now also covers a prod-state ledger at 35
applying 36…59 exactly. Three `reconcileV2PreviewMigration` scenarios that seed upstream's
preview ledger numbering are skipped (that ledger can't exist on a fork DB); a test asserts
the reconciler is a no-op on fork ledgers.

**Prod ledger finding (2026-10-06).** Production's `effect_sql_migrations` was _not_ at the
fork's 35: ids 1–35 are fork numbering, but 36–54 were recorded under **upstream** numbering
(36 `ProjectionThreadsPinned` … 54 `ProjectionThreadsAutoSettleDisabledAt`) by an
unidentified stock-numbered process, in two batches on 2026-09-10 and 2026-10-06 02:44 UTC.
Upstream's 035 `ProjectionThreadTitleRegeneration` was therefore skipped by id and its
columns (`title_regeneration_request_id` / `_started_at`) are missing on prod. Booted as-is,
this build would see max=54 and skip its own 36 (TitleRegeneration) forever.

**Fix: name-aware ledger reconcile** (`persistence/reconcileMigrationLedger.ts`, called from
`runMigrations` after `reconcileV2PreviewMigration` and before the Migrator, every startup).
Read-only no-op when every recorded (id, name) is canonical and nothing at or below the max
is missing. Otherwise, in one `BEGIN IMMEDIATE` transaction: renumber each recorded name to
this build's id (two-phase via negative ids; `created_at` kept), then run every canonical
migration absent from the ledger at or below its max ("gaps") in id order and record it;
logs `Migration ledger reconciled by name` with `renumbered` / `gapMigrationsRun`. Unknown
names are never guessed: above this build's last id, or in a ledger that needs renumbering,
startup fails (`MigrationError` BadState, "newer or foreign build") with no writes; otherwise
they stay upstream's tolerated site-local rows (id consumed, divergence warning — what
`LegacyV1Cutover.integration.test.ts` pins). No upstream migration rename exists in history.
On prod this renumbers 36–54 → 37–55 and runs 36 TitleRegeneration as a gap; a stock-created
DB gets the fork's 033 as a gap — **the 2026-07-27 "known hole" is closed.** Gap safety: every
plausible gap (fork 033, upstream 033–058 = ours 034–059) is column-/table-/index-guarded or
an idempotent data repair (044 ClearAutomaticProjectModelDefaults, 046
RepairAutomaticSettlementTimestamps, 050 PR backfill via `INSERT OR IGNORE`), except
unguarded 052 TitleState, 055 OrchestrationV2 and 057 ScheduledTaskWebhooks, which fail loudly
and roll the whole reconcile back if their schema already exists (and 055/057 cannot be gaps
anyway: 056+ cannot have run without them). Tests: `reconcileMigrationLedger.test.ts` (exact
prod ledger, stock DB, no-op, unknown-name refusals, rollback); the preview-over-fork-ledger
scenario in `reconcileV2PreviewMigration.test.ts` is un-skipped.

### Fork features ported onto v2

- **Claude transcript import / `t3 import sync`** — rewritten to write v2 events
  (`import/ClaudeTranscriptSync.ts`), same `claude-import-<sessionId>` ids and all guards
  (tombstones, skipped-owned/worktree/copy/forked, plus new skipped-pending-migration and
  skipped-missing-cwd). The sync now runs **inside the server** via an operate-scoped
  `POST /api/fork/import/claude-sync` (`fork/http.ts`); the CLI (`cli/forkLive.ts`) only runs
  in-process when no server answers. This removes the cross-process zombie-thread problem,
  so the 2026-07-27 read-model-refresh fix (`ca2eff7ae`) is dropped. Mirroring stops once T3
  has run a turn in the thread (v2 resumes in place; no fork-on-continue). `t3 import retitle`
  dropped.
- **Native resume for imported threads** — fixed an upstream bug (also hits upstream's
  `AgentSessionImporter`): a provider thread with a known Claude session id and no T3 turns
  opened with `sessionId:` instead of `resume:`. Fix + tests in `ProviderTurnStartService.ts`.
  The legacy-summary handoff is skipped for such threads.
  Imported provider threads carry an explicit `nativeMetadata.importedNativeHistory: true`
  marker (a rollback-to-thread-start mints the same shape otherwise); upstream's
  `project/AgentSessionImporter.ts` sets it too — a small divergence in an upstream file.
- **v1 → v2 resume restore** — new startup phase
  `orchestration-v2.legacy-v1.restore-claude-resume` binds migrated v1 Claude threads
  (incl. `claude-import-*`) to their native session so they resume instead of continuing
  from a summary. Idempotent; binds even when the transcript is missing so audit flags it.
- **`t3 session audit|reset`** + the "No conversation found" explanation
  (`resume_transcript_missing`) — ported to v2 bindings (`import/ClaudeResumeBindings.ts`).
  Reset detaches the provider thread; the next send gets a full-history handoff.
- **Thread spend** — per-turn `costUsd`/`costUsdIncomplete` on `TurnTokenUsage`: Claude from
  the SDK's cumulative `total_cost_usd` (per-process baseline), Codex/others priced via
  upstream's LiteLLM rate table (`usage/TurnCostEstimator.ts`). Fork `codexPricing.ts` deleted
  (no gpt-6 prices). Web sums `providerTurns[].turnTokenUsage.costUsd`.
- **Restart-request flag** — v2 command `thread.restart-request.set` / event
  `thread.restart-request-updated`, `RestartRequestReactor` (finished run messages only).
- **Archived threads don't block project deletion** — moved into v2 `ProjectService`;
  upstream's `cli/project.test.ts` cases asserting the opposite were rewritten.
- **Stock ticker, voice transcription** — kept; ported to the new Effect APIs.
- **Claude aliases** — `opus`/`sonnet` → the 5.5 models, now in `provider/model-manifest.json`.
- **Web**: header usage stats/badges, spend, stock ticker, Features toggles (now applied in
  upstream's `ThreadDetailsPanel`), host-stats sidebar readout (Segments), Slack-thread mark,
  color schemes + Solarized, file-viewer invert toggle, explorer re-rooting + dotfiles toggle,
  symlinked-file opening, voice input, keyboard-on-demand (re-implemented on Tiptap), left-edge
  message selection. Fork components reworked to pass upstream's new design-system lint
  (Tooltips instead of `title`, tokens instead of raw colors, `outline-destructive` Toggle).

### Taken from upstream, replacing fork implementations

- Built-in models Opus 5 / Fable 5.1 / Opus 5.5 / Sonnet 5.5 → upstream `model-manifest.json`.
- Codex usage meter, Claude plan usage → provider snapshot `usageLimits`
  (`codexUsageLimits`/`claudeUsageLimits`); thread token usage → `TurnTokenUsage`.
- Server CPU/memory stats → upstream `hostResources` (fork `HostStats` RPC deleted; the
  fork's sidebar readout UI is kept on top of it).
- Project skills in the slash menu → upstream provider skill discovery (`listSkills` RPC gone).
- Deferred model/effort recycles, reaper-busy fix, reaper env knobs → v2 session manager.
- Shell list stale-cache fix (#40), explorer dotfile listing/cap fix (#38), explorer
  collapse-by-default, editor focus/undo fix, explorer theme match, image attach button,
  compact reconnect banner, project favicon → upstream equivalents.

### Dropped

- Undeclared-silent Claude SDK message sets (#53) — v2 has no error row for unknown messages.
- Solarized code-block theme in `ChatMarkdown` (needs work in upstream's highlighter).
- Fork `ProviderSessionReaper` docs (file deleted upstream; docs moved to `docs/internals/`).

### Known upstream defects left as-is

- `apps/server/src/process/externalLauncher.test.ts` (`testLayer` undefined) and
  `apps/desktop/src/preview/Manager.ts` (`crypto.randomUUIDv4`) fail typecheck —
  byte-identical to upstream.
- Upstream's `AgentSessionImporter` (UI import) doesn't skip sessions already mirrored as
  `claude-import-*` threads, so a UI import could duplicate them.

---

## 2026-07-12 — Review of upstream through `c1ec1915f`

**Upstream review point:** `c1ec1915f` (2026-07-12) — 15 upstream commits ahead of our last
sync base `dad0889` (2026-07-07).

### Pulled (cherry-picked with `-x`)

- `3201e00ad` — [codex] Preserve worktree metadata during branch sync (#3822). **The priority
  pull.** Adds an `expectedBranch` optimistic-concurrency guard so a stale git-status sync can't
  regress a freshly-generated branch back to a temporary worktree branch; stops needlessly
  rewriting `worktreePath` during branch reconcile. **Conflict in
  `apps/web/src/components/GitActionsControl.tsx`:** our fork's `persistThreadBranchSync` calls
  `updateThreadMetadata({ input: { threadId, branch, worktreePath } })`, so upstream's switch to
  `resolveThreadBranchMetadataPatch` collided. Resolved by keeping our fork's
  `updateThreadMetadata` structure but spreading
  `resolveThreadBranchMetadataPatch(branch, activeServerThread.branch)` into the input (so we gain
  the `expectedBranch` guard) while still writing `worktreePath` back. `decider.ts`,
  `contracts/orchestration.ts`, and both test files auto-merged cleanly.
- `619b0ece9` — fix(marketing): platform-appropriate commit shortcut on the website (#3644).
  Clean.
- `ef943a26a` — Fix truncated chat error alert layout (#3899). Applied against current main
  (which already carries the `<Tooltip>`-wrapped banner), so this landed as the full upstream fix:
  the container layout `mx-auto w-fit max-w-[min(48rem,calc(100%-2rem))]` that stops truncation,
  keeping the existing Tooltip.

### Skipped — Android / native mobile (per standing policy)

- `c1ec1915f` — Add Android mobile support (#3579). Full official Android port (native Ghostty
  terminal, native review-diff view, Android dialogs/menus, embedded fonts). We don't want
  Android work.
- `843cf176e` — fix(mobile): embed fonts and render project favicons reliably (#3823). Mobile-only.
- `2250e3ee7` — feat(client): persist offline environment data and mobile preferences (#3795).
  Primarily a mobile persistence/preferences layer; touches `client-runtime` but not worth the
  merge cost for our web/server focus right now. Revisit only if we want the offline state model.
- `8619ef22e` — Show compact PR number badges in mobile thread rows (#3827). Mobile-only.
- `f61fa9499` — Expose mobile PR indicator labels to accessibility (#3828). Mobile-only.
- `7778a1cea` — Use rounded depth logo for production splash screen (#3780). Mobile splash asset
  (`apps/mobile/assets/splash-icon-prod.png`) — our fork deleted it, so it came in as a
  modify/delete conflict. Dropped per the no-mobile policy.

### Skipped — depends on newer Codex schema (revisit after a Codex bump)

- `ca1e08b5a` — [codex] Label max and ultra reasoning (#3824). Cherry-picked cleanly but **fails
  typecheck** on our fork: upstream types `REASONING_EFFORT_LABELS` as `Record<string, string>`,
  whereas our fork tightened it to `Record<V2ModelListResponse__ReasoningEffort, string>`, and our
  vendored generated schema (`packages/effect-codex-app-server/.../schema.gen.ts`) only goes up to
  `xhigh` — no `max`/`ultra`. Those effort levels don't exist in the Codex app-server version we
  vendor, so the labels would be dead code anyway. Dropped; pull when we next regenerate/bump the
  Codex schema.

### Skipped — for now (revisit)

- `e9127658a` (#3821) + `e775bc622` (#3785) — Clerk stack upgrade. Deferred; take as a block
  when we next touch auth/toolchain so it doesn't drift too far.
- `18a41388e`, `0c6656585`, `03ac1f0cd` — desktop / electron-builder + pnpm-11 asar packaging
  fixes. Only relevant if we ship the desktop build; pull alongside the Clerk block.

---

## 2026-07-27 — True merge of upstream through `f4c394323` (2026-07-26)

Sidebar v2 beta, the glass redesign, "Auto" runtime mode, thread snoozing,
shared `t3.json` project config, remote server updates. **79 commits** new since
the `6f34ad3e8` cut point (git reported 208 — see the ancestry note below).
18 files conflicted; 38 more were modified on both sides and auto-merged.

### Ancestry repair (do this before any future sync)

PR #42 was **squash-merged**, which discards the second parent. `origin/main`
carried the merged content of the 2026-07-23 sync but git no longer believed
`6f34ad3e8` was an ancestor, so `merge-base` resolved back to `dad088976`
(2026-07-07). Measured cost: **76 conflicted files / 238 hunks / 10 add-add**
instead of 18 / 40 / 0.

Repaired by re-merging PR #42's original merge commit, which still existed on
GitHub as `origin/t3code/upstream-sidebar-change` (the repo keeps merged
branches). The tree was byte-identical, so the graft commit has an empty diff
and only restores provenance. A rule was added to `AGENTS.md`: sync PRs land as
merge commits or ff-push, never squash, never rebase, never `git revert -m 1`.

Note: `upstream/main` advanced from `89c5a192f` to `f4c394323` between planning
and merging, so this sync includes one commit beyond the planned cut point
(`f4c394323`, background preview capture / picture-in-picture).

### Migration numbering — permanent fork divergence

Upstream shipped `033_ProjectionThreadsSettled` and `034_ProjectionThreadsSnoozed`.
This fork already owns id 33 (`ProjectionThreadRestartRequest`), **recorded in
production's `effect_sql_migrations` since 2026-07-09**. Effect's Migrator run
loop is purely ordinal — `if (currentId <= latestMigrationId) continue`, with no
name or checksum comparison — so renumbering the fork's migration upward would
mean upstream's id-33 never runs on prod, `settled_override`/`settled_at` are
never created, and the (silently auto-merged) `ProjectionThreads.ts` queries
that name those columns fail on every thread read and write. **A full outage
that CI and every fresh-DB test-deploy pass green.**

Resolution: the fork keeps 33; **upstream's two are renumbered locally to 034
and 035**. Prod's high-water mark of 33 then simply admits them on next boot,
with zero database surgery. Every future sync must re-apply this offset
(currently +1, growing by one per fork-only migration added).

**Known hole while the offset stands:** a `state.sqlite` created by a stock
`npx t3` release (e.g. the ARM Pi) records 33 = `ProjectionThreadsSettled`, so a
fork build opening such a database would skip the fork's restart-request
migration by number and fail every thread read on `requesting_restart`. **Fork
builds must not be pointed at stock-created databases.** Closed permanently by a
planned `ensureForkSchema` seam — the first follow-up PR, never bundled with a
merge.

### Taken from upstream, replacing fork implementations

- **Claude Opus 5.** Fork PR #44 is retired for upstream's `41a430a88`, a strict
  superset: a 200k/1M `contextWindow` descriptor (so the API id is really
  `claude-opus-5[1m]`) and a dedicated `MINIMUM_CLAUDE_OPUS_5_VERSION = 2.1.219`
  gate. The fork reused Fable 5's 2.1.169 gate and advertised 1M while sending
  200k. Removed with it: the `case "claude-opus-5"` short-circuit in
  `selectedClaudeContextWindow` (`ClaudeAdapter.ts`), which would have silently
  overridden upstream's descriptor — **that file auto-merged with no conflict**.
  Also removed: the fork's Opus-5 assertions inside the Fable-5 registry tests,
  which asserted presence at CLI 2.1.169 and would now fail. One live prod thread
  on `claude-opus-5` with no persisted `contextWindow` moves from 200k to 1M —
  what the UI already claimed, but a real cost change.
- **`connectionStatusHeadline`** retired for upstream's `connectionStatusTitle`
  (`315b27385`), which delegates to `connectionStatusText` and stays in sync with
  the phase table automatically. Same pattern as the #40 shell-sync retirement.
- **`ui/alert.tsx` / `ComposerBannerStack`**: the fork's flex-wrap refactor
  reverted. Upstream's banner stack handles narrow screens with grid utilities
  that assume upstream markup.

### Deliberately kept against upstream

- **`showsHorizontalScrollIndicator={false}`** on `MessagesTimeline`. LegendList
  otherwise emits an inline `overflowX: auto` that overrides `overflow-x-hidden`
  and lets a stray horizontal axis hijack left-edge text selection. No test
  covers this; it will re-conflict.
- **No eager `threadModelSelections` write at turn start** in
  `ProviderCommandReactor`. Upstream added one alongside `pendingTurnStart`; the
  fork's deferred model-change recycle decides whether a pending recycle is still
  needed by comparing against that map, so writing it eagerly makes every pending
  recycle look already applied. Taking upstream's side broke 7 deferred-recycle
  tests. Upstream's `pendingTurnStart: true` flag is kept.
- **`importCommand`** in `bin.ts` alongside upstream's new `serviceCommand`.

### Sidebar — fork work culled by owner decision

Only the host CPU/memory readout survives. It moved out of `Sidebar.tsx` into
the shared `components/sidebar/SidebarChrome.tsx`, so it now renders in **both**
sidebar v1 and the v2 beta (previously v1 only). Upstream had extracted
`SidebarChromeHeader`/`Footer` into that file with no host-stats slot, so taking
their side of the hunk would have deleted the mount and stranded the imports.

Dropped: `sidebarChatListView` (the grouped/flat toggle), boxed project cards,
the restart-request sidebar pill and its test. **The restart-request feature
itself is untouched** — server detection, chat surfacing and migration 033 all
remain; only its sidebar affordance is gone.

Sidebar v2 ships **default OFF** (upstream's own default).

### Color schemes culled to Solarized

Upstream's glass redesign introduced a token family (`--sidebar-*`, `--glass-*`,
`--chat-composer-*`, `--surface-raised`) that every scheme must re-declare.
Maintaining five against an upstream that keeps hard-coding palettes into new
surfaces was not worth it. Dracula, Gruvbox, Catppuccin and Tokyo Night are
removed; a stored value for one of them falls back to `default`.

**Upstream's `[data-sidebar-version]` block had its ten generic tokens stripped**
(`--background`, `--foreground`, `--card`, `--card-foreground`, `--accent`,
`--accent-foreground`, `--muted`, `--muted-foreground`, `--border`, `--input`).
That block applies unconditionally — `AppSidebarLayout` sets the attribute even
with the beta off — and element-scoped custom properties beat every
`:root[data-scheme]` declaration regardless of specificity, so keeping them would
kill Solarized inside the entire sidebar subtree, including the host-stats
readout. Only the `--sidebar-*` family and `background-color` are retained, and
Solarized now declares that family itself. **Expect this to re-conflict on every
upstream sidebar-styling sync.**

Resolving this hunk by naive union does not build: both sides are `+1` brace
depth and share one closing `}` past the marker. This is the second time that
trap has appeared in `index.css` — verify with a brace-balance check and a real
`@t3tools/web build`, not just a typecheck.

### Merged but gated or must-not-run

- **"Auto" runtime mode** (`fbd77420f`) is merged but **hidden behind a Features
  per-device toggle** (`composerAutoRuntimeModeVisible`, default off). It hands
  tool-call approval to an AI reviewer inside a workspace-write sandbox. It is
  also a one-way door for rollback: `ProjectionThread.runtimeMode` has no
  decoding default and `listThreadRows` is a `findAll`, so one thread set to
  Auto makes the whole shell snapshot undecodable on a pre-merge build. See
  `docs/operations/rollback-2026-07-27-sync.md`.
- **`t3 service install` / `uninstall`** (`ab4a88386`) is merged but **must never
  be run on the deploy host**. `bootService.ts` hard-codes the unit name
  `t3code.service` and unconditionally writes/deletes
  `~/.config/systemd/user/t3code.service` — the hand-written production unit. A
  reference copy is now committed at `deploy/t3code.service`.
- **Server self-update** (`ab4a88386`) merged and **audited as inert here**:
  `resolveServerSelfUpdateCapability` returns `boot-service` only when
  `T3_BOOT_SERVICE_UNIT === "t3code.service"` (the prod unit does not set it) and
  returns null outright whenever `INVOCATION_ID` is set (it is, under systemd).
  The respawn path additionally needs a published `node_modules/t3/dist/`; prod
  runs a source checkout. The UI action never renders. Re-audit if the fork ever
  adopts upstream's boot service.

### Verified clean, no action needed

State-directory resolution is **unchanged** for a production `t3 serve`:
`deriveServerPaths` and `resolveBaseDir` are byte-identical to the cut point, and
`a17cbc3b4`'s worktree-local `.t3` default is confined to `scripts/dev-runner.ts`
(nothing under `apps/` imports it). No `.github/` changes since the cut; no Node
or pnpm engine bump; packaging churn is Electron-only; the new blocked-port list
contains nothing in 7444-7453 or 3773.

`apps/mobile/**` taken wholesale per the standing no-mobile policy — zero
conflicts. The one fork-only line preserved is the
`withAndroidSelfSignedServerTrust.cjs` plugin entry in `app.config.ts`
(`withAndroidGradleHeap.cjs` is now upstream's own), along with
`certs/t3-server.crt` and `scripts/publish-android-apk.sh`. Not built, not tested.

### Deferred to follow-up PRs

1. `t3code/migration-seam` — the durable `ensureForkSchema` + a one-time guarded
   ledger repair. Must account for `t3-claude-import.timer` running a second
   migrating process against the same database.
2. Culling `useComposerProjectSkills`, now redundant with upstream's server-side
   `ClaudeSkills.ts` (`6b9a5987f`); giving `ProjectionThread.requestingRestart` a
   decoding default; switching test-deploy's `--seed copy` from `cpSync` on a hot
   WAL database to a real `backup()` that also runs `neutralizeWorkspacePaths`.
3. `scripts/test-deploy-lib.ts` pins `PRUNE_SCHEMA_VERSION = 32` while prod has
   been at 33 since 2026-07-09, so the **default curated seed has been silently
   falling back for 18 days**. Bump it and republish the template.

## 2026-07-23 — True merge of upstream through `6f34ad3e8` (2026-07-21)

**Strategy change:** this sync is a real `git merge 6f34ad3e8` (~130 commits), not a
cherry-pick batch. Rationale: the fork had drifted 186 commits behind and per-commit review
stopped scaling; a merge also zeroes out divergence in areas we don't customize, so future
syncs only conflict where we actually differ. The cut point is deliberate: everything through
2026-07-21, **stopping before** the churny 7/22+ wave (Sidebar v2 beta + DB migration 033,
the "glass" UI redesign, and the mobile thread-sync overhaul) — take those as a follow-up
merge once upstream's daily fix-up rate drops.

### Decisions that supersede earlier entries

- **Mobile: resolved wholesale to upstream's official Android implementation.** A merge can't
  "skip" paths both sides touched, and our hand-rolled Android commits are unmaintained per the
  standing policy — so all `apps/mobile` conflicts were resolved by taking upstream. This keeps
  the no-investment spirit (zero fork-side mobile maintenance; future mobile changes merge
  clean) while dropping our stale copies. Upstream subsumed our polish (collapse persistence →
  `mobile-preferences.ts`, Gradle heap → `withAndroidGradleHeap.cjs`, font/favicon fixes,
  serialized pref writes → Semaphore in `MobilePreferencesStore`). **Fork-only mobile files kept:**
  `plugins/withAndroidSelfSignedServerTrust.cjs` (+ its `app.config.ts` plugin entry) and
  `scripts/publish-android-apk.sh` — inert unless we build the app.
- **Clerk upgrade (#3785/#3821), desktop/electron packaging fixes, prod splash asset,
  `ca1e08b5a` reasoning labels:** previously deferred/skipped, now pulled as part of the merge.

### Conflict resolutions of note

- `apps/server/src/ws.ts` + `server.test.ts` + `client-runtime` (`rpc/client.ts`,
  `state/shell.ts`): our #40 stale-shell-cache fix collided with upstream's rework of the same
  problem (`c14a5ca49`, `db4b2d8a0`). Took upstream — it covers both our failure modes
  (cursor-ahead → snapshot, large gap → snapshot) with tests, plus bounded replay and
  completion markers. Our #40 implementation and its tests are retired.
- `GitActionsControl.tsx`: dropped our client-side `worktreePath` pass-through from the #3822
  cherry-pick — upstream's merged #3822 preserves worktree metadata server-side in the decider.
- `FileBrowserPanel.tsx` / `FilePreviewPanel.tsx` / `index.css` / `AppSidebarLayout.tsx`:
  unioned — kept fork features (dotfiles toggle + root input + 3-arg `useProjectEntriesQuery`,
  Solarized theme layer + file-viewer worker pool, ThemeToggle) alongside upstream's new
  composer file links, workspace image preview, and sidebar width/backdrop work.
- `AGENTS.md`: adopted upstream's focused-verification policy; kept all fork sections.
- `.claude/skills` → upstream's symlink to `.agents/skills/`; our `redeploy` skill moved to
  `.agents/skills/redeploy/` (same resolved path as before).
