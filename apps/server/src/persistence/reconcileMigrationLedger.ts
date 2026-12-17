/**
 * Name-aware repair of the `effect_sql_migrations` ledger, run before the Migrator on every startup.
 * Effect's Migrator is ordinal and never compares names, but this fork owns id 33 and shifts upstream's
 * ids >= 33 up by one, so a stock-numbered ledger would silently skip migrations. Renumbers by name in
 * one transaction, runs gap migrations, and fails on unknown names; see UPSTREAM_DIVERGENCE.md (2026-10-06).
 */
import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

export type CanonicalMigration<E = never> = readonly [
  id: number,
  name: string,
  load: () => Promise<{ readonly default: Effect.Effect<unknown, E, SqlClient.SqlClient> }>,
];

/** Load a lazily imported migration module and run its default export. */
export const runCanonicalMigration = <E>(load: CanonicalMigration<E>[2]) =>
  Effect.promise(load).pipe(Effect.flatMap((module) => module.default));

interface LedgerRow {
  readonly migration_id: number;
  readonly name: string;
}

interface LedgerPlan {
  /** Known rows recorded under a different id than this build's. */
  readonly renumber: ReadonlyArray<{
    readonly from: number;
    readonly to: number;
    readonly name: string;
  }>;
  /** Canonical migration ids missing from the ledger at or below its (renumbered) max id. */
  readonly gapIds: ReadonlyArray<number>;
}

const badState = (message: string) => new Migrator.MigrationError({ kind: "BadState", message });

/** Pure plan of the reconcile; a string is the reason it refuses the ledger. */
function planLedgerRows(
  canonical: ReadonlyArray<readonly [id: number, name: string, ...rest: ReadonlyArray<unknown>]>,
  rows: ReadonlyArray<LedgerRow>,
): LedgerPlan | string {
  const idByName = new Map(canonical.map(([id, name]) => [name, id] as const));
  const lastCanonicalId = Math.max(0, ...canonical.map(([id]) => id));

  const seenNames = new Set<string>();
  const duplicates = rows.filter((row) => {
    const duplicate = seenNames.has(row.name);
    seenNames.add(row.name);
    return duplicate;
  });
  if (duplicates.length > 0) {
    return `Migration ledger records the same migration name under several ids (${duplicates
      .map((row) => `${row.migration_id}:${row.name}`)
      .join(", ")}); cannot reconcile it by name. Inspect effect_sql_migrations by hand.`;
  }

  const unknown = rows.filter((row) => !idByName.has(row.name));
  const renumber = rows.flatMap((row) => {
    const to = idByName.get(row.name);
    return to === undefined || to === row.migration_id
      ? []
      : [{ from: row.migration_id, to, name: row.name }];
  });

  const beyondBuild = unknown.filter((row) => row.migration_id > lastCanonicalId);
  if (beyondBuild.length > 0 || (renumber.length > 0 && unknown.length > 0)) {
    const offending = beyondBuild.length > 0 ? beyondBuild : unknown;
    return (
      `Database migration ledger contains migrations unknown to this build (${offending
        .map((row) => `${row.migration_id}:${row.name}`)
        .join(", ")}). It was migrated by a newer or foreign T3 Code build; refusing to ` +
      `reconcile it by name. Run a build that knows these migrations, or restore a ` +
      `database written by this fork.`
    );
  }

  // Ids after renumbering; unknown (site-local) rows keep consuming their id.
  const recordedIds = new Set(rows.map((row) => idByName.get(row.name) ?? row.migration_id));
  const maxRecordedId = Math.max(0, ...recordedIds);
  const gapIds = canonical
    .map(([id]) => id)
    .filter((id) => id <= maxRecordedId && !recordedIds.has(id))
    .sort((a, b) => a - b);
  return { renumber, gapIds };
}

/**
 * The ledger as `reconcileMigrationLedger` would leave it, for read-only checks that run before it
 * (startup, track switches, the service preflight). `reason` when the reconcile would refuse it.
 */
export function reconciledLedgerHistory(
  canonical: ReadonlyArray<readonly [id: number, name: string]>,
  history: ReadonlyArray<{ readonly id: number; readonly name: string }>,
):
  | { readonly history: ReadonlyArray<{ readonly id: number; readonly name: string }> }
  | {
      readonly reason: string;
    } {
  const plan = planLedgerRows(
    canonical,
    history.map(({ id, name }) => ({ migration_id: id, name })),
  );
  if (typeof plan === "string") return { reason: plan };
  if (plan.renumber.length === 0 && plan.gapIds.length === 0) return { history };
  const idByName = new Map(canonical.map(([id, name]) => [name, id] as const));
  const nameById = new Map(canonical.map(([id, name]) => [id, name] as const));
  return {
    history: [
      ...history.map(({ id, name }) => ({ id: idByName.get(name) ?? id, name })),
      ...plan.gapIds.map((id) => ({ id, name: nameById.get(id)! })),
    ].sort((a, b) => a.id - b.id),
  };
}

const planLedger = Effect.fn("reconcileMigrationLedger.planLedger")(function* <E>(
  canonical: ReadonlyArray<CanonicalMigration<E>>,
  rows: ReadonlyArray<LedgerRow>,
) {
  const plan = planLedgerRows(canonical, rows);
  if (typeof plan === "string") return yield* badState(plan);
  const byId = new Map(canonical.map((entry) => [entry[0], entry] as const));
  return { renumber: plan.renumber, gaps: plan.gapIds.map((id) => byId.get(id)!) };
});

const ledgerExists = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  return tables.length > 0;
});

const readLedger = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<LedgerRow>`
    SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
});

/**
 * Reconcile the migration ledger by name against `canonical` (this build's
 * `migrationEntries`). Returns the gap migrations it ran, as `[id, name]`.
 */
export const reconcileMigrationLedger = Effect.fn("reconcileMigrationLedger")(function* <E>(
  canonical: ReadonlyArray<CanonicalMigration<E>>,
) {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* ledgerExists)) return [];

  // Cheap read-only check first; only a divergent ledger takes the write lock.
  const preview = yield* planLedger(canonical, yield* readLedger);
  if (preview.renumber.length === 0 && preview.gaps.length === 0) return [];

  const { renumber, gaps } = yield* sql.withTransaction(
    Effect.gen(function* () {
      // Re-plan under the write lock: another process may have reconciled already.
      const plan = yield* planLedger(canonical, yield* readLedger);

      // Two-phase renumber through negative ids so no step collides on the key.
      for (const { from, to } of plan.renumber) {
        yield* sql`UPDATE effect_sql_migrations SET migration_id = ${-to} WHERE migration_id = ${from}`;
      }
      yield* sql`UPDATE effect_sql_migrations SET migration_id = -migration_id WHERE migration_id < 0`;

      for (const [id, name, load] of plan.gaps) {
        yield* runCanonicalMigration(load).pipe(
          Effect.mapError(
            (cause) =>
              new Migrator.MigrationError({
                cause,
                kind: "Failed",
                message: `Gap migration "${id}_${name}" failed while reconciling the migration ledger by name`,
              }),
          ),
          Effect.withSpan(`reconcileMigrationLedger gap ${id}_${name}`),
        );
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (${id}, ${name})`;
      }
      return plan;
    }),
  );

  if (renumber.length > 0 || gaps.length > 0) {
    yield* Effect.logWarning("Migration ledger reconciled by name").pipe(
      Effect.annotateLogs({
        renumbered: renumber.map(({ from, to, name }) => `${from}->${to}:${name}`),
        gapMigrationsRun: gaps.map(([id, name]) => `${id}_${name}`),
      }),
    );
  }
  return gaps.map(([id, name]) => [id, name] as const);
});
