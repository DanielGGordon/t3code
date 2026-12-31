# Local Test-Deployment Standard

When you finish a feature or bugfix on a `t3code/*` branch in a worktree, open a PR, deploy the branch to a disposable **local test instance** to verify it, then merge the PR yourself unless there is a question only Dan can answer. Prod is redeployed only by Dan (`/redeploy`), never by an agent.

This is the full reference. `AGENTS.md` carries only a short pointer to this file.

## Hard rules (never violate)

1. **Never deploy a worktree branch to prod.** Prod = unit `t3code.service`, loopback `3773`, external `7443`, dir `/home/dgordon/projects/meta/t3code-v2`, userdata `/home/dgordon/.t3/userdata`. The scripts refuse these values (`assertNotProd`); do not work around the guard.
2. **Never restart `t3code.service` without explicit user approval in this conversation.** Restarting it can kill the very session you are running in.
3. **Always claim a port through the registry** (`~/.t3-test-deploy/`). Never bind a port by hand. Never pass `--host 0.0.0.0`; test instances bind `127.0.0.1` and are fronted by Caddy.
4. **Teardown** after the PR is merged, or when the branch is abandoned. Slots of merged or closed PRs are also released automatically (see [Automatic release](#automatic-release-of-merged-or-closed-slots)), but never evict a live instance whose PR is still open without asking.
5. **Always post the test-deployment link as a PR comment** once the branch is deployed (see below). The user must be able to jump from the PR straight into the running instance.

## The pool (10 fixed slots)

Each slot has an external port number (it names the slot, the unit `t3-test-<port>.service` and the claim file) plus one loopback port that `t3 serve` binds on `127.0.0.1`. Conversion: `loopback = external - 3670`. The test URL is the slot's **own hostname**, `https://t3-test-<port>.gordonlabs.dev`, served by the `caddy-t3-trusted` Caddy on `:443` with a Let's Encrypt cert (the wildcard `*.gordonlabs.dev` DNS record already points at the box, so no DNS change per slot). One domain is one allowance in a phone content filter; ten ports were ten.

| slot | external port | loopback (t3 serve) | test URL                            | legacy URL (fallback)    |
| ---- | ------------- | ------------------- | ----------------------------------- | ------------------------ |
| 0    | 7444          | 3774                | https://t3-test-7444.gordonlabs.dev | https://<SERVER_IP>:7444 |
| 1    | 7445          | 3775                | https://t3-test-7445.gordonlabs.dev | https://<SERVER_IP>:7445 |
| …    | …             | …                   | …                                   | …                        |
| 9    | 7453          | 3783                | https://t3-test-7453.gordonlabs.dev | https://<SERVER_IP>:7453 |

- **Override the URL** with `T3_TEST_DEPLOY_URL_TEMPLATE` (`{port}` is replaced by the external port), e.g. `T3_TEST_DEPLOY_URL_TEMPLATE='https://{port}.example.test'`. `scripts/test-deploy-caddy.ts` follows the same template.
- **Legacy fallback:** the original bare-IP sites `https://<SERVER_IP>:<port>` (main `caddy`, pinned self-signed cert) still exist. When `T3_TEST_DEPLOY_HOST` is set, `test-deploy` probes the hostname first and falls back to the legacy URL only if the hostname does not answer; the pairing link is minted for whichever answered. Without `T3_TEST_DEPLOY_HOST` there is no fallback (the repo never hardcodes the IP).
- Pairing is per origin: a link minted for the hostname logs you in on the hostname only, and vice versa.

**Hard-forbidden values (asserted in every script):** external `7443`, loopback `3773`, unit `t3code.service`.

## Do this when a feature is done

```bash
# from the feature worktree root, on a t3code/* branch:
vp check && vp run typecheck && vp test        # must be green first
git push -u origin t3code/<slug>
gh pr create --repo DanielGGordon/t3code --base main --head t3code/<slug> --fill
# --comment posts the mandatory test-link PR comment for you (gh must be authed):
node scripts/test-deploy.ts --pr <pr-url> --note "<short description>" --comment
```

`test-deploy` claims a free slot from the pool of 10 (external `7444–7453` ⇄ loopback `3774–3783`), seeds an isolated `--base-dir` (secrets + settings copied, fresh DB), builds `@t3tools/web` and the bundled server, starts a `t3-test-<port>.service` transient user unit on loopback, mints a `--ttl 1h` pairing link, posts the test link to the PR (with `--comment`), and prints the handoff message below.

If the branch already holds a slot (a redeploy after review fixes), `test-deploy` **reuses that slot and its persisted base-dir** — same port, same URL, rebuild + restart in place, session preserved, **no re-pair**. It never consumes a second slot for the same branch.

### What a slot runs

The same bundled server build prod runs once its unit is switched (see the `redeploy` skill): `scripts/server-bundle.ts` packs `apps/server` into a fresh `apps/server/.deploy-bundles/<UTC stamp>-<sha>/` in the worktree, with its own copy of `apps/web/dist` as `client/`, smoke-checks it, and points the slot's link `.deploy-bundles/slot-<port>` at it; the unit runs `.deploy-bundles/slot-<port>/bin.mjs`. The build must live in the worktree: the bundle loads node-pty and the other external packages from `apps/server/node_modules`. Once the new instance serves, builds no link points at are deleted; `test-teardown` removes the slot's link and build. The directory ignores itself, so it never shows in `git status`.

`--from-source` runs `apps/server/src/bin.ts` instead (the old behaviour), for when the bundle itself is what you are debugging. The pairing CLI (`test-status --pair`) always runs from source; it talks to either through the slot's base-dir.

Packing peaks at about 3.5 GB of memory for a few seconds (on top of the web build), and a build is ~360 MB on disk. Concurrent test deploys build in their own worktrees and do not share any build state, so they need no lock; on this box (125 GB RAM) a few at once is fine, but a small host should not run several deploys at the same time.

## Post the test link to the PR (mandatory)

After the branch is deployed, a comment containing the clickable test-deployment URL (and how to re-mint the pairing link) **must** be posted on the PR. Pass `--comment` to `test-deploy` to do this automatically; if you did not (or `gh` was not authenticated), `test-deploy` prints a ready-to-run `gh pr comment …` command in its handoff — run it.

The comment body (rendered on the PR) reads:

> ## Test deployment
>
> **[Open the test instance](https://t3-test-<port>.gordonlabs.dev/pair#token=…)** — https://t3-test-&lt;port&gt;.gordonlabs.dev/pair#token=…
>
> That link pairs you and logs you in on this test instance for 30 days. It is single-use and expires in ~1h. To mint a fresh pairing link: `node scripts/test-status.ts --pair <port>`

In degraded mode (neither the hostname nor the legacy URL reachable) the comment instead contains the SSH-tunnel instructions and the `--base-url` re-mint command. Never skip this step: the PR must always carry a live path into the running instance.

## The handoff message (say exactly this, with the real URLs filled in)

> Done: `<one line>`. PR `<pr-url>` is merged; it was verified on `<test-url>`. Prod is not redeployed — run `/redeploy` when you want it live.

`<test-url>` is the full `https://t3-test-<port>.gordonlabs.dev/pair#token=…` link `test-deploy` printed. Pairing tokens last ~1 hour; after that (or after a purge), re-mint with `node scripts/test-status.ts --pair <port>`. Once the user pairs, they stay logged in on that slot's URL for 30 days — redeploying the same branch to the same slot keeps them paired.

## Other commands

```bash
node scripts/test-status.ts                 # who owns which slot; alive/stale/free
node scripts/test-status.ts --json          # same, machine-readable
node scripts/test-status.ts --pair <port>   # fresh pairing link for a slot
node scripts/test-status.ts --pair <port> --base-url http://127.0.0.1:8080  # tunnel origin
node scripts/test-status.ts --set-pr <url> --port <port>   # backfill the PR url on a claim
node scripts/test-teardown.ts --port <port> [--purge] [--remove-worktree]
node scripts/test-teardown.ts --branch t3code/<slug>       # resolve port from claim by branch
node scripts/test-reap.ts --dry-run         # which slots the hourly reaper would release
```

## The registry (`~/.t3-test-deploy/`)

Central source of truth, a sibling of prod's `~/.t3/` so it never collides with `~/.t3/userdata`. Overridable via `T3_TEST_DEPLOY_HOME` (used by the scripts' own tests against a throwaway path). Every script bootstraps it on first use.

```
~/.t3-test-deploy/
├── claims/                 # one JSON file per CLAIMED external port (e.g. 7444.json)
├── base-dirs/              # isolated --base-dir per slot (persists across redeploys)
│   └── 7444/userdata/...
├── logs/                   # per-slot stdout/stderr mirror (journal is primary)
├── seed-template           # symlink -> the active curated template version (atomic swap)
├── seed-versions/          # real curated template builds (<builtAt>/), newest 2 retained
├── .lock/                  # mkdir lock, present only during a stale-reclaim scan
├── .seed-refresh.lock/     # mkdir lock, present only during a curated template build
└── caddy-bootstrapped      # marker file (touch after the one-time Caddy bootstrap)
```

**Claiming is atomic.** A claim is an exclusive create (`O_CREAT | O_EXCL`) of `claims/<externalPort>.json`. Two agents racing for the same free port: the kernel guarantees exactly one wins; the loser advances to the next slot. No lock on the fast path.

**Staleness.** A claim is stale (reclaimable) only when its unit is not `active` **and** nothing is listening on its loopback port. `test-status` labels each slot `alive` / `stale` / `free`. A reboot leaves claims on disk but kills the transient units, so those slots show `stale` and are auto-reclaimable; base-dirs survive, so a redeploy re-pairs cleanly. Reclaiming a stale slot when the pool is full is serialized by the `mkdir` lock so two agents can't reclaim the same slot.

**Base-dir seeding** (`--seed`, default `curated`):

- `curated` (default): a small, safe copy of prod — ~3 projects with a few conversations each, every project name and thread title prefixed `COPYOF ` (e.g. "COPYOF t3code"). No prod sessions, pairing tokens, or provider resume state come along. Requires a template (build it with `test-seed-refresh`, below). If no template exists, deploys fall back to `minimal` and tell you to build one.
- `minimal`: copy `settings.json`, `keybindings.json`, and `secrets/` from prod userdata; start with a fresh empty DB and a fresh `environment-id` (the server generates them). Keeps the test surface clean and avoids importing prod threads/projects.
- `copy`: full clone of prod userdata (escape hatch, non-default, carries live data).
- `empty`: nothing copied (escape hatch, non-default).

Base-dirs persist across redeploys of the same slot, so the user's paired 30-day session survives a review-fix redeploy. Teardown **keeps** the base-dir by default; `--purge` drops it (use when the branch is abandoned/merged).

## Seeding a test instance

Every test deploy gets an isolated `--base-dir`. Choose what data it starts from with `--seed`:

- `curated` (default) — a small, safe copy of prod: ~3 projects with a few
  conversations each, every project name and thread title prefixed `COPYOF `
  (e.g. "COPYOF t3code"). No prod sessions, pairing tokens, or provider
  resume state come along. Requires a template (see below).
- `minimal` — settings + keybindings + secrets, empty DB.
- `copy` — full clone of prod userdata. Escape hatch; carries live data. Rare.
- `empty` — nothing.

### Build / refresh the curated template

    node scripts/test-seed-refresh.ts            # 3 projects, 4 threads each
    node scripts/test-seed-refresh.ts --projects 3 --threads 5

Reads prod **read-only** (WAL-safe online backup), prunes to the most recently
active projects/threads, prefixes titles with `COPYOF `, strips auth sessions,
pairing links, and all provider resume state, and **redirects every workspace to
an inert sandbox** (`~/.t3-test-deploy/curated-sandbox`) so a copied thread can
never spawn a coding agent against the user's real repos, then publishes
atomically to `~/.t3-test-deploy/seed-template`. Rerun any time to rebuild from
current prod. The `COPYOF ` marker and the sandbox redirect are written to both
the projection rows and the source events, so they survive even if the test
worktree rebuilds projections.

Optional size knobs (off by default): `--prefer-imported` biases the thread pick
toward small `claude-import-*` chats; `--max-events-per-thread K` drops threads
whose event count exceeds `K` (a live coding thread is 5-10× an imported chat).

**Orchestration v2.** After the v2 cutover prod writes `statev2.sqlite`, and
`state.sqlite` is a frozen pre-cutover snapshot. The refresh reads `statev2.sqlite`
whenever it exists and only falls back to `state.sqlite` before the cutover. The
prune is still authored for the v1 schema only, so on a v2 prod it **refuses**
rather than publish a stale or unsanitized seed. Until a v2 prune exists, deploy
with `--seed minimal` (or `--seed copy`). It also refuses whenever prod's schema
is newer than `PRUNE_SCHEMA_VERSION` (35), which v1 prod already passed. An existing
v1-era template still works: a v2 test server seeds its own `statev2.sqlite` from
the template's `state.sqlite` on first boot. The data is just as old as the template.
`--seed copy` clones the whole userdata dir, so `statev2.sqlite` comes along.

Deploy prints the template's age and schema at each run. It never auto-refreshes
— rebuild it yourself when prod has changed or the DB schema has moved. If no
template exists, deploys fall back to `minimal` and tell you to build one.

Never modifies prod. The template is the only thing that touches prod data, and
only for reading. The build snapshots prod with a read-only online backup and
does every DELETE/UPDATE/VACUUM on the copy; it publishes via an atomic symlink
swap and retains the newest two builds under `~/.t3-test-deploy/seed-versions/`.

## Pairing UX

The one-time token is single-use and short-lived; `test-deploy` mints it with `--ttl 1h`. The URL is `<baseUrl>/pair#token=<credential>`; consuming it mints a **30-day per-origin bearer session**. Because each slot is a distinct origin (its own hostname), the user pairs **once per slot**. If the token expires before they click (or after a `--purge` teardown), re-mint:

```bash
node scripts/test-status.ts --pair <port>
```

**Degraded mode** (no external URL reachable — Caddy not bootstrapped, or the slot's site missing): the instance still runs on loopback. The handoff and PR comment give an SSH tunnel plus a re-mint bound to the tunnel origin:

```bash
ssh -L 8080:127.0.0.1:<loopbackPort> dgordon@<SERVER_IP>
# then, inside that SSH session (on <SERVER_IP>), mint a link for the tunnel origin:
node scripts/test-status.ts --pair <port> --base-url http://127.0.0.1:8080
# open the printed http://127.0.0.1:8080/pair#token=... in your local browser
```

## If the port pool is exhausted

All 10 slots claimed → run `node scripts/test-status.ts`, reclaim any slot marked **stale** (dead unit / post-reboot): `node scripts/test-teardown.ts --port <staleport>`, then retry `test-deploy` (it auto-reclaims stale slots first). If every slot is genuinely **alive**, run `node scripts/test-reap.ts` first (it frees merged and closed PRs' slots); if all are still held by open PRs, **stop and ask the user** which test instance to tear down — never evict a live open-PR instance on your own.

## Automatic release of merged or closed slots

`scripts/test-reap.ts` walks every claim and asks GitHub (`DanielGGordon/t3code`) for its pull request: the claim's `prUrl`, else the PR whose head is the claim's branch. A slot is torn down (`test-teardown.ts --port <n> --purge`, which stops the unit by name) when its PR is **merged or closed**, or when the claim has no PR at all and its worktree directory is gone. It never touches a slot whose PR is **open**, and it leaves a slot alone when GitHub cannot be read (`gh` missing or unauthenticated). Teardown keeps the prod guards (7443, 3773, `t3code.service`). `--dry-run` only reports.

An hourly systemd user timer runs it. The unit files live in `deploy/`; install once per box:

```bash
cp deploy/t3-test-reap.service deploy/t3-test-reap.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now t3-test-reap.timer
journalctl --user -u t3-test-reap.service   # what it released
```

The service runs the script from the main checkout (`~/projects/meta/t3code`), so pull `main` there to update it.

## PR flow

- **Branch naming:** `t3code/<slug>` (existing multi-agent convention).
- **PR base:** `main` on `origin` = `DanielGGordon/t3code`.

```bash
gh pr create --repo DanielGGordon/t3code --base main --head t3code/<slug> --fill
```

- **PR body convention:**

  ```
  ## Summary
  <what changed, why>

  ## Test plan
  - Deployed to local test instance: <test-url>
  - `vp check`, `vp run typecheck`, `vp test` all green

  ## README
  <"What this fork adds" updated (screenshot?), or "no change needed" and why>

  ## Notes
  <risk / follow-ups>
  🤖 Generated with [Claude Code](https://claude.com/claude-code)
  ```

Until `test-deploy` can open the PR for you (needs `gh` authenticated), it still works end-to-end; it just prints the exact `gh pr create …` command and stores `prUrl: null` in the claim (backfill later with `test-status --set-pr <url> --port <port>`).

## After verification: merge (agent) and redeploy (Dan)

```bash
# Agent's steps:
gh pr merge <pr> --repo DanielGGordon/t3code --squash --delete-branch
node scripts/test-teardown.ts --port <port> --purge --remove-worktree

# Dan's /redeploy does the rest; agents stop here
# (the redeploy skill: sync the prod checkout, build, wait for idle, restart t3code.service)
```

`/redeploy` is Dan's: it syncs the prod checkout, builds, waits for every thread to be idle and restarts `t3code.service` through a detached unit. Agents never run it, never check out, build or pull in the prod checkout and never restart the unit. Once prod runs the bundle, a build carries its own web client, so web-only changes also reach users only through that restart, which Dan triggers. Restarting `t3code.service` restarts the host process context of any session running inside it and interrupts that session.

## First-time setup (once per box, needs the user)

External URLs require a one-time, user-approved privileged step (the single sanctioned prod-Caddy change), plus a user-local `gh`.

### 1. Caddy bootstrap (external exposure)

**Done on this box** (hostnames since 2026-10-13, bare-IP ports since 2026-07-09; the `caddy-bootstrapped` marker is set). Redo it only on a new box.

`scripts/test-deploy-caddy.ts` prints the pool's Caddy config; it only prints. By default it prints ten hostname sites (`t3-test-7444.gordonlabs.dev` → `127.0.0.1:3774` … `t3-test-7453.gordonlabs.dev` → `127.0.0.1:3783`, following `T3_TEST_DEPLOY_URL_TEMPLATE`) between `# --- BEGIN t3-test-pool-hosts` / `# --- END t3-test-pool-hosts ---` markers. They belong in the **`caddy-t3-trusted`** instance (`/etc/caddy/t3-trusted.Caddyfile`, `:443`, Let's Encrypt), which has no `tls` lines: Caddy obtains one cert per hostname on start. That instance runs `admin off`, so a change is validate → restart → probe the existing sites → restore the backup on failure, under the shared lock:

```bash
# 1. Preview
node scripts/test-deploy-caddy.ts

# 2. Under the shared lock: back up, splice the marked block in (above the
#    `# --- BEGIN factory-clients` block; replace an existing marked block in place),
#    validate as the caddy user, restart, probe.
exec 9</etc/caddy/t3-trusted.Caddyfile.lock && flock 9
sudo cp -p /etc/caddy/t3-trusted.Caddyfile /etc/caddy/t3-trusted.Caddyfile.bak.$(date +%s)
#    ... edit ...
sudo -u caddy caddy validate --adapter caddyfile --config /etc/caddy/t3-trusted.Caddyfile
sudo systemctl restart caddy-t3-trusted          # not reload: admin is off
curl -s -o /dev/null -w '%{http_code}\n' https://gordonlabs.dev/      # must not be 000/5xx
curl -s -o /dev/null -w '%{http_code}\n' https://t3.gordonlabs.dev/   # must not be 000/5xx
#    (on failure: copy the backup back and restart again)

# 3. Each slot answers once its cert is issued (502 while the slot is idle):
curl -s -o /dev/null -w '%{http_code}\n' https://t3-test-7444.gordonlabs.dev/

# 4. Mark the framework as externally-enabled
touch ~/.t3-test-deploy/caddy-bootstrapped
```

`--legacy-ip` prints the original bare-IP sites (`https://<SERVER_IP>:7444` … `:7453`, `T3_TEST_DEPLOY_HOST` required) for the main `caddy` instance on the pinned self-signed cert `/etc/caddy/dancode-server.crt`. They are appended at the end of `/etc/caddy/Caddyfile` and need inbound `7444–7453` open in the host and cloud firewalls; the hostnames need only `443`. They stay until nothing uses them, then become 308 redirects to the hostnames or are removed.

> **Marker semantics:** `probeExternal` curls the slot's URLs _from the box_, so it
> only proves local Caddy is answering — not that the outside world can reach
> it. The `caddy-bootstrapped` marker is an operator assertion that the URLs are
> genuinely reachable from outside (for the hostnames: public DNS and port 443).
> Check one from off the box before creating the marker.

Until this is done, `test-deploy` runs in **degraded mode** and hands off SSH-tunnel instructions instead of an `https://…` URL.

### 2. `gh` install + auth (user-local, no sudo)

```bash
GH_VER=$(curl -s https://api.github.com/repos/cli/cli/releases/latest | grep -oP '"tag_name": "v\K[^"]+')
cd /tmp && curl -fsSL -o gh.tgz \
  "https://github.com/cli/cli/releases/download/v${GH_VER}/gh_${GH_VER}_linux_amd64.tar.gz"
tar xzf gh.tgz && install -m755 "gh_${GH_VER}_linux_amd64/bin/gh" ~/.local/bin/gh
gh --version
gh auth login   # GitHub.com → SSH → existing key. The agent cannot auth for you.
```

The agent **cannot** authenticate `gh` non-interactively without a secret the user supplies. Until it is authenticated, `test-deploy` works end-to-end except it cannot open the PR or post the PR comment — it prints the exact commands to run.

## Edge cases

- **Two agents claim simultaneously:** `O_EXCL` guarantees exactly one wins; the loser gets `EEXIST` and advances. No lock on the fast path.
- **Deploy fails mid-way:** everything after the claim is wrapped so a throw releases the slot (stop the half-started unit, delete the claim) — unless the slot was a same-branch redeploy already paired to the user, in which case the claim + base-dir are kept so a retry re-pairs cleanly.
- **Box reboot:** transient units are gone; claims persist and show `stale`; auto-reclaimable. Base-dirs survive.
- **Registry corrupted/missing:** scripts re-bootstrap the tree. A claim file that fails to parse is treated as stale **only if its (filename-derived) unit is dead**; if the unit is live, the script warns and skips it — never silently deletes a claim whose unit is live.

## Non-goals

- No rewrites of prod Caddy config beyond the pool's own blocks (the marked `t3-test-pool-hosts` block in `t3-trusted.Caddyfile`, the legacy `7444–7453` blocks in `Caddyfile`). No touching any other site.
- Agents merge their own PRs once verified, unless there is a question only Dan can answer.
- No prod restarts by agents; only Dan's `/redeploy` restarts prod.
- No `--host 0.0.0.0` / direct internet binding for test instances (loopback + Caddy only).
- No modification of prod's `~/.t3/userdata` — test data lives entirely under `~/.t3-test-deploy/`.
