import * as Schema from "effect/Schema";

/** Fork: `GET` reads the open to-dos on Alfred's board, `POST` (`AlfredTodoAction`) changes one. */
export const ALFRED_TODOS_ROUTE_PATH = "/api/fork/alfred/todos";

export const AlfredTodoPriority = Schema.Literals(["urgent", "high", "normal", "low"]);
export type AlfredTodoPriority = typeof AlfredTodoPriority.Type;

export const AlfredTodo = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  priority: Schema.NullOr(AlfredTodoPriority),
  category: Schema.NullOr(Schema.String),
  /** Who the to-do is for or about. */
  party: Schema.NullOr(Schema.String),
  dueAt: Schema.NullOr(Schema.String),
  estMinutes: Schema.NullOr(Schema.Number),
  createdAt: Schema.String,
});
export type AlfredTodo = typeof AlfredTodo.Type;

export const AlfredTodosResult = Schema.Struct({
  /** False when this server has no Alfred to read from; clients then show nothing. */
  configured: Schema.Boolean,
  /** Alfred's own to-do page; `${boardUrl}/<id>` opens one to-do there. */
  boardUrl: Schema.NullOr(Schema.String),
  /** Every open to-do that is neither snoozed nor on the Later shelf, newest first. */
  todos: Schema.Array(AlfredTodo),
});
export type AlfredTodosResult = typeof AlfredTodosResult.Type;

const TodoId = Schema.Int.check(Schema.isGreaterThan(0));

export const AlfredTodoAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal("add"), text: Schema.String }),
  Schema.Struct({ action: Schema.Literal("complete"), id: TodoId }),
  /** Undoes `complete`. */
  Schema.Struct({ action: Schema.Literal("reopen"), id: TodoId }),
  /** Off the board until `until` (ISO instant); `null` brings it back. */
  Schema.Struct({
    action: Schema.Literal("snooze"),
    id: TodoId,
    until: Schema.NullOr(Schema.String),
  }),
]);
export type AlfredTodoAction = typeof AlfredTodoAction.Type;
