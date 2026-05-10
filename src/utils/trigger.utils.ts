/* biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any for migrations */

import { type Kysely, sql } from "kysely";

/**
 * Creates a `BEFORE UPDATE` trigger on `table` that calls a
 * `update_<columnName>_column()` PostgreSQL function to keep the timestamp
 * column in sync automatically.
 *
 * The trigger is named `update_<table>_<columnName>` and the called function
 * must be named `update_<columnName>_column()`.
 *
 * @param columnName - The timestamp column to keep updated. Defaults to
 *   `"updated_at"`. Must match the column added by {@link withTimestampColumns}
 *   and the PL/pgSQL function installed in your init migration.
 *
 * **Prerequisite:** a PL/pgSQL function named `update_<columnName>_column()`
 * must already exist in the database (typically created in your first/init
 * migration). Default example:
 *
 * ```sql
 * CREATE OR REPLACE FUNCTION update_updated_at_column()
 * RETURNS TRIGGER AS $$
 * BEGIN
 *   NEW.updated_at = NOW();
 *   RETURN NEW;
 * END;
 * $$ language 'plpgsql';
 * ```
 */
export async function setupUpdatedAtTrigger(
  db: Kysely<any>,
  table: string,
  columnName?: string,
): Promise<void> {
  const name = columnName ?? "updated_at";
  await sql`
    CREATE TRIGGER update_${sql.raw(table)}_${sql.raw(name)}
      BEFORE UPDATE ON ${sql.raw(table)}
      FOR EACH ROW
      EXECUTE FUNCTION update_${sql.raw(name)}_column()
  `.execute(db);
}
