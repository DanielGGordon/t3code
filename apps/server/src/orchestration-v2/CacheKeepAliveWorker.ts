import {
  CACHE_KEEP_ALIVE_MESSAGE_ID_PREFIX,
  CACHE_KEEP_ALIVE_NUDGE_TEXT,
  cacheKeepAliveState,
  type CacheKeepAliveThread,
} from "@t3tools/shared/cacheKeepAlive";
import { CommandId, MessageId, type RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  IDLE_COMPACTION_TEXT,
  type OrchestrationV2Command,
} from "@t3tools/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

/** The ping window is five minutes wide, so a sweep every 30 s is plenty. */
const SWEEP_INTERVAL_MS = 30_000;
/**
 * Pings per idle period: the first plus up to two retries after an infrastructure failure, each with
 * its own command id (a failed command's receipt is permanent). An orchestrator guard refusal is final
 * and guarantees one ping per idle period.
 */
const MAX_ATTEMPTS = 3;

const isDispatchError = Schema.is(Orchestrator.OrchestratorDispatchError);

type CacheKeepAliveCommand = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;

/**
 * Fork: the keep-alive ping, or the compaction that replaces it in the
 * toggle's compact modes, for a thread that is due one, else null. The command
 * and message ids name the executed run being kept warm and the attempt, so
 * repeated sweeps of one idle period never send the same attempt twice.
 */
export function cacheKeepAliveCommand(
  thread: CacheKeepAliveThread & { readonly id: ThreadId },
  nowMs: number,
  maxPings: number,
  attempt = 1,
  parent: CacheKeepAliveThread | null = null,
): CacheKeepAliveCommand | null {
  const state = cacheKeepAliveState({ thread, nowMs, maxPings, parent });
  if (state.kind !== "due" && state.kind !== "compact-due") return null;
  const compact = state.kind === "compact-due";
  const identity = `${compact ? "compact:" : ""}${thread.id}:${state.runId}:${attempt}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`cache-keep-alive:${identity}`),
    messageId: MessageId.make(`${CACHE_KEEP_ALIVE_MESSAGE_ID_PREFIX}${identity}`),
    threadId: thread.id,
    cacheKeepAliveOfRunId: state.runId,
    ...(compact
      ? { cacheKeepAliveAction: "compact" as const, idleCompaction: "beforeCacheExpires" as const }
      : {}),
    text: compact ? IDLE_COMPACTION_TEXT : CACHE_KEEP_ALIVE_NUDGE_TEXT,
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "system",
    creationSource: "server",
  };
}

/** Each thread's ping (or compaction) for its current idle period. */
interface PingAttempts {
  readonly runId: RunId;
  readonly action: CacheKeepAliveCommand["cacheKeepAliveAction"];
  readonly attempts: number;
  /** Accepted, or refused by the guard: nothing more to send this period. */
  readonly settled: boolean;
}

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const nextSweepAtMs = yield* Ref.make(0);
  const pings = yield* Ref.make(new Map<ThreadId, PingAttempts>());
  const record = (threadId: ThreadId, entry: PingAttempts) =>
    Ref.update(pings, (current) => new Map(current).set(threadId, entry));
  return Effect.fn("CacheKeepAliveWorker.sweep")(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    if (nowMs < (yield* Ref.get(nextSweepAtMs))) return;
    yield* Ref.set(nextSweepAtMs, nowMs + SWEEP_INTERVAL_MS);
    const { cacheKeepAliveMaxPings } = yield* serverSettings.getSettings;
    const threadIds = yield* projections.getCacheKeepAliveCandidates(now);
    yield* Ref.update(pings, (current) => {
      const live = new Set(threadIds);
      return new Map([...current].filter(([threadId]) => live.has(threadId)));
    });
    const parents = new Map<ThreadId, CacheKeepAliveThread | null>();
    const parentShell = Effect.fn("CacheKeepAliveWorker.parentShell")(function* (id: ThreadId) {
      if (!parents.has(id)) parents.set(id, yield* projections.getThreadShell(id));
      return parents.get(id) ?? null;
    });
    for (const threadId of threadIds) {
      yield* Effect.gen(function* () {
        const shell = yield* projections.getThreadShell(threadId);
        if (shell === null) return;
        const parentId =
          shell.lineage.relationshipToParent === "subagent" ? shell.lineage.parentThreadId : null;
        const parent = parentId === null ? null : yield* parentShell(parentId);
        const firstTry = cacheKeepAliveCommand(shell, nowMs, cacheKeepAliveMaxPings, 1, parent);
        if (firstTry === null) return;
        const runId = firstTry.cacheKeepAliveOfRunId!;
        const action = firstTry.cacheKeepAliveAction;
        const known = (yield* Ref.get(pings)).get(threadId);
        const previous = known?.runId === runId && known.action === action ? known : undefined;
        if (previous !== undefined && (previous.settled || previous.attempts >= MAX_ATTEMPTS)) {
          return;
        }
        const attempt = (previous?.attempts ?? 0) + 1;
        const command =
          attempt === 1
            ? firstTry
            : cacheKeepAliveCommand(shell, nowMs, cacheKeepAliveMaxPings, attempt, parent)!;
        yield* threads.dispatch(command).pipe(
          Effect.andThen(record(threadId, { runId, action, attempts: attempt, settled: true })),
          Effect.catchCause((cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause);
            const error = Cause.squash(cause);
            const refused =
              isDispatchError(error) &&
              Orchestrator.isOrchestratorCacheKeepAliveRefusal(error.cause);
            return record(threadId, { runId, action, attempts: attempt, settled: refused }).pipe(
              Effect.andThen(
                refused
                  ? Effect.logDebug("orchestration-v2.cache-keep-alive.refused", { threadId })
                  : Effect.logWarning("orchestration-v2.cache-keep-alive.dispatch-failed", {
                      threadId,
                      attempt,
                      willRetry: attempt < MAX_ATTEMPTS,
                      cause,
                    }),
              ),
            );
          }),
        );
      }).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("orchestration-v2.cache-keep-alive.sweep-failed", {
              threadId,
              cause,
            }),
        ),
      );
    }
  });
});

// Due pings are derived from persisted runs and the thread's toggle, so a
// restart needs no timer restoration and no connected client.
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("cache-keep-alive", sweep());
  }),
);
