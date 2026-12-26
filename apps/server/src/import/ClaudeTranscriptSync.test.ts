// oxlint-disable effecttsgo/node-builtin-import -- Fixtures create and modify temporary workspaces.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { EventId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import { derive as deriveIds } from "@t3tools/provider-core/server/IdAllocator";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { providerThreadHasImportedNativeHistory } from "../orchestration-v2/ProviderTurnStartService.ts";
import {
  CLAUDE_INSTANCE,
  createThread,
  encodeJson,
  layerImportEnvironment,
  layerV2Database,
  makeTempDir,
  writeTranscript,
} from "./ClaudeImport.testkit.ts";
import { importedClaudeProviderThread } from "./claudeResumeEvents.ts";
import * as ClaudeTranscriptSync from "./ClaudeTranscriptSync.ts";

const SESSION_A = "11111111-1111-4111-8111-111111111111";
const SESSION_B = "22222222-2222-4222-8222-222222222222";
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

function fixture() {
  const root = makeTempDir("claude-sync");
  const projectsDir = NodePath.join(root, "projects");
  const workspace = NodePath.join(root, "workspace");
  const worktreesDir = NodePath.join(root, "worktrees");
  NodeFS.mkdirSync(projectsDir, { recursive: true });
  NodeFS.mkdirSync(workspace, { recursive: true });
  NodeFS.mkdirSync(worktreesDir, { recursive: true });
  const layer = ClaudeTranscriptSync.layer.pipe(
    Layer.provideMerge(layerV2Database),
    Layer.provideMerge(layerImportEnvironment({ worktreesDir })),
  );
  return { projectsDir, workspace, worktreesDir, layer };
}

const baseMessages = [
  { uuid: "a-u1", role: "user" as const, text: "Fix the login bug" },
  { uuid: "a-a1", role: "assistant" as const, text: "Fixed it." },
];

const sync = (projectsDir: string) =>
  Effect.gen(function* () {
    const service = yield* ClaudeTranscriptSync.ClaudeTranscriptSync;
    return yield* service.sync({ projectsDir });
  });

/**
 * A fixture whose FileSystem runs `onRead` right before the sweep reads
 * `targetFileName`: after `loadState` snapshotted the database, like a T3
 * turn starting while a sweep is underway.
 */
function fixtureWithReadHook(targetFileName: string) {
  const base = fixture();
  const hook: { onRead: Effect.Effect<void, never, never> | undefined } = { onRead: undefined };
  const layerHookedFileSystem = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return {
        ...fs,
        readFileString: (filePath: string, encoding?: string) =>
          NodePath.basename(filePath) === targetFileName && hook.onRead !== undefined
            ? Effect.andThen(hook.onRead, fs.readFileString(filePath, encoding))
            : fs.readFileString(filePath, encoding),
      } satisfies FileSystem.FileSystem;
    }),
  );
  const layer = ClaudeTranscriptSync.layer.pipe(
    Layer.provide(layerHookedFileSystem),
    Layer.provideMerge(layerV2Database),
    Layer.provideMerge(layerImportEnvironment({ worktreesDir: base.worktreesDir })),
  );
  return { ...base, layer, hook };
}

/** A fixture whose EventSink fails every write once `failWrites` is armed. */
function fixtureWithFailingWrites() {
  const base = fixture();
  const control = { failWritesAfter: Number.POSITIVE_INFINITY, writes: 0 };
  const layerFlakyEventSink = Layer.effect(
    EventSink.EventSinkV2,
    Effect.gen(function* () {
      const sink = yield* EventSink.EventSinkV2;
      return {
        ...sink,
        write: (input) => {
          control.writes += 1;
          return control.writes > control.failWritesAfter
            ? Effect.fail(new EventSink.EventSinkWriteError({ eventCount: input.events.length }))
            : sink.write(input);
        },
        writeWithEffects: (input) => {
          control.writes += 1;
          return control.writes > control.failWritesAfter
            ? Effect.fail(new EventSink.EventSinkWriteError({ eventCount: input.events.length }))
            : sink.writeWithEffects(input);
        },
      } satisfies EventSink.EventSinkV2Shape;
    }),
  );
  const layer = ClaudeTranscriptSync.layer.pipe(
    Layer.provide(layerFlakyEventSink),
    Layer.provideMerge(layerV2Database),
    Layer.provideMerge(layerImportEnvironment({ worktreesDir: base.worktreesDir })),
  );
  return { ...base, layer, control };
}

describe("ClaudeTranscriptSync", () => {
  it.effect("creates a resumable thread, then stays idempotent and appends new messages", () => {
    const { projectsDir, workspace, layer } = fixture();
    return Effect.gen(function* () {
      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: baseMessages,
      });
      const first = yield* sync(projectsDir);
      assert.strictEqual(first.counters.created, 1, first.lines.join("\n"));

      const threadId = ThreadId.make(`claude-import-${SESSION_A}`);
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const records = yield* projections.getThreadRecords(threadId, [
        "providerThreads",
        "messages",
        "runs",
      ]);
      assert.strictEqual(records.thread.historyOrigin, "v1_import");
      assert.strictEqual(records.thread.title, "Fix the login bug");
      // The first prompt is only a placeholder: a title generation is queued
      // with the import, armed by the thread's in-flight marker.
      const sql = yield* SqlClient.SqlClient;
      const titleEffects = yield* sql<{ readonly command_id: string }>`
        SELECT command_id FROM orchestration_v2_effect_outbox
        WHERE thread_id = ${threadId} AND effect_type = 'thread-title.generate'
      `;
      assert.deepStrictEqual(
        titleEffects.map((row): string | undefined => row.command_id),
        [records.thread.titleRegeneration?.requestId],
      );
      assert.deepStrictEqual(
        records.messages.map((message) => [message.id, message.role, message.runId]),
        [
          ["a-u1", "user", null],
          ["a-a1", "assistant", null],
        ],
      );
      // A's resume contract: strong native ref to the session, firstRunOrdinal
      // null, and set as the thread's active provider thread.
      const active = records.providerThreads.find(
        (providerThread) => providerThread.id === records.thread.activeProviderThreadId,
      );
      assert.isDefined(active);
      assert.strictEqual(
        active!.id,
        deriveIds.providerThread({ driver: CLAUDE_DRIVER, nativeThreadId: SESSION_A }),
      );
      assert.deepStrictEqual(active!.nativeThreadRef, {
        driver: CLAUDE_DRIVER,
        nativeId: SESSION_A,
        strength: "strong",
      });
      assert.isNull(active!.nativeConversationHeadRef);
      assert.isTrue(providerThreadHasImportedNativeHistory(active!));
      assert.strictEqual(active!.providerInstanceId, CLAUDE_INSTANCE);

      const second = yield* sync(projectsDir);
      assert.strictEqual(second.counters.unchanged, 1, second.lines.join("\n"));
      assert.strictEqual(second.counters.created, 0);

      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: [...baseMessages, { uuid: "a-u2", role: "user", text: "One more thing" }],
      });
      const third = yield* sync(projectsDir);
      assert.strictEqual(third.counters.updated, 1, third.lines.join("\n"));
      assert.strictEqual(third.counters.appended, 1);
      const after = yield* projections.getThreadRecords(threadId, ["messages", "providerThreads"]);
      assert.deepStrictEqual(
        after.messages.map((message) => message.id),
        ["a-u1", "a-a1", "a-u2"],
      );
      assert.strictEqual(after.providerThreads.length, 1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("honors deletion tombstones, even when the projection row is gone", () => {
    const { projectsDir, workspace, layer, hook } = fixtureWithReadHook(`${SESSION_A}.jsonl`);
    return Effect.gen(function* () {
      const session = writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: baseMessages,
      });
      assert.strictEqual((yield* sync(projectsDir)).counters.created, 1);

      const threadId = ThreadId.make(`claude-import-${SESSION_A}`);
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const { thread } = yield* projections.getThreadRecords(threadId, []);
      const deletedAt = DateTime.makeUnsafe("2026-09-02T00:00:00.000Z");
      const sql = yield* SqlClient.SqlClient;
      hook.onRead = eventSink
        .write({
          events: [
            {
              id: EventId.make("test:delete"),
              type: "thread.deleted",
              threadId,
              occurredAt: deletedAt,
              payload: { ...thread, deletedAt },
            },
          ],
        })
        .pipe(
          Effect.andThen(
            sql`DELETE FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}`,
          ),
          Effect.asVoid,
          Effect.orDie,
        );
      const service = yield* ClaudeTranscriptSync.ClaudeTranscriptSync;
      NodeFS.appendFileSync(session, "\n"); // Force a read even if the previous sweep cached the file.
      const afterDelete = yield* sync(projectsDir);
      hook.onRead = undefined;
      assert.strictEqual(afterDelete.counters.skippedDeleted, 1, afterDelete.lines.join("\n"));

      // A purged/rebuilt projection must not resurrect it: the event log is the tombstone.
      yield* sql`DELETE FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}`;
      const afterPurge = yield* service.importSession({ projectsDir, session });
      assert.strictEqual(afterPurge.counters.skippedDeleted, 1, afterPurge.lines.join("\n"));
      assert.strictEqual(afterPurge.counters.created, 0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("skips claude runs started by T3 or headless, and keeps terminal sessions", () => {
    const { projectsDir, workspace, layer } = fixture();
    return Effect.gen(function* () {
      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: baseMessages,
        startedBy: "t3-code",
      });
      writeTranscript({
        projectsDir,
        sessionId: "33333333-3333-4333-8333-333333333333",
        cwd: workspace,
        messages: [{ uuid: "c-u1", role: "user", text: "Run by a script" }],
        startedBy: "sdk-cli",
      });
      writeTranscript({
        projectsDir,
        sessionId: SESSION_B,
        cwd: workspace,
        messages: [{ uuid: "b-u1", role: "user", text: "Typed in a terminal" }],
      });
      const report = yield* sync(projectsDir);
      assert.strictEqual(report.counters.skippedSpawned, 2, report.lines.join("\n"));
      assert.strictEqual(report.counters.created, 1, report.lines.join("\n"));
    }).pipe(Effect.provide(layer));
  });

  it.effect("skips sessions owned by another thread (v2 provider thread or v1 cursor)", () => {
    const { projectsDir, workspace, layer } = fixture();
    return Effect.gen(function* () {
      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: baseMessages,
      });
      writeTranscript({
        projectsDir,
        sessionId: SESSION_B,
        cwd: workspace,
        messages: [{ uuid: "b-u1", role: "user", text: "Native T3 session" }],
      });
      const eventSink = yield* EventSink.EventSinkV2;
      const native = yield* createThread({ threadId: "native-thread" });
      yield* eventSink.write({
        events: [
          {
            id: EventId.make("test:native-provider-thread"),
            type: "provider-thread.updated",
            threadId: native.id,
            driver: CLAUDE_DRIVER,
            providerInstanceId: CLAUDE_INSTANCE,
            occurredAt: native.createdAt,
            payload: {
              ...importedClaudeProviderThread({
                threadId: native.id,
                sessionId: SESSION_A,
                providerInstanceId: CLAUDE_INSTANCE,
                at: native.createdAt,
              }),
              firstRunOrdinal: 1,
              lastRunOrdinal: 1,
            },
          },
        ],
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO provider_session_runtime (
          thread_id, provider_name, provider_instance_id, adapter_key, runtime_mode, status,
          last_seen_at, resume_cursor_json, runtime_payload_json
        ) VALUES (
          'legacy-thread', 'claudeAgent', 'claudeAgent', 'claudeAgent', 'full-access', 'stopped',
          '2026-08-01T00:00:00.000Z', ${encodeJson({ resume: SESSION_B, turnCount: 3 })}, NULL
        )
      `;
      const report = yield* sync(projectsDir);
      assert.strictEqual(report.counters.skippedOwned, 2, report.lines.join("\n"));
      assert.include(report.lines.join("\n"), `ownerThreadId=native-thread`);
      assert.include(report.lines.join("\n"), `ownerThreadId=legacy-thread`);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "skips worktree sessions, fork copies, forked threads and unhydrated migrations",
    () => {
      const { projectsDir, workspace, worktreesDir, layer } = fixture();
      return Effect.gen(function* () {
        const worktreeCwd = NodePath.join(worktreesDir, "repo", "t3code-1234");
        NodeFS.mkdirSync(worktreeCwd, { recursive: true });
        writeTranscript({
          projectsDir,
          sessionId: "33333333-3333-4333-8333-333333333333",
          cwd: worktreeCwd,
          messages: [{ uuid: "w-u1", role: "user", text: "inside a T3 worktree" }],
        });
        writeTranscript({
          projectsDir,
          sessionId: SESSION_A,
          cwd: workspace,
          messages: baseMessages,
        });
        const first = yield* sync(projectsDir);
        assert.strictEqual(first.counters.skippedWorktree, 1, first.lines.join("\n"));
        assert.strictEqual(first.counters.created, 1);

        // forkSession copy: same message uuids under a new session id.
        writeTranscript({
          projectsDir,
          sessionId: SESSION_B,
          cwd: workspace,
          messages: [...baseMessages, { uuid: "b-new", role: "user", text: "continued" }],
        });
        const second = yield* sync(projectsDir);
        assert.strictEqual(second.counters.skippedCopy, 1, second.lines.join("\n"));

        // Once T3 has run a turn in the thread, mirroring stops (in-place resume).
        const sql = yield* SqlClient.SqlClient;
        const threadId = `claude-import-${SESSION_A}`;
        yield* sql`
        INSERT INTO orchestration_v2_projection_runs (
          run_id, thread_id, ordinal, provider, provider_thread_id, status, requested_at,
          completed_at, payload_json
        ) VALUES (
          'run:1', ${threadId}, 1, 'claudeAgent', NULL, 'completed', '2026-09-03T00:00:00.000Z',
          '2026-09-03T00:01:00.000Z', '{}'
        )
      `;
        writeTranscript({
          projectsDir,
          sessionId: SESSION_A,
          cwd: workspace,
          messages: [...baseMessages, { uuid: "a-t3", role: "user", text: "sent from T3" }],
        });
        const third = yield* sync(projectsDir);
        assert.strictEqual(third.counters.skippedForked, 1, third.lines.join("\n"));
        assert.strictEqual(third.counters.updated, 0);

        // A migrated v1 import whose messages are still hydrating is left alone.
        const pendingSession = "44444444-4444-4444-8444-444444444444";
        yield* createThread({
          threadId: `claude-import-${pendingSession}`,
          historyOrigin: "v1_import",
        });
        yield* sql`
        INSERT INTO orchestration_v2_legacy_imports (
          thread_id, source_updated_at, shell_imported_at, transcript_imported_at
        ) VALUES (
          ${`claude-import-${pendingSession}`}, '2026-08-01T00:00:00.000Z',
          '2026-08-01T00:00:00.000Z', NULL
        )
      `;
        writeTranscript({
          projectsDir,
          sessionId: pendingSession,
          cwd: workspace,
          messages: [{ uuid: "p-u1", role: "user", text: "old import" }],
        });
        const fourth = yield* sync(projectsDir);
        assert.strictEqual(fourth.counters.skippedPendingMigration, 1, fourth.lines.join("\n"));
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("rebinds a migrated import thread that has no provider thread yet", () => {
    const { projectsDir, workspace, layer } = fixture();
    return Effect.gen(function* () {
      const threadId = ThreadId.make(`claude-import-${SESSION_A}`);
      yield* createThread({ threadId, historyOrigin: "v1_import" });
      const eventSink = yield* EventSink.EventSinkV2;
      // Hydrated v1 messages keep the transcript uuids as ids.
      yield* eventSink.write({
        events: baseMessages.map((message, index) => ({
          id: EventId.make(`test:legacy-message:${index}`),
          type: "message.updated" as const,
          threadId,
          occurredAt: DateTime.makeUnsafe("2026-08-01T00:00:00.000Z"),
          payload: {
            createdBy: message.role === "user" ? ("user" as const) : ("agent" as const),
            creationSource: "server" as const,
            id: message.uuid as never,
            threadId,
            runId: null,
            nodeId: null,
            role: message.role,
            text: message.text,
            attachments: [],
            streaming: false,
            createdAt: DateTime.makeUnsafe("2026-08-01T00:00:00.000Z"),
            updatedAt: DateTime.makeUnsafe("2026-08-01T00:00:00.000Z"),
          },
        })),
      });
      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: baseMessages,
      });
      const report = yield* sync(projectsDir);
      assert.strictEqual(report.counters.unchanged, 1, report.lines.join("\n"));
      assert.include(report.lines.join("\n"), "resume=rebound");
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const records = yield* projections.getThreadRecords(threadId, ["providerThreads"]);
      assert.strictEqual(
        records.thread.activeProviderThreadId,
        deriveIds.providerThread({ driver: CLAUDE_DRIVER, nativeThreadId: SESSION_A }),
      );
      assert.isTrue(providerThreadHasImportedNativeHistory(records.providerThreads[0]!));
    }).pipe(Effect.provide(layer));
  });
  it.effect("keeps messages another thread claimed while the transcript was being read", () => {
    const { projectsDir, workspace, layer, hook } = fixtureWithReadHook(`${SESSION_A}.jsonl`);
    return Effect.gen(function* () {
      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: baseMessages,
      });
      const owner = yield* createThread({ threadId: "native-thread" });
      const sql = yield* SqlClient.SqlClient;
      hook.onRead = sql`
        INSERT OR IGNORE INTO orchestration_v2_projection_messages (
          message_id, thread_id, role, streaming, created_at, updated_at, payload_json
        ) VALUES ('a-u1', ${owner.id}, 'user', 0, '2026-09-01', '2026-09-01', '{}')
      `.pipe(Effect.asVoid, Effect.orDie);

      const report = yield* sync(projectsDir);
      assert.strictEqual(report.counters.skippedCopy, 1, report.lines.join("\n"));
      const [message] = yield* sql<{ readonly thread_id: string }>`
        SELECT thread_id FROM orchestration_v2_projection_messages WHERE message_id = 'a-u1'
      `;
      assert.strictEqual(message?.thread_id, owner.id);
    }).pipe(Effect.provide(layer));
  });

  it.effect("does not append T3's own turn when T3 starts one during the sweep", () => {
    const { projectsDir, workspace, layer, hook } = fixtureWithReadHook(`${SESSION_A}.jsonl`);
    return Effect.gen(function* () {
      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: baseMessages,
      });
      const first = yield* sync(projectsDir);
      assert.strictEqual(first.counters.created, 1, first.lines.join("\n"));
      const threadId = ThreadId.make(`claude-import-${SESSION_A}`);

      // T3 resumes the session in place: Claude appends T3's turn to the
      // transcript, and the run row lands after the sweep's snapshot.
      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: [...baseMessages, { uuid: "a-t3", role: "user", text: "sent from T3" }],
      });
      const sql = yield* SqlClient.SqlClient;
      hook.onRead = sql`
        INSERT OR IGNORE INTO orchestration_v2_projection_runs (
          run_id, thread_id, ordinal, provider, provider_thread_id, status, requested_at,
          completed_at, payload_json
        ) VALUES (
          'run:mid-sweep', ${threadId}, 1, 'claudeAgent', NULL, 'running',
          '2026-09-03T00:00:00.000Z', NULL, '{}'
        )
      `.pipe(Effect.asVoid, Effect.orDie);

      const second = yield* sync(projectsDir);
      assert.strictEqual(second.counters.updated, 0, second.lines.join("\n"));
      assert.strictEqual(second.counters.skippedForked, 1, second.lines.join("\n"));
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const records = yield* projections.getThreadRecords(threadId, ["messages"]);
      // Only the originally imported messages; T3's turn was not re-imported.
      assert.strictEqual(records.messages.length, baseMessages.length);
    }).pipe(Effect.provide(layer));
  });
  it.effect("never leaves a dangling activeProviderThreadId when an import write fails", () => {
    const { projectsDir, workspace, layer, control } = fixtureWithFailingWrites();
    return Effect.gen(function* () {
      // More than one message batch, so the create path needs several writes.
      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: Array.from({ length: 120 }, (_, index) => ({
          uuid: `bulk-${index}`,
          role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
          text: `message ${index}`,
        })),
      });
      control.writes = 0;
      control.failWritesAfter = 1;
      const failed = yield* sync(projectsDir);
      assert.strictEqual(failed.counters.failed, 1, failed.lines.join("\n"));

      const threadId = ThreadId.make(`claude-import-${SESSION_A}`);
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const records = yield* projections.getThreadRecords(threadId, ["providerThreads"]);
      const activeId = records.thread.activeProviderThreadId;
      assert.isNotNull(activeId);
      const active = records.providerThreads.find((candidate) => candidate.id === activeId);
      assert.isDefined(active, "thread.created must not point at a provider thread never written");
      assert.isTrue(providerThreadHasImportedNativeHistory(active!));
    }).pipe(Effect.provide(layer));
  });

  it.effect("repairs an import thread whose activeProviderThreadId dangles", () => {
    const { projectsDir, workspace, layer } = fixture();
    return Effect.gen(function* () {
      writeTranscript({
        projectsDir,
        sessionId: SESSION_A,
        cwd: workspace,
        messages: baseMessages,
      });
      yield* sync(projectsDir);
      const threadId = ThreadId.make(`claude-import-${SESSION_A}`);
      // What an interrupted import by older code left behind: the pointer
      // without its provider thread row.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM orchestration_v2_projection_provider_threads WHERE thread_id = ${threadId}`;

      const repaired = yield* sync(projectsDir);
      assert.include(repaired.lines.join("\n"), "rebound", repaired.lines.join("\n"));
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const records = yield* projections.getThreadRecords(threadId, ["providerThreads"]);
      const active = records.providerThreads.find(
        (candidate) => candidate.id === records.thread.activeProviderThreadId,
      );
      assert.isDefined(active);
      assert.isTrue(providerThreadHasImportedNativeHistory(active!));
    }).pipe(Effect.provide(layer));
  });
});
