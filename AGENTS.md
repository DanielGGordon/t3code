# T3 Code

T3 Code is a minimal GUI for coding agents. A Node WebSocket server connects web, desktop, and mobile clients to provider CLIs and SDKs.

You can think of T3 Code as an open source "bring-your-own-subscription" alternative to apps like Claude Desktop, Codex App, Cursor Glass and Conductor.

# Fork-specific operating notes (DanielGGordon/t3code)

These sections apply to this fork and take precedence over the upstream guidance below where they
conflict (for example: upstream says "never make a PR unless asked" and "frontend verification only
on request"; on this fork a finished change always goes through a PR that the agent merges itself (see
"Finishing a feature"), and
user-visible frontend changes get the integrated verification pass described in the repo's task
completion rules).

## Fork status

This is a fork of [`pingdotgg/t3code`](https://github.com/pingdotgg/t3code). See
[`UPSTREAM_DIVERGENCE.md`](./UPSTREAM_DIVERGENCE.md) for the running log of which upstream
changes we've pulled in, which we've deliberately skipped, and why. Update it whenever you
review or merge upstream commits. Standing policy: **Android / native-mobile changes
come in as-is with upstream syncs but are not tested or maintained** — we are not investing in
the mobile app on this fork, and mobile verification is not required.

## Task Completion Requirements

- Keep local verification focused on the files and packages changed. Run the smallest relevant test set; do not run the full workspace test suite as a routine completion step.
  - Use `vp test run <test-files>` for focused built-in Vite+ tests. Use `vp run test` only when the affected package specifically requires its `test` script.
  - Backend changes must include and run focused tests for the changed behavior.
  - Run targeted formatting, lint, and type checks for the affected scope when available.
- Do not run repo-wide `vp check`, `vp run typecheck`, `vp run test`, or equivalent full-suite commands locally unless the user explicitly requests them. CI is responsible for the full verification suite.
- After frontend feature development or any user-visible frontend behavior change, the primary agent must run one integrated verification pass for each affected client surface after integrating the work:
  - Web: use the `test-t3-app` skill. Launch one isolated environment, authenticate through the printed pairing URL, and verify the affected flow in the controlled browser.
  - Mobile: use the `test-t3-mobile` skill. Connect one representative iOS Simulator or Android Emulator available on the host to one isolated environment and verify the affected flow. On compatible macOS hosts, prefer iOS for cross-platform changes and stream it through serve-sim in the T3 Code in-app browser or another available agent browser; use Android when it is the affected or viable platform.
  - Subagents must not independently launch dev servers or repeat integrated client verification unless their delegated task explicitly requires it.
  - Stop dev servers, watchers, and other long-running verification processes when the focused verification is complete.

## Local Dev & Testing (start here in a fresh worktree)

A freshly-created `t3code/*` worktree ships **without `node_modules`** — install before running
anything:

- `pnpm install --frozen-lockfile --prefer-offline` — packages come from the shared pnpm store, so
  this is ~10s and fully offline, not a cold download.

Then, to exercise a change without spinning up the whole app (fastest feedback loop):

- Run one test file from its package dir: `cd apps/server && npx vp test run src/workspace/WorkspaceFileSystem.test.ts`
  (`vp test` is Vitest under the hood; add `run` for a single non-watch pass).
- Typecheck one package: `npx tsgo --noEmit -p apps/server/tsconfig.json`.
- Lint changed files' area: `npx vp lint apps/server/src/workspace/`.

Server behavior (filesystem, workspace, VCS, etc.) is very testable in isolation — copy an existing
`*.test.ts` in the same directory as a template rather than booting a server. `apps/server/src/workspace/*.test.ts`
are good examples: they use `it.layer(TestLayer)` + a `makeTempDir` helper to run the real Effect services
against a scratch dir, so you can reproduce a "does the server accept/reject this file?" bug in seconds.

Gotchas when writing these tests:

- This repo's Effect build has **no `Effect.either`** — use `Effect.exit` (with `Exit.isSuccess`/`Exit.isFailure`)
  or `Effect.flip` to capture the error channel.
- `vp test` **suppresses `console.log`** on passing tests — assert the values you want to see (a failing
  `expect(...).toEqual(...)` prints the actual object) instead of logging them.

Share-URL check (fork): before handing off a `vp run dev --share` URL, open its origin in a
controlled browser and confirm the app loads. A successful curl is insufficient because browsers
reject some otherwise reachable ports.

## Tesla in-car browser ("Tesla driving mode" / car mode / drive mode)

If the user says anything like "my Tesla", "while I'm driving", "car layout", "FSD", "the driver
window" or "the car screen", this section is the spec. The user works from a **2023 Model Y**
(1920×1200 panel, `devicePixelRatio` 1.53, Chrome 148 on Linux, `pointer: fine` and
`hover: true` despite the touchscreen, so `(pointer: coarse)` never matches the car). Measured on
the car on 2026-10-21; the URL bar costs ~66 CSS px in both states and is already excluded below.

| State                                                                                        | Viewport (CSS px) | Ratio           | Device px   |
| -------------------------------------------------------------------------------------------- | ----------------- | --------------- | ----------- |
| **Driving** (browser shrinks to a ~62%-wide card beside the car view; the one to design for) | **773 × 601**     | **1.286 (9:7)** | 1183 × 920  |
| Parked / full screen                                                                         | 1256 × 706        | 1.779 (16:9)    | 1922 × 1080 |

- **Test at these numbers, never at a guessed size.** Playwright:
  `node ~/projects/meta/visual-testing/screenshot.mjs <url> out.png --preset tesla-driving`
  (or `tesla-parked`); by hand, viewport 773×601 with `deviceScaleFactor` 1.53 and no touch emulation.
  Anything in drive mode must fit 601 px of height without scrolling the primary controls.
- `100vh` = `100dvh` = `100svh` = the viewport height; the URL bar is not an extra shrinking inset.
- In code this is the touch / car layout (Settings → Features) plus the automatic compact "drive"
  density, `resolveDriveMode` in `apps/web/src/lib/driveMode.ts` (640 ≤ width < 1024, used by the
  `drive:` CSS variant and `useDriveMode`). The identifiers say "drive" and "car"; the user's word
  for the same thing is "Tesla driving mode".
- Re-measure rather than trust this table if the car changes or a Tesla software update changes the
  browser (the 1.53 `devicePixelRatio` itself arrived with a 2026 update). The probe page is
  `~/projects/meta/visual-testing/viewport-probe.html`: serve it from a free test-deploy slot (see
  `docs/test-deployments.md`), open it in the car once driving and once parked, press "Save
  snapshot", then update this table, the presets, and the comment in `driveMode.ts`.
- The car's IP range is on the box's global Caddy allowlist (`/etc/caddy/trusted-ips.caddy`); if the
  car gets a 403 the range moved: widen it with `~/dotfiles/claude/bin/trusted-ips.sh add <cidr> <note>`.

## Claude Transcript Import (15-minute timer on the T3 Code host)

A systemd **user** timer, `t3-claude-import.timer`, runs every 15 minutes on the host that serves
T3 (`journalctl --user -u t3-claude-import.service` for logs). It executes
`~/projects/meta/t3-ops/import-all-claude.sh`, a symlink to `scripts/import-all-claude.sh` in the
deployed checkout `~/projects/meta/t3code-v2`, which runs `t3 import sync` to mirror every Claude
Code transcript under `~/.claude/projects` (the `claudeAgent` instance; the second account's
`~/.claude_work` is not mirrored) into T3 as backdated, resumable threads (thread id
`claude-import-<sessionId>`).
When a server is running, the CLI does not write the database itself: it POSTs to the server's
`/api/fork/import/claude-sync` route (`apps/server/src/fork/http.ts`, live/offline switch in
`apps/server/src/cli/forkLive.ts`) so the events reach connected clients; it only runs in-process
when no server answers. The sweep lives in `apps/server/src/import/ClaudeTranscriptSync.ts` (plan:
`import/syncPlan.ts`) and writes orchestration-v2 events directly (`thread.created` with
`historyOrigin: "v1_import"`, one `message.updated` + `turn-item.updated` per message with the
transcript uuid as message id, and a `provider-thread.updated` binding the native session — see
`import/claudeResumeEvents.ts`). The first T3 send resumes that Claude session **in place** (Claude
appends T3's turns to the same transcript), so once T3 has run a turn in an imported thread the
sweep stops mirroring it (`skipped-forked`). When debugging duplicate or missing conversations,
look here first. Key invariants: transcripts of sessions T3 itself spawned are skipped
(`skipped-spawned` — the first line's `entrypoint` is `t3-code`, which T3 sets on its Claude
processes, or `sdk-*`, a headless `claude -p` / Agent SDK run by an agent or script; `skipped-owned` — session id is another
thread's v2 provider-thread native id or legacy
`provider_session_runtime` cursor; `skipped-worktree` — transcript cwd inside the T3 worktrees dir;
`skipped-copy` — a forkSession copy whose message uuids largely already live on another thread),
deleted imported threads stay deleted via the event-log tombstone, migrated v1 imports wait until
their messages are hydrated (`skipped-pending-migration`), and transcripts whose cwd no longer exists
are not given a new project (`skipped-missing-cwd`).

### Threads that fail with "No conversation found with session ID"

A Claude thread resumes the native session in its active v2 provider thread's
`nativeThreadRef.nativeId` (`--resume <session id>`). If that transcript
(`~/.claude/projects/<cwd with non-alphanumerics replaced by '-'>/<session id>.jsonl`) is missing
on the host — imported threads whose transcript never lived here, a reprovisioned host — Claude Code
refuses to resume and ClaudeAdapterV2 surfaces an error naming the expected path
(`apps/server/src/provider/claudeSessionTranscript.ts`). The binding is deliberately left intact so
the file can be restored from wherever the conversation ran. Threads migrated from the pre-v2
engine get their binding back from the old `provider_session_runtime.resume_cursor_json` at server
startup (`ClaudeResumeBindings.restoreLegacyResume`, idempotent, binds even when the transcript is
missing). `t3 session audit` (read-only, safe while serving) lists every affected thread;
`t3 session reset <threadId> --yes` detaches one thread (`activeProviderThreadId: null`, through the
running server when there is one) so its next send starts a fresh Claude session with the thread's
T3 history handed over as context (`apps/server/src/cli/session.ts`,
`apps/server/src/import/ClaudeResumeBindings.ts`).

## Measuring Claude usage in isolation (`t3 freeze` / `t3 thaw`)

`t3 freeze` silences every other conversation on the running server so one long task is the only
thing drawing on the Claude subscription. It stops each working thread like the Stop button
(interrupt, background agents/commands and delegated tasks included, queue held), then disables
scheduled tasks, which would otherwise launch new runs mid-measurement. `--keep-thread <id>` /
`--keep-worktree <path>` exempt the chat doing the measured work. "Working" is read from the
projection tables (`apps/server/src/fork/freeze.ts`); exit 1 and a `busy` list mean something
ignored the stop within `--wait`. `--check` only reports. The manifest at `/tmp/t3-freeze.json`
records what was stopped/disabled so `t3 thaw` re-enables exactly those tasks and nudges the
stopped threads (`--no-nudge` skips that). It only covers T3: Claude Code outside T3, the
claude.ai app, and other callers of the same subscription still count. The global `/freeze` skill
in the dotfiles repo wraps both commands.

## External notifications

Outside services push notification cards over `/api/notifications` with a `notifications:write`
token. Contract and setup: [`docs/user/notifications-api.md`](docs/user/notifications-api.md).

## Upstream sync PRs: NEVER squash-merge

Run syncs with the `upstream-sync` skill (`.agents/skills/upstream-sync/`): merge, resolve,
verify, screenshot, PR, merge commit, `/redeploy`. One scheduled task runs it every third day at
08:00 UTC (2am Central in winter, 3am in summer).

Sync PRs (`merge: upstream through <sha>`) must land as a **merge commit** or a
fast-forward push (`git push origin HEAD:refs/heads/main`). Never squash-merge,
never rebase-merge, never `git revert -m 1`.

Squash-merging discards the second parent, so git stops believing upstream is an
ancestor. PR #42 was squash-merged and the next sync's conflict set went from
18 files / 40 hunks to **76 files / 238 hunks** — a 4x tax paid for one wrong
click, plus an inflated 208-commit delta when only 79 commits were actually new.
Rebase-merge cannot replay merge commits at all. `git revert -m 1` is the same
class of trap: ancestry keeps claiming upstream is merged while the content is
gone, so a later `git merge upstream/main` never restores the reverted files.

If it happens anyway, it is repairable while the PR branch still exists on
GitHub (the repo has `delete_branch_on_merge:false`): re-merge that branch with
`git merge --no-ff origin/t3code/<branch>`. The tree is unchanged and the
upstream parent is restored.

After landing a sync, assert the repair held:

```
git merge-base origin/main upstream/main   # must be the SHA you merged, not an older one
```

## PRs go to the fork, never to `pingdotgg/t3code`

Every PR opens on **`DanielGGordon/t3code`**. Create it with
`gh pr create -R DanielGGordon/t3code --base main --head <branch> --body-file <file>` and check the
printed URL names `DanielGGordon/t3code` before linking, watching or merging. Do **not** use the T3
`pull_request_create` tool in this repo: it takes no repository, and on 2026-12-07 it opened a
cross-fork PR on upstream although `origin`, the `gh` default and T3's repository identity all named
the fork (upstream maintainers are notified of every PR). Pass `repository: DanielGGordon/t3code`
to the other `pull_request_*` tools. A PR on upstream is Dan's call and follows the preview-mirror
path; the dotfiles hook `fork-pr-guard.sh` blocks it for Claude Code agents.

## Finishing a feature: PR, test deploy, merge

When a feature or bugfix is complete in a `t3code/*` worktree, follow **[docs/test-deployments.md](docs/test-deployments.md)**: open a PR. For anything that changes runtime behaviour, first deploy the branch to a test slot from the pool to verify it (`node scripts/test-deploy.ts --pr <url> --note "<desc>" --comment`; each slot has its own URL, `https://t3-test-<port>.gordonlabs.dev`, override with `T3_TEST_DEPLOY_URL_TEMPLATE`), and comment the test URL on the PR. Update the README's fork section in the same PR (next heading). Then merge the PR yourself (`gh pr merge <pr> --repo DanielGGordon/t3code --squash --delete-branch`) unless there is a question only Dan can answer, and tear the slot down. Agents never redeploy prod (external `7443` / loopback `3773` / unit `t3code.service`): Dan runs `/redeploy` when he wants the merged change live, and `t3code.service` is never restarted without his explicit approval in the conversation. The scripts refuse all prod targets; never work around the guard.

**`/redeploy` always waits for every other thread to be idle (2 minutes quiet) before restarting prod — never restart `t3code.service` while any thread has a queued or running turn, and never assume the user wants an immediate restart.** The only exception is the user explicitly invoking `/force-redeploy` (`.agents/skills/force-redeploy/SKILL.md`), which restarts regardless and then nudges every thread it cut off; never choose it on your own. The skill's script enforces this with no opt-out; see `.agents/skills/redeploy/SKILL.md`.

### Keep the README's fork section current (part of "done")

[README.md → What this fork adds](README.md#what-this-fork-adds) is the public list of what this fork
does. A PR that adds, changes or removes something a user can see or run updates that section **in the
same PR**, without being asked. This overrides "most changes need no new docs" below. Why: by
2026-12-31 a month of features was missing from it, and it still advertised ones that syncs had removed.

- **New feature:** its own section plus a contents entry if it is a headline, else a bullet under "And
  more". Say what it does for the user, where to turn it on, the default, and any env vars.
- **Changed or removed, or upstream now ships it:** fix or delete the text and its image. Upstream
  syncs check this too.
- **Visually interesting:** add a screenshot in `docs/images/` and embed it with alt text. README
  images are the exception to "never commit PR-only assets". Use an isolated instance with invented
  data, never prod: this repo is **public**, so no real threads, to-dos, names, hosts or tokens.
- **Personal integrations** (Alfred, the car): describe the feature and its env vars, never the real
  addresses, schedules or how the host is protected.
- **Nothing to add** (internal fix, refactor, tiny polish): say "README: no change needed" in the PR body.

## Reference Repos

- Open-source Codex repo: https://github.com/openai/codex

Use these as implementation references when designing protocol handling, UX flows, and operational safeguards.

## Vendored Repositories

This project vendors external repositories under `.repos/` as read-only reference material for coding
agents.

- Prefer examples and patterns from the vendored source code over generated guesses or web search results.
- Do not edit files under `.repos/` unless explicitly asked.
- Do not import from `.repos/`; application code must continue importing from normal package dependencies.
- Manage vendored subtrees with `vpr sync:repos`; use `vpr sync:repos --repo <id>` to sync one configured repository.
- When updating a dependency with a configured vendored subtree, sync that subtree in the same change so
  `.repos/` matches the installed dependency version.
- When writing Effect code, read `.repos/effect-smol/LLMS.md` first and inspect `.repos/effect-smol/` for
  examples of idiomatic usage, tests, module structure, and API design.
- When writing relay infrastructure code with Alchemy, inspect `.repos/alchemy-effect/` for examples of
  idiomatic usage, tests, module structure, and API design.

---

## What makes T3 Code special?

We have over 500,000 users who love T3 Code. It's important we maintain the things they love as we continue to iterate on the product. Here's a brief list of the things we can never compromise on.

### 1. Open at the core

T3 Code is truly open. We share our roadmap, we share how we think about things, and of course we share all our code. A large number of our users run forks (our MIT license covers source code only, not T3 Code's trademarks or branding; see [TRADEMARK.md](TRADEMARK.md)). We work in the open, and should strive to stay that way.

### 2. Performance without compromise

Lots of apps have gotten bogged down with bad tech decisions and "slop". We have not, and we're proud of the performance of T3 Code. We regularly audit for performance regressions, often caused by sending too much data over websockets, css animations causing gpu spikes, lists being hard to render, and more. Make sure all changes are considerate of performance impact.

### 3. Remote ready

The architecture of T3 Code's websocket layer (`t3`) enables a lot of awesome remote features. These have become core to the product. Whether users are connecting directly over their local network, using Tailscale, or leaning in fully with T3 Connect (our tunnel solution, also in this repo), we need to make sure new features are properly supported.

### 4. Multi-surface

T3 Code has 3 key app surfaces: **web**, **desktop**, and **mobile**.

**Web** is kind of two surfaces, as we have the public facing "app.t3.codes" as well as locally hosting the web app through the `t3` command. Both need to be supported by all new features where reasonable.

**Desktop** is the main surface most users install first. It's a full Electron app that bundles the server runner as well. The desktop app can also be used as the host server, allowing remote connections from app.t3.codes or the mobile app.

**Mobile** is a React Native app for both iOS and Android, available on the App Store and Google Play. The mobile app allows for connecting to any T3 Code server to control work remotely.

## A note from Theo

I like ambitious ideas, simple systems, and software that feels obvious. Do not preserve complexity just because it already exists. Do not introduce machinery because it looks architecturally impressive. Understand the real constraint, then fight for the smallest model that makes the correct behavior unsurprising.

Channel both "measure twice, cut once" and "yagni". Fight scope creep. Try to honor the dev's intent in both a minimal and realistic fashion.

The rest of this document is meant to help you navigate the codebase and make changes effectively. Think of these instructions less as "hard rules", more as "good defaults". The developer's preferences should be able to override anything here.

Of note: Most T3 Code contributions will come from T3 Code itself, often controlled remotely. This means you should be careful about accessing data, killing dev servers, and other things that may damage the T3 Code instance that the contributor is using.

## Before you propose or ship

- **Fix the cause before adding UI.** Try a better default, automatic detection, or removing the confusing state. Don't propose new steps, settings, warnings or badges unless asked. Honest errors and a warning before deleting data are fine. Never make the everyday view worse for a rare case.
- **Protect the core paths:** startup, opening a thread, sending a message, starting a turn, streaming. If the normal case now waits on anything new, time it before and after in a repo the size of this one and put both numbers in the PR. A rare bug does not justify a delay on every message.
- **Protect mobile updates and GitHub quota.** Before you call a PR ready, check whether it changes the `apps/mobile` native fingerprint or makes more GitHub requests. If it does, say so first.
- **Don't kill the user's work.** Restarting a provider session can kill dev servers, databases and jobs. Before a restart the user didn't ask for (compaction, suggestions, updates, cleanup), check for them and skip it if any are running.
- **Don't bury the cost.** Right after the problem and fix, say what gets slower, restarts, disappears, changes by default, or went untested on a main path. Use plain words. If there is nothing, add nothing.
- **Trust the model.** Give agents the goal, context and tools, and try the simplest instruction first. Add prompt rules, output repair or restrictions only for a failure you have seen in a current model.
- **Keep the diff the size of the ask.** If it doubles, stop, look for a simpler design, and tell the developer. Fix review findings a real user would hit, plus data loss and your own regressions. Decline the rest with a reason. Never edit review rules to pass review.
- **Don't rewrite Theo's words.** If `git blame` shows Theo last touched any copy (docs, FAQ, descriptions), warn the contributor and get Theo's approval before changing it. Removals are usually fine, but be careful.
- **Finish the job.** "Revert it" includes opening the PR, with no screenshots. If it isn't clear what to revert, ask first. Say "fixed" only after you saw it fail and then pass. If a change touches saved data or sign-in, test it on a copy of an existing install.

## Protect the running app

Use your judgment on defaults. If the developer's request conflicts with a rule here, follow the request and say which rule you broke. Still ask before losing data, opening a security hole, touching the live install, publishing a release, or changing other people's PRs.

- Keep `~/.t3/userdata` read-only. Never serve from it, clean it up or symlink it into dev. Copy settings or secrets only when needed. Linked worktrees seed automatically from small databases.
- For fresh history, stop the target dev server and check disk space first. Migration replaces the destination database with a filtered snapshot of `statev2.sqlite`. In a linked worktree, run `vp run migrate-dev-db`. In a plain clone or main checkout, run `vp run migrate-dev-db --base-dir .t3` then `vp run dev --home-dir .t3` from the repo root.
- Keep servers, Metro and builds attached to your shell unless asked otherwise. Use the harness stop command (`vp` may leave children running). Never kill by name, path or pattern. Only kill a PID captured at launch or, on Linux, the owner of your port from `ss -H -ltnp` after verifying `/proc/<pid>/cwd` is your worktree.
- Bound ad hoc build, bundle and replay loops. On Linux use `systemd-run --user --scope --quiet --collect --slice-inherit -p MemoryMax=4G -p MemorySwapMax=0 -- timeout -k 10 300 <command>`. Where unavailable, cap item count and runtime. After exit 137, shrink the job before retrying.

## Working locally

- Wait while `.t3/setup-running` names a live PID. Never race installs. Check `.t3/setup-failed` for errors. If no `.t3/setup-*` marker exists, run `vp i`. Put extra worktrees next to this one and remove them when done.
- [Dev setup, ports and auth](docs/operations/00_development.md). Keep browser dev single-origin for remote users. Leave `VITE_HTTP_URL` and `VITE_WS_URL` unset.
- To share, run `vp run dev --share --home-dir .t3` from the repo root and give the user the full `pairingUrl:` unopened. Never consume their link or configure `tailscale serve` manually. Mint a replacement with `node apps/server/src/bin.ts pair --base-dir .t3` from the same root.

## Hit every surface

The most common defect here is fixing only the path you tested.

- Ship user-visible changes together on web, desktop (Electron wraps web), `apps/mobile` and `apps/mobile-nitro`. Follow [client parity](docs/internals/18_client-parity.md). Only platform-specific work or a missing existing feature excuses an omission. Never defer a client on a new feature. Core shortcuts include iPad hardware keyboards on both mobile clients.
- Check chat, Settings, command palette and keybindings. Every way in needs a way out and a way to see it (snooze, find snoozed threads, unsnooze). Check local, remote, relay and tunnel use across devices and environments.
- Decide support for each [provider adapter](docs/internals/03_providers.md). Gate behavior on capabilities and keep accounts separate by provider instance.
- Put non-rendering client logic in `packages/client-runtime` even for one client. Search the runtime and every app for copies and fix them together.
- Add each command field to both the wire schema in `packages/contracts` and the matching MCP input. Expose user commands through a shared service reachable by MCP and scheduled tasks.
- [Translate UI changes](docs/internals/14_i18n.md). Run `vp run i18n:generate` in each affected app (`apps/web`, `apps/desktop`, or `apps/mobile` for both mobile clients). Translate the catalogs and run `vp run i18n:check` at the root. Marketing uses `apps/marketing/src/i18n`.

## Taste

Consult the [internal docs](docs/README.md#internals) for unfamiliar constraints or when crossing a trust boundary.

- Complexity belongs at the adapter boundary. Orchestration stays pure, UI stays dumb. Prefer inferred types. Avoid `any`.
- Keep contracts to schemas and small derived helpers. Use `packages/shared` subpath exports for server/client utilities. No barrel exports in `packages/shared`.
- In `apps/server`, keep transport handlers thin. Use [Effect services](docs/internals/02_effect-services.md) with `Effect.fn("Service.operation")`. For Effect API questions see `.repos/effect/LLMS.md`. Never edit or import vendored `.repos/` references. For sparse checkouts use `git show origin/main:.repos/<path>`.
- Client mutations use `createEnvironmentRpcCommand`. Declare protected methods in `CLIENT_GUARDED_RPC_SCOPES`, gate UI with `permissionAtom` and enforce access on the server. Keep raw RPC clients inside `rpc/`.
- [Web UI primitives](docs/internals/10_web-ui.md) own their styling. Derive state during render and act in handlers. Reserve effects for external synchronization and explain each with `// oxlint-disable-next-line t3code/no-unreasoned-state-sync -- <why>`. Avoid continuously repainting animations. They peg the GPU on high-refresh displays.
- Read [SECURITY.md](SECURITY.md) before audits or report triage. For auth, MCP, guest links and assets, check the [trust boundaries](docs/internals/04_environment-auth.md).

## Verifying

- Run `vp test run <files>` and `vp run check <paths>`. Omitting paths checks the entire workspace (~12 GB RAM). Plain `vp lint` and `vp check` fail on the `effecttsgo` plugin. Run Effect snippets from the owning package. Before pushing run `vp run check:changed`. Leave repo-wide checks to CI unless asked.
- Prove every fix. Keep tests only for [realistic, consequential regressions](docs/internals/15_testing.md#what-to-test) missed by existing checks. Extend existing coverage at one layer. Avoid standalone test files for single fixes. Cosmetic polish needs captures only. Keep focused coverage for orchestration, persistence, auth, git safety and provider protocols. Drain async work without sleeps or polling. Use [browser tests](docs/internals/15_testing.md#web-browser-tests) only for behavior that needs a browser. For real-app proof see [Scenarios](docs/internals/15_testing.md#scenarios).
- For visible changes the primary agent walks the integrated flow in a real client, inspects layout and interactions, and fixes rough edges. Use `test-t3-app` or `test-t3-mobile`. Subagents never launch dev servers. Run `vp run mobile:install <ios|android> [device-id]` before Metro. Use free Replay (dev) unless the behavior requires a real provider, then choose its cheapest suitable model.
- Before changing model-facing instructions, MCP descriptions or schemas, or generated titles, read [evals/README.md](evals/README.md) and run the relevant evals. For behavior bugs add a case that fails before the fix and passes afterward.

## Pull requests

- Fork: every finished change goes through a PR you merge yourself (see Finishing a feature). One request, one PR unless asked to split. Check `git remote get-url origin` before forge commands and use the matching tools. See [contribution policy](CONTRIBUTING.md#one-problem).
- Use a plain conventional title and the [PR template](.github/pull_request_template.md), including **Surfaces**, verification and model/harness credit. Capture before/after images for UI changes, except reverts, and a short video for motion or timing. Upload PR evidence to GitHub. Never commit PR-only assets.
- End commit messages with all `Co-authored-by` lines together: no blank line between them, nothing after them. GitHub drops the credit of any line outside the last paragraph.
- When babysitting, call `watch_pull_request` and end the turn. Never poll. Verify findings against source, fix real ones and explain dismissals. Stay quiet until something changes. Stop when bots are green on the latest commit.

## Documentation

Correct outdated guidance in place. Most changes need no new docs, but a user-visible fork change updates the README (see Finishing a feature).

- Keep `docs/internals/` for durable decisions, cross-component constraints and traps the code can't explain. Link to source. Skip field lists, control flow, file catalogs and PR summaries. Comment only on a constraint the code cannot show (1–4 lines).
- `docs/user/` helps users accomplish tasks. Maintainer runbooks belong in `docs/operations/`. Track work in issues or project items. Keep plans, research and scratch files outside the worktree.
