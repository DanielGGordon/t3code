# Claude

Choose **Set up** on Welcome or **Settings → Providers → Claude Code**. Choose **Claude subscription** or **Anthropic Console** and sign in at claude.ai. For a remote host paste the returned code into T3 Code. Alternatively run `claude auth login` there.

## Multiple accounts and presets

Isolate separate Claude accounts or router presets with distinct `CLAUDE_CONFIG_DIR` directories:

```bash
mkdir -p ~/.claude_personal
CLAUDE_CONFIG_DIR=~/.claude_personal claude auth login
```

Add a second Claude instance with **Add provider** in **Settings → Providers**, pointing **Config folder** to `~/.claude_personal` (leave empty for the default directory). Always use `CLAUDE_CONFIG_DIR` rather than `HOME` so system keychain paths stay intact.

- Existing threads can switch between Claude instances. The Claude session resumes when both instances use the same config directory or link to the same `projects` folder. Otherwise a new session starts with the thread's history handed over.
- Put API keys and endpoint overrides in **Environment variables** (not **Launch arguments**).
- Paths in `--settings` and `--append-system-prompt-file` expand `~` to the server's home directory; other relative paths resolve from the thread's workspace.

## Compact long conversations

Send `/compact` or set **Auto-compact after** on the instance. For threads over 200k tokens use **Settings → Providers → Advanced → Compact idle threads**. Choose **Keep** at send time for full history, or **Never** to disable idle and scheduled compaction. **Settings → Labs → Background compaction** can use tokens even for unused summaries. Set `"precomputeCompactionEnabled": false` in Claude settings to skip them.

## Prompt cache reminders

Claude keeps a conversation's prompt cache for an hour after its last turn. After
that, the next message re-reads the whole context without the cache, which is slower
and uses more of your limits. When an idle Claude conversation with at least 100k
tokens of context is 10 minutes from losing its cache, T3 Code shows a banner with a
link to it. The banner stays until you close it. Settled, snoozed and archived
conversations are skipped. Turn the banners off or change the size in **Settings →
General**; both apply to the device you set them on.

### Keep cache warm

The prompt-cache button is in the composer footer of a Claude chat. In the touch / car
layout, find it in the chat header. The button steps through three modes:

1. **Keep cache warm, then compact** (violet hourglass). The default when turning it on or
   clicking to resume a paused toggle. T3 Code pings while the budget lasts, then compacts
   before the last cache expires.
2. **Keep cache warm** (orange flame). Pings until the budget runs out, then pauses.
   Sending a message starts a fresh budget.
3. **Compact before the cache expires** (blue fold). Compacts once before expiry unless
   you write first.

New Claude threads you start from the web or mobile app begin in the violet mode, so you
don't have to remember to turn it on. Turn that off for new threads in
**Settings → Threads → Usage limits → Keep cache alive in new threads**; threads that
already exist keep their own setting.

Click once more to turn it off. Hover over the button or press and hold it on mobile to
see when the cache expires and what happens next.

Each ping goes out about five minutes before expiry, asks Claude to reply "ok", and
starts a fresh hour. Change the budget in **Settings → Threads → Usage limits → Cache keep-alive pings**
on the environment that runs the thread. The default is 8 pings in a row without a message
from you. If you set the budget below the number of pings already sent, the next sweep
pauses keep-warm or compacts in the violet mode once the thread is idle and the cache is
still live. Each ping reads the cached context and uses some of your limits.

Pings and compactions run with the client closed. They wait for an idle thread with a live
cache and skip snoozed and archived threads, and settled subagent threads. A conversation that
is settled, by you or by its own agent when a turn ends, is still kept warm. Automatic compaction appears as a
`/compact` turn and skips threads whose last turn was already a compaction. In Alfred,
the cache-expiry alert offers a **Compact** button beside **Nudge**. Agents can
turn on the default with `enable_cache_keep_alive` in the `t3_thread_organize` tool or
choose a mode explicitly.

While a subagent heartbeat is running, the button's details show that the heartbeat
is keeping the cache warm. The heartbeat stops when the subagents finish.

Subagent threads started with `delegate_task` are kept warm (without compacting) while their
parent agent is, and never raise cache-expiry notices. Setting the button on a subagent thread
yourself overrides this.

## Skills and MCP sign-in

Use `$` for skills from `<CLAUDE_CONFIG_DIR>/skills`, project `.claude/skills` or plugins. The config directory wins name conflicts. Send `disable-model-invocation` skills one per message. Claude expands only the last skill you mention.

For connectors added on claude.ai, sign in on claude.ai. For MCP servers in **Settings → Tools**, choose **Sign in**, approve in the browser and paste the redirect into **Finish sign-in**.

## Claude in Chrome

Install [Claude in Chrome](https://code.claude.com/docs/en/chrome) on the host and sign in to the same direct Anthropic account. New sessions can use your signed-in browser. API keys, setup tokens, Bedrock, Vertex, WSL and some organizations don't support it.

If detection fails add `--chrome` to **Launch arguments**. To disable, replace it with `--no-chrome` and restart the session. **Agent browser access** only controls automatic enablement.

## OpenRouter and local routers

Create a separate Claude instance with its own config directory (e.g. `~/.claude_openrouter`, after running `/logout` if it had a cached Anthropic login) and set **Environment variables**:

| Variable               | Value                                    |
| ---------------------- | ---------------------------------------- |
| `ANTHROPIC_BASE_URL`   | `https://openrouter.ai/api`              |
| `ANTHROPIC_AUTH_TOKEN` | Your OpenRouter API key (mark Sensitive) |
| `ANTHROPIC_API_KEY`    | Explicitly empty                         |

Add unlisted OpenRouter models via **Add custom model** in the instance settings. See the [OpenRouter Claude Code guide](https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration) or [Claude Code Router](https://github.com/musistudio/claude-code-router) for local router setup.

**CLIProxyAPI**: To keep Claude's prompt cache working through a [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) hub:

1. Add `t3-code` to `upstream.claude.header-defaults.native-entrypoints` in the hub's config. Without it, the hub rewrites T3 Code's requests, and a thread can write most of its conversation to the cache again.
2. Then add `ENABLE_PROMPT_CACHING_1H=1` to the Claude instance's **Environment variables**. Without it, the cache lasts 5 minutes instead of 1 hour.
