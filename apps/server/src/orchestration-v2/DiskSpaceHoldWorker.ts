import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { forkParked } from "../serverActivation.ts";
import * as DiskSpaceHold from "./DiskSpaceHold.ts";
import * as Orchestrator from "./Orchestrator.ts";

/** Re-checks free space once a minute and starts the queues it held once space returns. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const diskSpaceHold = yield* DiskSpaceHold.DiskSpaceHold;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const tick = Effect.gen(function* () {
      // Releasing on every clear check also frees holds a restart left behind.
      if ((yield* diskSpaceHold.check) === null) yield* orchestrator.releaseDiskHeldRuns;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("orchestration-v2.disk-space-hold.check-failed", { cause }),
      ),
    );
    yield* forkParked(tick.pipe(Effect.andThen(Effect.sleep("1 minute")), Effect.forever));
  }),
);
