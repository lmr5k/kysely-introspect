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
 * @param columnName - Name of the primary key column (e.g. `"id"`).
 * @param version - `"v4"` uses `uuid_generate_v4()` and requires the
 *   `uuid-ossp` extension. `"v7"` uses the built-in `uuidv7()` (PostgreSQL 17+,
 *   no extension needed) and produces time-ordered values that are friendlier
 *   to btree indexes.
 *
 * @example
 * ```ts
 * .$call(withUuidPrimaryKey("id", "v7"))
 * ```
 */
export function withUuidPrimaryKey(columnName: string, version: "v4" | "v7") {
  return (ctb: CreateTableBuilder<any, any>) =>
    ctb.addColumn(columnName, "uuid", (col: any) =>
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
function withCreatedAtColumn(columnName = "created_at") {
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
function withUpdatedAtColumn(columnName = "updated_at") {
  return (ctb: CreateTableBuilder<any, any>) =>
    ctb.addColumn(columnName, "timestamptz", (col: any) =>
      col.defaultTo(sql`CURRENT_TIMESTAMP`).notNull(),
    );
}

/**
 * Adds `created_at` and `updated_at` timestamp columns (`timestamptz NOT NULL
 * DEFAULT CURRENT_TIMESTAMP`).
 *
 * Call {@link setupTimestampIndexesAndTrigger} after table creation to wire up
 * the indexes and `updated_at` trigger.
 *
 * @param options.createdAtColumnName - Defaults to `"created_at"`.
 * @param options.updatedAtColumnName - Defaults to `"updated_at"`. If you
 *   override this, pass the same name to {@link setupUpdatedAtTrigger} so the
 *   trigger targets the correct column and calls the matching PL/pgSQL function.
 *
 * @example
 * ```ts
 * await db.schema
 *   .createTable('posts')
 *   .$call(withUuidPrimaryKey("id", "v7"))
 *   .$call(withTimestampColumns())
 *   .execute();
 *
 * await setupTimestampIndexesAndTrigger(db, 'posts');
 * ```
 */
export function withTimestampColumns(options?: {
  createdAtColumnName?: string;
  updatedAtColumnName?: string;
}) {
  return (ctb: CreateTableBuilder<any, any>) =>
    ctb
      .$call(withCreatedAtColumn(options?.createdAtColumnName))
      .$call(withUpdatedAtColumn(options?.updatedAtColumnName));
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
  options?: {
    skipCreatedAt?: boolean;
    skipUpdatedAt?: boolean;
  },
): Promise<void> {
  if (!options?.skipCreatedAt) {
    await createSingleIndex(db, tableName, "updated_at");
  }
  if (!options?.skipUpdatedAt) {
    await createSingleIndex(db, tableName, "created_at");
    await setupUpdatedAtTrigger(db, tableName);
  }
}
