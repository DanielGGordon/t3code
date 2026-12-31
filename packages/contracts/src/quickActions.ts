import * as Schema from "effect/Schema";

/** Fork: `GET` lists the buttons this server can run, `POST` (`QuickActionRequest`) presses one. */
export const QUICK_ACTIONS_ROUTE_PATH = "/api/fork/quick-actions";

export const QuickActionId = Schema.Literals(["car.heat", "car.accessoryPower"]);
export type QuickActionId = typeof QuickActionId.Type;

export const QuickAction = Schema.Struct({
  id: QuickActionId,
  /** For a switch, which way it was last set from here; `null` for a plain button or when unknown. */
  on: Schema.NullOr(Schema.Boolean),
  /** When it last worked, epoch milliseconds. */
  lastAt: Schema.NullOr(Schema.Number),
});
export type QuickAction = typeof QuickAction.Type;

export const QuickActionsResult = Schema.Struct({
  /** Empty when nothing is configured on this server; clients then show nothing. */
  actions: Schema.Array(QuickAction),
});
export type QuickActionsResult = typeof QuickActionsResult.Type;

export const QuickActionRequest = Schema.Union([
  Schema.Struct({ id: Schema.Literal("car.heat") }),
  Schema.Struct({ id: Schema.Literal("car.accessoryPower"), on: Schema.Boolean }),
]);
export type QuickActionRequest = typeof QuickActionRequest.Type;

export const QuickActionReply = Schema.Struct({
  ok: Schema.Boolean,
  /** One sentence from the service that did it, or `null` when it did not answer. */
  message: Schema.NullOr(Schema.String),
});
export type QuickActionReply = typeof QuickActionReply.Type;
