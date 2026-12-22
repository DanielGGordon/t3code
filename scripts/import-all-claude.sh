#!/usr/bin/env bash
# Mirror the Claude Code transcripts under ~/.claude/projects into T3 (AGENTS.md, "Claude Transcript
# Import"). Run every 15 minutes by t3-claude-import.timer; extra arguments go to `t3 import sync`.
set -euo pipefail

# The timer calls this through a symlink: resolve it to find the checkout.
cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../apps/server"

# ~/.claude is the home of the default instance. With a second Claude account configured the CLI
# refuses to guess, so name it.
exec "$HOME/.local/bin/mise" exec node@24 -- node src/bin.ts import sync \
  --base-dir "${T3_BASE_DIR:-$HOME/.t3}" --instance claudeAgent "$@"
