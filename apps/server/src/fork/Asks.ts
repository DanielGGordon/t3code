/** Fork: what agents are waiting on the user for, read from the TL;DR that ends each thread. */
import { type AskRow, ASKS_DEFAULT_HOURS, type AsksResult } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { extractTldr } from "./tldr.ts";

const MAX_ROWS = 100;
const MAX_HOURS = 24 * 30;

export class AsksReadError extends Schema.TaggedError<AsksReadError>()("AsksReadError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Failed to read the open asks.";
  }
}

interface CandidateRow {
  readonly threadId: string;
  readonly projectTitle: string | null;
  readonly threadTitle: string;
  readonly settled: number;
  readonly answeredAt: string;
  readonly text: string | null;
}

export class Asks extends Context.Service<
  Asks,
  {
    /** Threads with a run in the last `hours` that end on an agent's TL;DR nobody replied to. */
    readonly list: (input: { readonly hours?: number }) => Effect.Effect<AsksResult, AsksReadError>;
  }
>()("t3/fork/Asks") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const list = Effect.fn("Asks.list")(
    function* (input: { readonly hours?: number }) {
      const hours = Math.min(Math.max(input.hours ?? ASKS_DEFAULT_HOURS, 1), MAX_HOURS);
      const now = yield* Clock.currentTimeMillis;
      const since = DateTime.formatIso(DateTime.makeUnsafe(now - hours * 3_600_000));
      // Runs pick the threads and the messages are read per thread through their index: messages
      // have no index on date alone, and scanning them takes seconds on a large database.
      const candidates = yield* sql<CandidateRow>`
        WITH recent AS MATERIALIZED (
          SELECT DISTINCT thread_id FROM orchestration_v2_projection_runs
          WHERE COALESCE(completed_at, requested_at) >= ${since}
        )
        SELECT t.thread_id AS "threadId",
               p.title AS "projectTitle",
               t.title AS "threadTitle",
               json_extract(t.payload_json, '$.settledOverride') IS 'settled' AS "settled",
               m.updated_at AS "answeredAt",
               json_extract(m.payload_json, '$.text') AS "text"
        FROM recent
        CROSS JOIN orchestration_v2_projection_threads t ON t.thread_id = recent.thread_id
        CROSS JOIN orchestration_v2_projection_messages m ON m.message_id = (
          SELECT latest.message_id FROM orchestration_v2_projection_messages latest
          WHERE latest.thread_id = t.thread_id AND latest.role = 'assistant'
          ORDER BY latest.created_at DESC, latest.message_id DESC
          LIMIT 1
        )
        LEFT JOIN projection_projects p ON p.project_id = t.project_id
        WHERE t.deleted_at IS NULL
          AND t.archived_at IS NULL
          AND json_extract(t.payload_json, '$.lineage.parentThreadId') IS NULL
          AND json_type(t.payload_json, '$.delegatedFrom') IS NOT 'object'
          AND m.streaming = 0
          AND NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_messages reply
            WHERE reply.thread_id = t.thread_id
              AND reply.role = 'user'
              AND reply.created_at > m.created_at
          )
        ORDER BY m.updated_at DESC`;
      const rows = candidates.flatMap((row): AskRow[] => {
        const tldr = extractTldr(row.text ?? "");
        return tldr === null
          ? []
          : [
              {
                threadId: row.threadId,
                projectTitle: row.projectTitle ?? "",
                threadTitle: row.threadTitle,
                ...tldr,
                answeredAt: row.answeredAt,
                settled: row.settled === 1,
              },
            ];
      });
      return {
        rows: [...rows.filter((row) => row.hasAsk), ...rows.filter((row) => !row.hasAsk)].slice(
          0,
          MAX_ROWS,
        ),
      };
    },
    Effect.mapError((cause) => new AsksReadError({ cause })),
  );

  return Asks.of({ list });
});

export const layer = Layer.effect(Asks, make);
