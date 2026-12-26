import { ASKS_ROUTE_PATH, AsksResult } from "@t3tools/contracts/asks";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Atom } from "effect/reactivity";

import * as PrimaryEnvironmentHttp from "../environments/primary/httpLayer";
import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary/target";

const REFRESH_INTERVAL_MS = 60_000;

const decodeAsks = Schema.decodeUnknownEffect(AsksResult);

const readAsks = Effect.fn("asks.read")(function* (hours: number) {
  const client = yield* HttpClient.HttpClient;
  const url = yield* Effect.sync(() =>
    resolvePrimaryEnvironmentHttpUrl(ASKS_ROUTE_PATH, { hours: String(hours) }),
  );
  const response = yield* client.get(url).pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
  return yield* decodeAsks(yield* response.json);
});

/** Fork: the primary environment's asks from the last `hours`, re-read while something shows them. */
export const asksAtom = Atom.family((hours: number) =>
  Atom.make(() => readAsks(hours).pipe(Effect.provide(PrimaryEnvironmentHttp.layer))).pipe(
    Atom.withRefresh(REFRESH_INTERVAL_MS),
    Atom.refreshOnWindowFocus,
    Atom.withLabel(`web-asks:${hours}`),
  ),
);
