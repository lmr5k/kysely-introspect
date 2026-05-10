/* biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any for migrations */

import { type CreateTableBuilder, type Kysely, sql } from "kysely";
import { createSingleIndex } from "./index.utils.js";
import { setupUpdatedAtTrigger } from "./trigger.utils.js";

// ---------------------------------------------------------------------------
// Column helpers (use with .$call() on CreateTableBuilder)
// ---------------------------------------------------------------------------

/**
 * Adds a UUID primary key column.
 *
 * @param options.columnName - Defaults to `"id"`.
 * @param options.version - `"v4"` uses `uuid_generate_v4()` and requires the
 *   `uuid-ossp` extension. `"v7"` uses the built-in `uuidv7()` (PostgreSQL 17+,
 *   no extension needed) and produces time-ordered values that are friendlier
 *   to btree indexes.
 *
 * @example
 * ```ts
 * // v7 (default)
 * .$call(withUuidPrimaryKey())
 *
 * // v4 (PostgreSQL 17+)
 * .$call(withUuidPrimaryKey({columnName: "id", version: "v4"}))
 * ```
 */
export function withUuidPrimaryKey(options?: {
  columnName?: "id";
  version?: "v4" | "v7";
}) {
  const version = options?.version ?? "v7";
  return (ctb: CreateTableBuilder<any, any>) =>
    ctb.addColumn(options?.columnName ?? "id", "uuid", (col: any) =>
      col
        .primaryKey()
        .defaultTo(version === "v7" ? sql`uuidv7()` : sql`uuid_generate_v4()`),
    );
}

/**
 * Adds a `created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP` column.
 *
 * @param columnName - Defaults to `"created_at"`.
 */
export function withCreatedAtColumn(columnName = "created_at") {
  return (ctb: CreateTableBuilder<any, any>) =>
    ctb.addColumn(columnName, "timestamptz", (col: any) =>
      col.defaultTo(sql`CURRENT_TIMESTAMP`).notNull(),
    );
}

/**
 * Adds an `updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP` column.
 *
 * Wire up the auto-update trigger with {@link setupTimestampIndexesAndTrigger}.
 *
 * @param columnName - Defaults to `"updated_at"`.
 */
export function withUpdatedAtColumn(columnName = "updated_at") {
  return (ctb: CreateTableBuilder<any, any>) =>
    ctb.addColumn(columnName, "timestamptz", (col: any) =>
      col.defaultTo(sql`CURRENT_TIMESTAMP`).notNull(),
    );
}

/**
 * Adds both `created_at` and `updated_at` timestamp columns.
 *
 * Call {@link setupTimestampIndexesAndTrigger} after table creation to wire up
 * the indexes and `updated_at` trigger.
 *
 * @example
 * ```ts
 * await db.schema
 *   .createTable('posts')
 *   .$call(withUuidPrimaryKey())
 *   .$call(withTimestampColumns())
 *   .execute();
 *
 * await setupTimestampIndexesAndTrigger(db, 'posts');
 * ```
 */
export function withTimestampColumns() {
  return (ctb: CreateTableBuilder<any, any>) =>
    ctb.$call(withCreatedAtColumn()).$call(withUpdatedAtColumn());
}

// ---------------------------------------------------------------------------
// Post-creation helpers
// ---------------------------------------------------------------------------

/**
 * Creates btree indexes on `created_at` and `updated_at`, then installs the
 * `update_updated_at_column()` trigger.
 *
 * Call this immediately after `CREATE TABLE` whenever you used
 * {@link withTimestampColumns}.
 *
 * **Prerequisite:** the `update_updated_at_column()` PL/pgSQL function must
 * already exist in the database (add it in your first migration).
 */
export async function setupTimestampIndexesAndTrigger(
  db: Kysely<any>,
  tableName: string,
): Promise<void> {
  await createSingleIndex(db, tableName, "updated_at");
  await createSingleIndex(db, tableName, "created_at");
  await setupUpdatedAtTrigger(db, tableName);
}
