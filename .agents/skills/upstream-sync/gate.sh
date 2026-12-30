#!/usr/bin/env bash
# Decides whether a scheduled upstream-sync run should go ahead. Prints one line:
#   RUN <reason>    -> do the sync
#   SKIP <reason>   -> end the turn with that one line
# One scheduled task fires daily at 08:00 UTC: 02:00 in America/Chicago in winter, 03:00 in
# summer (the scheduler has no zone of its own). A run goes ahead only at 02:xx-03:xx Central,
# so a late catch-up after downtime does not start a sync mid-morning, every third day counted
# from ANCHOR, when upstream has new commits and no other sync PR is open. `--force` skips the
# time checks (a manual run).
set -euo pipefail

ANCHOR=2026-12-17
TZ_NAME=America/Chicago
REPO=DanielGGordon/t3code
force=0
[ "${1:-}" = "--force" ] && force=1

if [ "$force" -eq 0 ]; then
  hour=$(TZ=$TZ_NAME date +%H)
  if [ "$hour" != "02" ] && [ "$hour" != "03" ]; then
    echo "SKIP outside the 2-4am Central window (it is ${hour}:xx in $TZ_NAME)"
    exit 0
  fi
  today=$(TZ=$TZ_NAME date +%F)
  days=$(( ($(date -u -d "$today" +%s) - $(date -u -d "$ANCHOR" +%s)) / 86400 ))
  if [ $(( days % 3 )) -ne 0 ]; then
    echo "SKIP $today is not a sync day (every 3rd day from $ANCHOR; next in $(( 3 - days % 3 )) day(s))"
    exit 0
  fi
fi

git fetch -q upstream main
git fetch -q origin main
behind=$(git rev-list --count origin/main..upstream/main)
if [ "$behind" -eq 0 ]; then
  echo "SKIP upstream/main has nothing origin/main lacks"
  exit 0
fi

open=$(gh pr list -R "$REPO" --state open --search 'in:title "merge: upstream through"' --json number,url -q '.[].url' || true)
if [ -n "$open" ]; then
  echo "SKIP an upstream sync PR is still open: $open"
  exit 0
fi

echo "RUN $behind upstream commits to merge ($(git log -1 --format='%h %cs' upstream/main))"
