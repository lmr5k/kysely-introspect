/* biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any for migrations */

import {
  type ColumnDataType,
  type CreateTableBuilder,
  type Kysely,
  sql,
} from "kysely";
import pluralize from "pluralize";
import { createSingleIndex } from "./index.utils.js";
import { setupUpdatedAtTrigger } from "./trigger.utils.js";

// ---------------------------------------------------------------------------
// Column helpers (use with .$call() on CreateTableBuilder)
// ---------------------------------------------------------------------------

/**
 * Adds a UUID primary key column with `uuid_generate_v4()` as its default.
 *
 * Requires the `uuid-ossp` PostgreSQL extension:
 * ```sql
 * CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
 * ```
 *
 * @param columnName - Defaults to `"id"`.
 *
 * @example
 * ```ts
 * await db.schema
 *   .createTable('users')
 *   .$call(withUuidPrimaryKey())
 *   .execute();
 * ```
 */
export function withUuidPrimaryKey(columnName = "id") {
  return (ctb: CreateTableBuilder<any, any>) =>
    ctb.addColumn(columnName, "uuid", (col: any) =>
      col.primaryKey().defaultTo(sql`uuid_generate_v4()`),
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
