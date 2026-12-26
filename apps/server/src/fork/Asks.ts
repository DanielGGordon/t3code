/** Fork: what agents are waiting on the user for, read from the TL;DR that ends each thread. */
import { type AskRow, ASKS_DEFAULT_HOURS, type AsksResult } from "@t3tools/contracts/asks";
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
    /** Threads with a run in the last `hours` where an agent's TL;DR came after the user's own last message. */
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
      // Messages have no index on date alone, so recent runs pick the threads. `own` is the user's
      // last message: pings, scheduled prompts, agents, a Slack guest and /compact answer nothing,
      // nor does a message that never ran. A queued one is older than the reply it follows, so its
      // run's ordinal counts as well as its time.
      const candidates = yield* sql<CandidateRow>`
        WITH recent AS MATERIALIZED (
          SELECT DISTINCT thread_id FROM orchestration_v2_projection_runs
          WHERE COALESCE(completed_at, requested_at) >= ${since}
        ), own AS MATERIALIZED (
          SELECT message.thread_id, MAX(message.created_at) AS created_at, MAX(run.ordinal) AS ordinal
          FROM recent
          CROSS JOIN orchestration_v2_projection_messages message
            ON message.thread_id = recent.thread_id
          LEFT JOIN orchestration_v2_projection_runs run ON run.run_id = message.run_id
          WHERE message.role = 'user'
            AND json_extract(message.payload_json, '$.createdBy') = 'user'
            AND json_extract(message.payload_json, '$.scheduledTaskId') IS NULL
            AND json_extract(message.payload_json, '$.notification') IS NULL
            AND lower(trim(json_extract(message.payload_json, '$.text'))) <> '/compact'
            AND json_extract(message.payload_json, '$.text') NOT GLOB '<!-- slack * role=guest *'
            AND run.status IS NOT 'rolled_back'
            AND NOT (run.status IS 'cancelled'
              AND json_extract(run.payload_json, '$.startedAt') IS NULL)
          GROUP BY message.thread_id
        )
        SELECT t.thread_id AS "threadId",
               p.title AS "projectTitle",
               t.title AS "threadTitle",
               json_extract(t.payload_json, '$.settledOverride') IS 'settled' AS "settled",
               m.updated_at AS "answeredAt",
               json_extract(m.payload_json, '$.text') AS "text"
        FROM recent
        CROSS JOIN orchestration_v2_projection_threads t ON t.thread_id = recent.thread_id
        LEFT JOIN own ON own.thread_id = t.thread_id
        CROSS JOIN orchestration_v2_projection_messages m ON m.thread_id = t.thread_id
          AND m.created_at > COALESCE(own.created_at, '')
        LEFT JOIN orchestration_v2_projection_runs run ON run.run_id = m.run_id
        LEFT JOIN projection_projects p ON p.project_id = t.project_id
        WHERE t.deleted_at IS NULL
          AND t.archived_at IS NULL
          AND json_extract(t.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
          AND json_extract(t.payload_json, '$.lineage.workflowStep') IS NOT 1
          AND json_type(t.payload_json, '$.delegatedFrom') IS NOT 'object'
          AND m.role = 'assistant'
          AND m.streaming = 0
          AND COALESCE(run.ordinal, 0) >= COALESCE(own.ordinal, 0)
          AND run.status IS NOT 'rolled_back'
          AND json_extract(m.payload_json, '$.text') LIKE '%TL%DR%'
        ORDER BY m.created_at DESC, m.message_id DESC`;
      // Per thread the newest ask, else its newest TL;DR: "nothing" after a ping withdraws no ask.
      const byThread = new Map<string, AskRow>();
      for (const row of candidates) {
        if (byThread.get(row.threadId)?.hasAsk) continue;
        const tldr = extractTldr(row.text ?? "");
        if (tldr === null || (!tldr.hasAsk && byThread.has(row.threadId))) continue;
        byThread.set(row.threadId, {
          threadId: row.threadId,
          projectTitle: row.projectTitle ?? "",
          threadTitle: row.threadTitle,
          ...tldr,
          answeredAt: row.answeredAt,
          settled: row.settled === 1,
        });
      }
      const rows = [...byThread.values()].toSorted((left, right) =>
        right.answeredAt.localeCompare(left.answeredAt),
      );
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
