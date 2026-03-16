/* biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any for migrations */

import { type Kysely, sql } from "kysely";

/**
 * Creates a `BEFORE UPDATE` trigger on `table` that calls the
 * `update_updated_at_column()` PostgreSQL function to keep the `updated_at`
 * column in sync automatically.
 *
 * **Prerequisite:** the `update_updated_at_column()` function must already
 * exist in the database (typically created in your first/init migration).
 *
 * @example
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
): Promise<void> {
  await sql`
    CREATE TRIGGER update_${sql.raw(table)}_updated_at
      BEFORE UPDATE ON ${sql.raw(table)}
      FOR EACH ROW
      EXECUTE FUNCTION update_updated_at_column()
  `.execute(db);
}
