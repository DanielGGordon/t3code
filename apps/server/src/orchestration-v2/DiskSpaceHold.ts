import type { OrchestrationV2QueueHoldReason } from "@t3tools/contracts/orchestrationV2";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as HostResources from "../resourceTelemetry/HostResources.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const GB = 1_000_000_000;

export interface DiskHoldThresholds {
  /** 0 turns the hold off. */
  readonly holdBelowBytes: number;
  readonly resumeAtBytes: number;
}

/**
 * A hold starts below `holdBelowBytes` and ends only at `resumeAtBytes`, so space hovering around
 * one threshold does not start and stop runs. An unreadable volume keeps the current state.
 */
export function nextDiskHold(
  previous: OrchestrationV2QueueHoldReason | null,
  availableBytes: number | null,
  thresholds: DiskHoldThresholds,
): OrchestrationV2QueueHoldReason | null {
  if (thresholds.holdBelowBytes <= 0) return null;
  if (availableBytes === null) return previous;
  const resumeAtBytes = Math.max(thresholds.resumeAtBytes, thresholds.holdBelowBytes);
  const holding =
    previous === null ? availableBytes < thresholds.holdBelowBytes : availableBytes < resumeAtBytes;
  return holding
    ? {
        type: "disk_space",
        availableBytes: Math.max(0, Math.round(availableBytes)),
        holdBelowBytes: thresholds.holdBelowBytes,
        resumeAtBytes,
      }
    : null;
}

/** New runs wait while this holds; the orchestrator reads it in command decisions, so it never touches the disk. */
export class DiskSpaceHold extends Context.Reference<{
  /** The hold in force at the last check. */
  readonly current: Effect.Effect<OrchestrationV2QueueHoldReason | null>;
  /** Reads free space and returns the hold now in force. */
  readonly check: Effect.Effect<OrchestrationV2QueueHoldReason | null>;
}>("t3/orchestration-v2/DiskSpaceHold", {
  defaultValue: () => ({ current: Effect.succeed(null), check: Effect.succeed(null) }),
}) {}

const thresholdsFromEnv = Effect.gen(function* () {
  const holdBelowGb = yield* Config.Number("T3CODE_DISK_HOLD_BELOW_GB").pipe(
    Config.withDefault(15),
  );
  const resumeAtGb = yield* Config.Number("T3CODE_DISK_RESUME_AT_GB").pipe(Config.withDefault(20));
  return {
    holdBelowBytes: Math.max(0, Math.round(holdBelowGb * GB)),
    resumeAtBytes: Math.max(0, Math.round(resumeAtGb * GB)),
  } satisfies DiskHoldThresholds;
}).pipe(Effect.orDie);

export const make = Effect.fn("DiskSpaceHold.make")(function* (
  thresholds: DiskHoldThresholds,
  /** Runs still held for disk space from before a restart: the first check needs the resume threshold. */
  heldAtStart: Effect.Effect<boolean> = Effect.succeed(false),
) {
  const hostResources = yield* HostResources.HostResources;
  const state = yield* Ref.make<OrchestrationV2QueueHoldReason | null>(
    thresholds.holdBelowBytes > 0 && (yield* heldAtStart)
      ? nextDiskHold(null, 0, thresholds)
      : null,
  );
  const check = Effect.gen(function* () {
    if (thresholds.holdBelowBytes <= 0) return null;
    const { diskFreeBytes } = yield* hostResources.read;
    const [previous, next] = yield* Ref.modify(state, (previous) => {
      const next = nextDiskHold(previous, diskFreeBytes ?? null, thresholds);
      return [[previous, next] as const, next];
    });
    if (previous === null && next !== null) {
      yield* Effect.logWarning("Low disk space: new runs wait until space returns", next);
    } else if (previous !== null && next === null) {
      yield* Effect.logInfo("Disk space returned: held runs may start", {
        availableBytes: diskFreeBytes,
      });
    }
    return next;
  }).pipe(Effect.withSpan("DiskSpaceHold.check"));
  // Startup recovery starts queued runs, so it must already see a low disk.
  yield* check;
  return { current: Ref.get(state), check };
});

export const layer = Layer.effect(
  DiskSpaceHold,
  Effect.gen(function* () {
    const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
    const heldAtStart = projectionStore.getRecoveryThreadIds("disk-held-runs").pipe(
      Effect.map((threadIds) => threadIds.length > 0),
      Effect.catch((cause) =>
        Effect.logWarning("Could not read runs held for disk space", { cause }).pipe(
          Effect.as(false),
        ),
      ),
    );
    return yield* make(yield* thresholdsFromEnv, heldAtStart);
  }),
);
