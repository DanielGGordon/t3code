import * as Schema from "effect/Schema";

/** Fork: `GET /api/fork/asks?hours=72`, the threads whose last word is an agent's TL;DR. */
export const ASKS_ROUTE_PATH = "/api/fork/asks";
export const ASKS_DEFAULT_HOURS = 72;

export const AskRow = Schema.Struct({
  threadId: Schema.String,
  projectTitle: Schema.String,
  threadTitle: Schema.String,
  status: Schema.String,
  needs: Schema.String,
  /** False when the agent wrote that it needs nothing. */
  hasAsk: Schema.Boolean,
  answeredAt: Schema.String,
  settled: Schema.Boolean,
});
export type AskRow = typeof AskRow.Type;

export const AsksResult = Schema.Struct({
  /** Real asks first, then newest first; at most 100 rows. */
  rows: Schema.Array(AskRow),
});
export type AsksResult = typeof AsksResult.Type;
