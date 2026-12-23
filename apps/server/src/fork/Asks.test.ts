import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Asks from "./Asks.ts";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const at = (minutesAgo: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(NOW - minutesAgo * 60_000));
const tldr = (needs: string) =>
  `Work.\n\n**TL;DR**\n- **Status:** done\n- **Needs from you:** ${needs}`;

const seedThread = Effect.fnUntraced(function* (input: {
  readonly id: string;
  readonly payload?: Record<string, unknown>;
  readonly runMinutesAgo?: number;
  readonly messages: ReadonlyArray<
    readonly [role: string, minutesAgo: number, text: string, payload?: Record<string, unknown>]
  >;
}) {
  const sql = yield* SqlClient.SqlClient;
  const ranAt = at(input.runMinutesAgo ?? 60);
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, payload_json
    ) VALUES (
      ${input.id}, 'project-1', ${`title ${input.id}`}, 'claudeAgent', 'full-access', 'default',
      ${ranAt}, ${ranAt}, ${JSON.stringify(input.payload ?? {})}
    )`;
  yield* sql`
    INSERT INTO orchestration_v2_projection_runs (
      run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json
    ) VALUES (${`run:${input.id}`}, ${input.id}, 1, 'claudeAgent', 'completed', ${ranAt}, ${ranAt}, '{}')`;
  for (const [index, [role, minutesAgo, text, payload]] of input.messages.entries()) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages (
        message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json
      ) VALUES (
        ${`${input.id}:${index}`}, ${input.id}, ${`run:${input.id}`}, ${role}, 0,
        ${at(minutesAgo)}, ${at(minutesAgo)},
        ${JSON.stringify({ text, createdBy: role === "user" ? "user" : "agent", ...payload })}
      )`;
  }
});

it.layer(Asks.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)))("Asks", (it) => {
  it.effect("lists only top-level threads that end on an unanswered TL;DR", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO projection_projects (
          project_id, title, workspace_root, scripts_json, created_at, updated_at
        ) VALUES ('project-1', 'Bakery', '/work/bakery', '[]', ${at(0)}, ${at(0)})`;
      yield* seedThread({
        id: "ask",
        payload: { settledOverride: "settled" },
        messages: [
          ["user", 40, "go"],
          ["assistant", 30, tldr("merge or drop?")],
        ],
      });
      yield* seedThread({ id: "nothing", messages: [["assistant", 5, tldr("nothing")]] });
      yield* seedThread({
        id: "answered",
        messages: [
          ["assistant", 30, tldr("merge?")],
          ["user", 20, "yes"],
        ],
      });
      yield* seedThread({
        id: "superseded",
        messages: [
          ["assistant", 30, tldr("merge?")],
          ["user", 20, "yes"],
          ["assistant", 10, "Merged."],
        ],
      });
      yield* seedThread({
        id: "child",
        payload: { lineage: { parentThreadId: "ask", relationshipToParent: "subagent" } },
        messages: [["assistant", 5, tldr("a key")]],
      });
      yield* seedThread({ id: "no-tldr", messages: [["assistant", 5, "All done."]] });
      yield* seedThread({
        id: "old",
        runMinutesAgo: 73 * 60,
        messages: [["assistant", 73 * 60, tldr("too old")]],
      });

      const asks = yield* Asks.Asks;
      expect(yield* asks.list({})).toEqual({
        rows: [
          {
            threadId: "ask",
            projectTitle: "Bakery",
            threadTitle: "title ask",
            status: "done",
            needs: "merge or drop?",
            hasAsk: true,
            answeredAt: at(30),
            settled: true,
          },
          expect.objectContaining({ threadId: "nothing", hasAsk: false, settled: false }),
        ],
      });
      expect((yield* asks.list({ hours: 100 })).rows.map((row) => row.threadId)).toEqual([
        "ask",
        "old",
        "nothing",
      ]);
    }),
  );

  it.effect("keeps an ask until the user's own message, whatever else was sent after it", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const sql = yield* SqlClient.SqlClient;
      const automatic = {
        ping: ["Keep-alive ping", { createdBy: "system" }],
        agent: ["The other branch is merged", { createdBy: "agent" }],
        scheduled: ["Check the oven", { scheduledTaskId: "task-1" }],
        notification: ["", { notification: { source: { kind: "system" } } }],
        compaction: ["/compact", {}],
        guest: ["<!-- slack channel=C1 thread=1.2 role=guest audience=customer -->\n\nHello?", {}],
      } as const;
      for (const [id, [text, payload]] of Object.entries(automatic)) {
        yield* seedThread({
          id: `kept-${id}`,
          messages: [
            ["user", 50, "go"],
            ["assistant", 40, tldr("rye or wheat?")],
            ["user", 30, text, payload],
            ["assistant", 20, tldr("nothing")],
          ],
        });
      }
      yield* seedThread({
        id: "kept-newest-ask",
        messages: [
          ["assistant", 40, tldr("an older question")],
          ["user", 30, "ping", { createdBy: "system" }],
          ["assistant", 20, tldr("rye or wheat?")],
        ],
      });
      yield* seedThread({
        id: "gone-owner-in-slack",
        messages: [
          ["assistant", 40, tldr("rye or wheat?")],
          ["user", 30, "<!-- slack channel=C1 thread=1.2 role=owner audience=customer -->\n\nRye"],
          ["user", 20, "ping", { createdBy: "system" }],
        ],
      });
      const addRun = (threadId: string, ordinal: number, status: string, messages: number[]) =>
        Effect.gen(function* () {
          const runId = `run:${threadId}:${ordinal}`;
          yield* sql`
            INSERT INTO orchestration_v2_projection_runs (
              run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json
            ) VALUES (${runId}, ${threadId}, ${ordinal}, 'claudeAgent', ${status}, ${at(50)}, ${at(35)}, '{}')`;
          for (const index of messages) {
            yield* sql`
              UPDATE orchestration_v2_projection_messages SET run_id = ${runId}
              WHERE message_id = ${`${threadId}:${index}`}`;
          }
        });
      for (const status of ["cancelled", "rolled_back"]) {
        yield* seedThread({
          id: `kept-${status}`,
          messages: [
            ["assistant", 40, tldr("rye or wheat?")],
            ["user", 30, "rye"],
          ],
        });
        yield* addRun(`kept-${status}`, 2, status, [1]);
      }
      // Queued while the agent was still working: older than the ask, delivered after it.
      yield* seedThread({
        id: "gone-queued",
        messages: [
          ["user", 50, "rye"],
          ["user", 45, "and look at the oven too"],
          ["assistant", 40, tldr("rye or wheat?")],
        ],
      });
      yield* addRun("gone-queued", 2, "completed", [0]);
      yield* seedThread({
        id: "gone-workflow-step",
        payload: { lineage: { relationshipToParent: null, workflowStep: true } },
        messages: [["assistant", 40, tldr("rye or wheat?")]],
      });

      const { rows } = yield* (yield* Asks.Asks).list({});
      const shown = rows.filter((row) => /^(kept|gone)-/.test(row.threadId));
      expect(shown.map((row) => row.threadId).toSorted()).toEqual(
        [
          ...Object.keys(automatic).map((id) => `kept-${id}`),
          "kept-newest-ask",
          "kept-cancelled",
          "kept-rolled_back",
        ].toSorted(),
      );
      expect(new Set(shown.map((row) => row.needs))).toEqual(new Set(["rye or wheat?"]));
    }),
  );
});
