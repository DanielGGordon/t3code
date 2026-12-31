---
name: upstream-sync
description: Merge the latest pingdotgg/t3code upstream into this fork end to end - true merge, conflict resolution by parallel subagents, typecheck and tests, migration rehearsal, screenshots of new web features, a sync PR landed as a merge commit, then /redeploy. Use when Dan says "/upstream-sync", "pull in from upstream", "sync with upstream", or when the scheduled 2am upstream-sync task fires. Only runs on the T3 deploy host.
---

# Upstream sync (fork ← pingdotgg/t3code)

Brings every new upstream commit into `DanielGGordon/t3code` and ships it: merge, resolve,
verify, screenshot, PR, merge, redeploy. Only the **web client and server** matter. Mobile
(`apps/mobile`, `apps/mobile-nitro`) and the Windows desktop app come in as-is and are never
tested or fixed (standing policy in `UPSTREAM_DIVERGENCE.md`).

A scheduled run happens unattended at 2am Central (3am in summer). Nobody is there to answer questions, so make
the reasonable call (keep the fork's behaviour when in doubt), write it in the PR, and keep
going. Stop without merging only for the hard stops listed at the end.

## 0. Gate (scheduled runs only)

One T3 scheduled task, "Upstream sync (08:00 UTC)", fires daily at 08:00 UTC (the server's
zone): 2am Central in winter, 3am in summer. The gate script decides whether today is a sync day:

```bash
bash "$(git rev-parse --show-toplevel)/.agents/skills/upstream-sync/gate.sh"          # scheduled
bash "$(git rev-parse --show-toplevel)/.agents/skills/upstream-sync/gate.sh" --force  # manual
```

It prints `RUN …` or `SKIP …`. On `SKIP`, reply with that one line and end the turn. Do
nothing else: no worktree, no TL;DR. A manual `/upstream-sync` uses `--force`, which still skips
when upstream has nothing new or another sync PR is open.

## 1. Worktree and merge

Work in a fresh worktree next to the other T3 worktrees, never in the main checkout or the
deploy checkout (`~/projects/meta/t3code-v2`):

```bash
D=$(TZ=America/Chicago date +%F)
cd ~/projects/meta/t3code 2>/dev/null || cd "$(git rev-parse --show-toplevel)"
git fetch -q origin && git fetch -q upstream
WT=~/.t3/worktrees/t3code/upstream-sync-$D
git worktree add -b t3/upstream-sync-$D "$WT" origin/main
cd "$WT" && pnpm install --frozen-lockfile --prefer-offline
BASE=$(git merge-base origin/main upstream/main)       # previous sync point
N=$(git rev-list --count "$BASE"..upstream/main)
git -c merge.renameLimit=20000 merge --no-ff --no-commit upstream/main
```

Then:

- `git checkout --theirs` + `git add` every conflicted path under `apps/mobile/`,
  `apps/mobile-nitro/` and Windows-only desktop code.
- List what is left with a per-file hunk count:
  `git status --porcelain | grep -E '^(UU|AA|DU|UD|AU|UA|DD) '`.

## 2. Resolve conflicts (parallel subagents)

Fewer than about 15 small files: resolve them yourself. Otherwise split them into 3–5 groups by
area and run one subagent per group **in parallel** (Claude: several `Agent` calls in one
message, `model: opus`, foreground; Codex: `spawn_agent` per group, then wait). Groups that
worked well:

1. **Migrations**: `apps/server/src/persistence/Migrations*.ts`, `initializeV2Database*`,
   `reconcile*`, the ledger tests. Always its own agent. See the migration rules below.
2. **Server**: the rest of `apps/server`, plus `evals/`.
3. **Web shell**: sidebar, command palette, keybindings and shortcuts, right panel, files panel,
   `apps/web/src/i18n/translations/*.json`.
4. **Chat and packages**: `apps/web/src/components/chat/*`, `ChatView`, the composer,
   `packages/contracts` (tell this agent to resolve contracts first, since everyone else
   compiles against them), `packages/client-runtime`, `packages/provider-core`.

Hand each agent `conflict-brief.md` (next to this file, with the placeholders filled in) plus
its file list and the area notes from the latest `UPSTREAM_DIVERGENCE.md` entries.

**Migration rules (the outage risk).** Effect's Migrator skips every id at or below the
ledger's max without comparing names. The fork never renumbers its own migrations. Upstream's
are offset instead: fork id = upstream id + the current offset (see the newest "Migration
numbering" section of `UPSTREAM_DIVERGENCE.md`; +4 as of 2026-12-17). Every new upstream
migration must register at its offset id. `BUILD_MIGRATION_HEAD`, the ledger tests
(`reconcileMigrationLedger.test.ts`, `Migrations/034_035_ForkMigrationOffset.test.ts`) and any
new upstream migration test that names ids must follow. The fork's name-aware
`reconcileMigrationLedger` and its order in `runMigrations` must survive.

When the agents report back, act on their notes yourself:

- **Stage what they missed.** `git status --porcelain | grep '^UU'`, check for markers, then
  `git add`. Agents racing on `index.lock` sometimes leave resolved files unstaged.
- **Fix exports the auto-merge dropped.** Non-conflicted files can lose fork-only exports
  (2026-12-17: `useThreadShells` in `apps/web/src/state/entities.ts`). Typecheck finds them.
- **Settle product calls.** When an agent asks whether to keep the fork's feature or take
  upstream's version, keep the fork's. Adapt or `it.skip` the upstream test that assumes
  upstream's version, with a one-line comment saying the fork replaces it, and note it in the PR.

## 3. Verify

CI never runs on this fork, so local checks are the only gate. Do all of these.

- **Typecheck** each of `apps/server apps/web packages/contracts packages/client-runtime
  packages/shared packages/provider-core`:
  `(cd $p && npx effect-tsgo tsrs --noEmit -p tsconfig.json)`. Any error in a file that is
  byte-identical to `upstream/main` (`git diff upstream/main -- <file>` is empty) is upstream's
  own. Note it and move on.
- **Tests**: `npx vp test run` in `apps/server`, `packages/contracts`,
  `packages/client-runtime`, `packages/shared` and `packages/provider-core`. In `apps/web`, run
  the unit project (`npx vp test run --project unit`) plus the browser tests next to every
  resolved web file. For each failing test, check whether it also fails on `origin/main`: run it
  in a throwaway worktree of `origin/main` (`git worktree add`, `pnpm install`, run, then remove
  the worktree), or check it against the known baseline failures in `UPSTREAM_DIVERGENCE.md`.
  Fix every failure the merge introduced. Pre-existing ones go in the PR.
- **i18n**: `vp run i18n:generate` then `vp run i18n:check`.
- **Agent context budget**: when the server agent changed
  `apps/server/src/provider/agentContextBudget.json`, check that `AgentContextBudget.test.ts`
  passes with re-measured numbers.
- **Telemetry stays opt-in**: `resolveTelemetryStatus` in `packages/shared/src/otelEnvironment.ts`
  still returns Off and locked unless `T3CODE_TELEMETRY_ENABLED` is an explicit true (every
  analytics and relay-tracing path goes through it). Grep the upstream diff for any new telemetry
  default, tier switch, or analytics or trace sender.
- **Migration rehearsal** (when the merge adds migrations): copy prod's
  `~/.t3/userdata/statev2.sqlite` into the scratchpad with `node:sqlite` `backup()`, opening the
  source read-only. Run the server's migration layer against the copy, the way
  `Migrations.test.ts` builds it, and record the ledger tail before and after. Delete the copy.
  Skip this step only when free disk (`df -h ~`) is less than the DB size plus 10 GB, and say
  so in the PR. Never write to `~/.t3/userdata`.
- `vp run check:changed` before pushing.

## 4. Commit, push, PR

Commit the merge as a real merge commit:

```bash
git commit -m "merge: upstream through $(git rev-parse --short=9 upstream/main) ($D)"
```

Then add one more commit with a new dated entry at the top of `UPSTREAM_DIVERGENCE.md`, in the
shape of the earlier entries:

- commit count since `$BASE`, and the web-facing highlights (`git log --no-merges --format=%s
  $BASE..upstream/main | grep -E '^feat'`);
- the conflict count;
- the **migration numbering** (upstream ids → fork ids);
- the resolutions worth knowing;
- tests dropped or skipped, and the baseline failures.

In the same commit, correct `README.md` → _What this fork adds_: delete or reword anything this merge
removed, renamed or made redundant because upstream now ships it, along with its image in `docs/images/`.

Push and open the PR on the fork, **never on pingdotgg**:

```bash
git push -u origin t3/upstream-sync-$D
gh pr create -R DanielGGordon/t3code --base main --head t3/upstream-sync-$D \
  --title "merge: upstream through <sha> ($D)" --body-file <file>
```

Check that the printed URL names `DanielGGordon/t3code`. Do not use the T3 `pull_request_create`
tool here (it once opened the PR on upstream). Link the PR to the thread
(`link_pull_request`).

The body covers: what came in (highlights), how conflicts were resolved, fork features that
needed rework, product calls made, the migration numbering and rehearsal result, the
verification list with results, and the **screenshots** (next step). End it with the model and
harness that did the work.

## 5. Screenshots of new or changed web features

1. Pick the 3–6 most visible web changes from the upstream `feat(web…)`/`feat(client…)` subjects,
   plus any fork feature the merge had to rework visibly (sidebar rows, composer footer, picker).
2. Deploy the branch to a test slot. This is also the runtime smoke test:
   `node scripts/test-deploy.ts --pr <pr-url> --note "upstream sync $D" --comment`.
   It prints a pairing URL for `https://t3-test-<port>.gordonlabs.dev`.
3. Drive it with Playwright from the toolkit in `~/projects/meta/visual-testing` (read
   `~/.claude/playwright.md`). Write a scratchpad `.mjs` that opens the pairing URL first, which
   logs that browser context in, then visits each screen and takes a screenshot. Use the desktop
   size (1440×900), plus the `tesla-driving` preset (773×601, dpr 1.53) for anything in the
   sidebar, composer or header. Look at every image before using it. A broken screen is a bug to
   fix, not a screenshot to post.
4. Upload them as a prerelease, the fork's evidence convention, and embed them in the PR body
   with `gh pr edit --body-file`:
   ```bash
   gh release create evidence-upstream-sync-$D -R DanielGGordon/t3code --prerelease \
     --title "Evidence: upstream sync $D" --notes "Screenshots for <pr-url>" shots/*.png
   # ![Alt](https://github.com/DanielGGordon/t3code/releases/download/evidence-upstream-sync-$D/<file>.png)
   ```
   Never commit these screenshots to the repo (only README feature images live in `docs/images/`).
5. Tear the slot down: `node scripts/test-teardown.ts` (see `docs/test-deployments.md`).

## 6. Merge (merge commit, never squash)

```bash
gh pr merge <pr> -R DanielGGordon/t3code --merge --delete-branch=false
git fetch -q origin && test "$(git merge-base origin/main upstream/main)" = "$(git rev-parse upstream/main)"
```

Squash-merging or rebase-merging a sync PR drops upstream as an ancestor and makes the next sync
several times harder (see AGENTS.md "Upstream sync PRs: NEVER squash-merge"). If the assertion
fails, repair the merge as AGENTS.md describes before doing anything else.

## 7. Redeploy prod

Run the `redeploy` skill's script in the background (`run_in_background`). It waits for every
other thread to be idle for 2 minutes, which at 2am is normally immediate. Pass this thread's id
so it does not wait on itself:

```bash
bash .agents/skills/redeploy/redeploy.sh --ignore-thread "$T3CODE_THREAD_ID"
```

Follow the `redeploy` skill for everything else: never `--interrupt-running`, never restart
`t3code.service` by hand. This thread is disconnected when the service restarts. That is
expected; the deploy finishes on its own. When the session comes back, read
`/tmp/t3-redeploy-status.log` and confirm `loopback-3773=200` and `served-commit` = the merge.

Then clean up: `git worktree remove "$WT"` (the branch stays on GitHub), and end with the TL;DR:
PR link, merged, live or not, and anything Dan should look at.

## Hard stops (open the PR, do not merge, do not deploy)

- A migration can't be put on the offset scheme cleanly, or the rehearsal on the prod copy
  fails.
- The server or web typecheck fails on fork code, or tests the merge broke are still failing
  after a real attempt to fix them.
- The test slot does not start, or the app doesn't load in it.
- Telemetry would turn on by default.

In that case, leave the PR open with a **Blocked** section at the top of its body naming the
problem, keep the worktree, and send Dan a T3 notification or end the thread with the TL;DR
saying what needs him.
