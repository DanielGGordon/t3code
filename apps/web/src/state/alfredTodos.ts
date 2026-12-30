import {
  ALFRED_TODOS_ROUTE_PATH,
  type AlfredTodoAction,
  AlfredTodosResult,
} from "@t3tools/contracts/alfredTodos";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Atom from "effect/reactivity/Atom";

import * as PrimaryEnvironmentHttp from "../environments/primary/httpLayer";
import { resolvePrimaryEnvironmentHttpUrl } from "../environments/primary/target";
import { appAtomRegistry } from "../rpc/atomRegistry";

const REFRESH_INTERVAL_MS = 60_000;

const decodeTodos = Schema.decodeUnknownEffect(AlfredTodosResult);

const request = Effect.fn("alfredTodos.request")(function* (action: AlfredTodoAction | null) {
  const client = yield* HttpClient.HttpClient;
  const url = yield* Effect.sync(() => resolvePrimaryEnvironmentHttpUrl(ALFRED_TODOS_ROUTE_PATH));
  const response = yield* client
    .execute(
      action === null
        ? HttpClientRequest.get(url)
        : HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe(action)),
    )
    .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
  return yield* decodeTodos(yield* response.json);
});

/** Fork: Alfred's open to-dos through the primary environment, re-read while something shows them. */
export const alfredTodosAtom = Atom.make(() =>
  request(null).pipe(Effect.provide(PrimaryEnvironmentHttp.layer)),
).pipe(
  Atom.withRefresh(REFRESH_INTERVAL_MS),
  Atom.refreshOnWindowFocus,
  Atom.withLabel("web-alfred-todos"),
);

/** Changes one to-do in Alfred, then re-reads the list. Rejects when Alfred did not take it. */
export async function runAlfredTodoAction(action: AlfredTodoAction): Promise<AlfredTodosResult> {
  const result = await Effect.runPromise(
    request(action).pipe(Effect.provide(PrimaryEnvironmentHttp.layer)),
  );
  appAtomRegistry.refresh(alfredTodosAtom);
  return result;
}
