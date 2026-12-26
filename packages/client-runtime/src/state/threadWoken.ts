import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import type { EnvironmentThreadShell } from "./shell.ts";
import { threadSelectionKey } from "./threadSelection.ts";
import { canSnooze, threadWokeAt } from "./threadSettled.ts";

export interface WokenThread {
  readonly thread: EnvironmentThreadShell;
  readonly wokeAt: string;
}

export interface WokenThreads {
  /** Can be snoozed again now. */
  readonly ready: ReadonlyArray<WokenThread>;
  /** Waits on the user or is starting a turn, so it cannot snooze. */
  readonly blocked: ReadonlyArray<WokenThread>;
}

/** Every listed thread whose snooze ended, whether or not the user has opened it since. */
export function resolveWokenThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly now: string;
  readonly canTriage: (environmentId: EnvironmentId) => boolean;
}): WokenThreads {
  const ready: WokenThread[] = [];
  const blocked: WokenThread[] = [];
  for (const thread of input.threads) {
    if (thread.snoozedUntil == null || thread.settledOverride === "settled") continue;
    const wokeAt = threadWokeAt(thread, { now: input.now });
    if (wokeAt === null || !input.canTriage(thread.environmentId)) continue;
    (canSnooze(thread, { now: input.now }) ? ready : blocked).push({ thread, wokeAt });
  }
  return { ready, blocked };
}

/**
 * The threads the user agreed to snooze that are still as the picker showed them. One that was
 * answered, snoozed elsewhere or raised something new meanwhile has a different wake, or none.
 */
export function stillWokenThreads(
  shown: ReadonlyArray<WokenThread>,
  current: WokenThreads,
): ReadonlyArray<EnvironmentThreadShell> {
  const wakes = new Map(shown.map((item) => [threadSelectionKey(item.thread), item.wokeAt]));
  return current.ready.flatMap((item) =>
    wakes.get(threadSelectionKey(item.thread)) === item.wokeAt ? [item.thread] : [],
  );
}
