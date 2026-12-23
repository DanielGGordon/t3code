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
  readonly messages: ReadonlyArray<readonly [role: string, minutesAgo: number, text: string]>;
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
  for (const [index, [role, minutesAgo, text]] of input.messages.entries()) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages (
        message_id, thread_id, role, streaming, created_at, updated_at, payload_json
      ) VALUES (
        ${`${input.id}:${index}`}, ${input.id}, ${role}, 0, ${at(minutesAgo)}, ${at(minutesAgo)},
        ${JSON.stringify({ text })}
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
});
