/**
 * Fork: Alfred's to-do list, proxied so the browser never holds Alfred's token.
 * `T3_ALFRED_TODOS_URL` is the to-do API's root (`http://127.0.0.1:8791/todo`) and
 * `T3_ALFRED_TODOS_TOKEN` an owner device token. Without both, the list is "not configured".
 * `T3_ALFRED_TODOS_BOARD_URL` (optional) is the page people open, `https://<alfred>/#/todo`.
 */
import {
  type AlfredTodo,
  type AlfredTodoAction,
  AlfredTodoPriority,
  type AlfredTodosResult,
} from "@t3tools/contracts/alfredTodos";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const REQUEST_TIMEOUT = Duration.seconds(10);
/** The reserved tag Alfred files its "Later" shelf under. */
const LATER_TAG = "backlog";

export class AlfredTodosError extends Schema.TaggedError<AlfredTodosError>()("AlfredTodosError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Alfred's to-do list did not answer.";
  }
}

const UpstreamTodo = Schema.Struct({
  id: Schema.Number,
  display_title: Schema.String,
  status: Schema.String,
  priority: Schema.NullOr(AlfredTodoPriority),
  category: Schema.NullOr(Schema.String),
  interested_party: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
  due_at: Schema.NullOr(Schema.String),
  snoozed_until: Schema.NullOr(Schema.String),
  est_minutes: Schema.NullOr(Schema.Number),
  created_at: Schema.String,
});
const UpstreamList = Schema.Struct({ todos: Schema.Array(UpstreamTodo) });

const isOnBoard = (todo: typeof UpstreamTodo.Type, nowMs: number) =>
  todo.status === "open" &&
  !(todo.snoozed_until !== null && Date.parse(todo.snoozed_until) > nowMs) &&
  !todo.tags.some((tag) => tag.toLowerCase() === LATER_TAG);

const toTodo = (todo: typeof UpstreamTodo.Type): AlfredTodo => ({
  id: todo.id,
  title: todo.display_title,
  priority: todo.priority,
  category: todo.category,
  party: todo.interested_party,
  dueAt: todo.due_at,
  estMinutes: todo.est_minutes,
  createdAt: todo.created_at,
});

function actionRequest(root: string, action: AlfredTodoAction) {
  switch (action.action) {
    case "add":
      return HttpClientRequest.post(`${root}/v1/todos`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ text: action.text, source: "t3code" }),
      );
    case "complete":
    case "reopen":
      return HttpClientRequest.post(`${root}/v1/todos/${action.id}/${action.action}`).pipe(
        HttpClientRequest.bodyJsonUnsafe({}),
      );
    case "snooze":
      return HttpClientRequest.patch(`${root}/v1/todos/${action.id}`).pipe(
        HttpClientRequest.bodyJsonUnsafe({ snoozed_until: action.until }),
      );
  }
}

export class AlfredTodos extends Context.Service<
  AlfredTodos,
  {
    readonly list: Effect.Effect<AlfredTodosResult, AlfredTodosError>;
    /** Applies the change, then reads the list again. */
    readonly act: (action: AlfredTodoAction) => Effect.Effect<AlfredTodosResult, AlfredTodosError>;
  }
>()("t3/fork/AlfredTodos") {}

const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const config = yield* Config.all({
    url: Config.String("T3_ALFRED_TODOS_URL"),
    token: Config.Redacted("T3_ALFRED_TODOS_TOKEN"),
  }).pipe(Config.option);
  const boardUrl = Option.getOrNull(
    yield* Config.String("T3_ALFRED_TODOS_BOARD_URL").pipe(Config.option),
  );
  if (Option.isNone(config)) {
    const notConfigured = Effect.succeed({ configured: false, boardUrl: null, todos: [] });
    return AlfredTodos.of({
      list: notConfigured,
      act: Effect.fn("AlfredTodos.act")(() => notConfigured),
    });
  }
  const root = config.value.url.replace(/\/+$/, "");

  const send = (request: HttpClientRequest.HttpClientRequest) =>
    httpClient.execute(HttpClientRequest.bearerToken(request, config.value.token)).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      // A redirect would carry the token to another origin.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.mapError((cause) => new AlfredTodosError({ cause })),
    );

  const list = Effect.gen(function* () {
    const response = yield* send(HttpClientRequest.get(`${root}/v1/todos?status=open`));
    const body = yield* HttpClientResponse.schemaBodyJson(UpstreamList)(response).pipe(
      Effect.mapError((cause) => new AlfredTodosError({ cause })),
    );
    const nowMs = yield* Clock.currentTimeMillis;
    return {
      configured: true,
      boardUrl,
      todos: body.todos
        .filter((todo) => isOnBoard(todo, nowMs))
        .map(toTodo)
        .toSorted((left, right) => right.createdAt.localeCompare(left.createdAt)),
    };
  }).pipe(Effect.withSpan("AlfredTodos.list"));

  const act = Effect.fn("AlfredTodos.act")(function* (action: AlfredTodoAction) {
    yield* send(actionRequest(root, action));
    return yield* list;
  });

  return AlfredTodos.of({ list, act });
});

export const layer = Layer.effect(AlfredTodos, make);
