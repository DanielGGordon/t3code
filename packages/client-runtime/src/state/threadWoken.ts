import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import type { EnvironmentThreadShell } from "./shell.ts";
import { canSnooze, threadWokeAt } from "./threadSettled.ts";

/**
 * Every listed thread whose snooze ended and that can snooze again, whether or not the user has
 * opened it since. One that waits on the user or is starting a turn is left out.
 */
export function resolveWokenThreads(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly now: string;
  readonly canTriage: (environmentId: EnvironmentId) => boolean;
}): ReadonlyArray<EnvironmentThreadShell> {
  const { now } = input;
  return input.threads.filter(
    (thread) =>
      thread.settledOverride !== "settled" &&
      threadWokeAt(thread, { now }) !== null &&
      input.canTriage(thread.environmentId) &&
      canSnooze(thread, { now }),
  );
}

/** When "Snooze all woken threads" wakes them: 9:00 local time on the next calendar day. */
export function wokenThreadsSnoozeUntil(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9).toISOString();
}
