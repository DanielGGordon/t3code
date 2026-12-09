import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as HostResources from "../resourceTelemetry/HostResources.ts";
import * as DiskSpaceHold from "./DiskSpaceHold.ts";
import * as DiskSpaceHoldWorker from "./DiskSpaceHoldWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";

const GB = 1_000_000_000;
const thresholds = { holdBelowBytes: 15 * GB, resumeAtBytes: 20 * GB };

describe("nextDiskHold", () => {
  it("holds below the threshold and releases only at the resume threshold", () => {
    assert.isNull(DiskSpaceHold.nextDiskHold(null, 15 * GB, thresholds));
    const hold = DiskSpaceHold.nextDiskHold(null, 12 * GB, thresholds);
    assert.deepEqual(hold, {
      type: "disk_space",
      availableBytes: 12 * GB,
      holdBelowBytes: 15 * GB,
      resumeAtBytes: 20 * GB,
    });
    assert.equal(
      DiskSpaceHold.nextDiskHold(hold, 19.9 * GB, thresholds)?.availableBytes,
      19.9 * GB,
    );
    // An unreadable volume keeps the hold rather than guessing.
    assert.equal(DiskSpaceHold.nextDiskHold(hold, null, thresholds), hold);
    assert.isNull(DiskSpaceHold.nextDiskHold(hold, 20 * GB, thresholds));
  });

  it("never holds when the threshold is 0", () => {
    const off = { holdBelowBytes: 0, resumeAtBytes: 0 };
    assert.isNull(DiskSpaceHold.nextDiskHold(null, 0, off));
    assert.isNull(
      DiskSpaceHold.nextDiskHold(DiskSpaceHold.nextDiskHold(null, 0, thresholds), 0, off),
    );
  });
});

const hostWithFree = (free: Ref.Ref<number>, reads?: Queue.Queue<number>) =>
  Layer.mock(HostResources.HostResources)({
    read: Ref.get(free).pipe(
      Effect.tap((bytes) => (reads === undefined ? Effect.void : Queue.offer(reads, bytes))),
      Effect.map((diskFreeBytes) => ({ diskFreeBytes }) as never),
    ),
  });

it.effect("a restart with runs still held waits for the resume threshold", () =>
  Effect.gen(function* () {
    const free = yield* Ref.make(17 * GB);
    const current = (heldAtStart: boolean) =>
      Effect.gen(function* () {
        const hold = yield* DiskSpaceHold.make(thresholds, Effect.succeed(heldAtStart));
        return yield* hold.current;
      }).pipe(Effect.provide(hostWithFree(free)));
    assert.isNull(yield* current(false));
    assert.equal((yield* current(true))?.availableBytes, 17 * GB);
    yield* Ref.set(free, 20 * GB);
    assert.isNull(yield* current(true));
  }),
);

it.effect("the worker re-checks every minute and syncs held queues after each check", () =>
  Effect.gen(function* () {
    const free = yield* Ref.make(10 * GB);
    const syncs = yield* Queue.unbounded<number | null>();
    const reads = yield* Queue.unbounded<number>();
    const holdLayer = Layer.effect(
      DiskSpaceHold.DiskSpaceHold,
      DiskSpaceHold.make(thresholds),
    ).pipe(Layer.provide(hostWithFree(free, reads)));
    const orchestratorLayer = Layer.unwrap(
      Effect.gen(function* () {
        const hold = yield* DiskSpaceHold.DiskSpaceHold;
        return Layer.mock(Orchestrator.OrchestratorV2)({
          syncDiskHeldRuns: hold.current.pipe(
            Effect.flatMap((current) => Queue.offer(syncs, current?.availableBytes ?? null)),
            Effect.as(0),
          ),
        });
      }),
    );
    const layer = DiskSpaceHoldWorker.layer.pipe(
      Layer.provide(orchestratorLayer),
      Layer.provide(holdLayer),
    );
    yield* Effect.gen(function* () {
      // Startup's reading, then the worker's first check: both low, so the sync sees the hold.
      assert.equal(yield* Queue.take(reads), 10 * GB);
      assert.equal(yield* Queue.take(reads), 10 * GB);
      assert.equal(yield* Queue.take(syncs), 10 * GB);
      yield* Ref.set(free, 18 * GB);
      yield* TestClock.adjust("1 minute");
      assert.equal(yield* Queue.take(syncs), 18 * GB);
      yield* Ref.set(free, 25 * GB);
      yield* TestClock.adjust("1 minute");
      // The check that reached the resume threshold clears the hold before the sync.
      assert.isNull(yield* Queue.take(syncs));
    }).pipe(Effect.provide(layer));
  }),
);
