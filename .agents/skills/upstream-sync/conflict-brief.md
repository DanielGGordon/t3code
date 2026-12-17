# Shared brief: resolving an upstream merge in the T3 Code fork

Fill in `<WORKTREE>`, `<BRANCH>`, `<BASE>` (the previous sync's upstream sha, `git merge-base
origin/main upstream/main` before the merge) and `<N>` before handing this to subagents.

Worktree: `<WORKTREE>` (branch `<BRANCH>`). This is the fork DanielGGordon/t3code. A
`git merge --no-ff --no-commit upstream/main` is IN PROGRESS (upstream = pingdotgg/t3code, `<N>`
new commits since the last sync base `<BASE>`). `node_modules` is installed.

Goal: resolve the conflicted files assigned to you so that BOTH sides survive: every upstream
change comes in, and every fork-only feature or behaviour is kept, re-expressed on top of
upstream's new shape when upstream refactored the code around it. Only the web client and the
server matter; nobody tests mobile or the Windows desktop app.

How to see each side of a conflicted file:

- `git show :1:<path>` = merge base, `:2:<path>` = fork (ours, HEAD), `:3:<path>` = upstream.
- Fork commits touching it since the last sync: `git log --oneline <BASE>..HEAD -- <path>`.
  Older fork features are visible as `git diff <BASE> HEAD -- <path>`.
- Upstream commits: `git log --oneline <BASE>..upstream/main -- <path>`.
- `UPSTREAM_DIVERGENCE.md` at the repo root lists the fork's standing divergences and how earlier
  syncs resolved recurring conflicts (keep-alive, notices, chords, telemetry opt-in, migration
  offset, and so on). Read "Standing policy" and the two newest entries before you start.

Rules:

- Edit only the files assigned to you, plus non-conflicted files you must touch so your resolution
  compiles, when no other agent owns them (list those in your report). Other agents are resolving
  other files in this same worktree at the same time.
- Never run `git commit`, `git merge --abort`, `git checkout .`, `git reset`, `git stash`,
  `git clean`, or `git checkout --ours/--theirs` on paths outside your list. When a file is
  resolved, `git add <that file>`; if `index.lock` exists, wait a few seconds and retry, then check
  with `git status --porcelain <file>` that it no longer shows `UU`.
- Upstream deleted a file the fork modified (`UD`): take the deletion (`git rm <path>`) unless the
  fork's change tests or implements a fork-only feature. Then port it to wherever upstream moved
  that code or coverage (a story under `apps/server/stories`, `packages/client-runtime/stories`,
  a moved testkit), or report it.
- No conflict markers may remain (`grep -n '^<<<<<<<\|^=======$\|^>>>>>>>' <files>`).
- Do not start dev servers. Do not run repo-wide checks.
- When done, typecheck the affected package(s) with `cd <pkg> && npx effect-tsgo tsrs --noEmit -p tsconfig.json`.
  Errors in files another agent still owns are expected; fix the ones your files cause. Run the
  focused tests next to what you resolved: `cd <pkg> && npx vp test run <files>`.
- Report back concisely, under about 60 lines: what fork behaviour you kept and how (one line per
  interesting file), any fork feature you could NOT preserve and why, typecheck and test results,
  every file outside your list you touched, and anything a reviewer must double-check. Product
  choices between the fork's behaviour and upstream's go in the report as a recommendation; do
  not stop to ask.
