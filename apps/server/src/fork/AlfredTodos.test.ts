import { expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as AlfredTodos from "./AlfredTodos.ts";

const row = (id: number, fields: Record<string, unknown> = {}) => ({
  id,
  display_title: `To-do ${id}`,
  status: "open",
  priority: null,
  category: null,
  interested_party: null,
  tags: [],
  due_at: null,
  snoozed_until: null,
  est_minutes: null,
  created_at: `2026-12-0${id}T12:00:00.000Z`,
  ...fields,
});

const layerFor = (env: Record<string, string>, seen: Array<string>, todos: Array<unknown>) =>
  AlfredTodos.layer.pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            seen.push(`${request.method} ${request.url} ${request.headers["authorization"]}`);
            return HttpClientResponse.fromWeb(request, Response.json({ todos }));
          }),
        ),
      ),
    ),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
  );

it.effect("lists what is on the board, newest first, without snoozed, Later or done rows", () => {
  const seen: Array<string> = [];
  const todos = [
    row(1, { priority: "urgent" }),
    row(2),
    row(3, { snoozed_until: "2999-01-01T00:00:00.000Z" }),
    row(4, { tags: ["Backlog"] }),
    row(5, { status: "done" }),
  ];
  return Effect.gen(function* () {
    const alfred = yield* AlfredTodos.AlfredTodos;
    const result = yield* alfred.act({ action: "complete", id: 5 });
    expect(result.todos.map((todo) => todo.id)).toEqual([2, 1]);
    expect(seen).toEqual([
      "POST http://alfred.test/todo/v1/todos/5/complete Bearer secret",
      "GET http://alfred.test/todo/v1/todos?status=open Bearer secret",
    ]);
  }).pipe(
    Effect.provide(
      layerFor(
        { T3_ALFRED_TODOS_URL: "http://alfred.test/todo/", T3_ALFRED_TODOS_TOKEN: "secret" },
        seen,
        todos,
      ),
    ),
  );
});

it.effect("asks nobody when no Alfred is configured", () => {
  const seen: Array<string> = [];
  return Effect.gen(function* () {
    const alfred = yield* AlfredTodos.AlfredTodos;
    expect((yield* alfred.list).configured).toBe(false);
    expect(seen).toEqual([]);
  }).pipe(Effect.provide(layerFor({ T3_ALFRED_TODOS_URL: "http://alfred.test" }, seen, [])));
});
