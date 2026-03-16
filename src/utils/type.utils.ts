/* biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any for migrations */

import type { Kysely } from "kysely";

/**
 * Creates a PostgreSQL `ENUM` type using Kysely's schema builder.
 *
 * @example
 * ```ts
 * await createEnum(db, 'status_type', ['active', 'inactive', 'pending']);
 *
 * // Use in a table:
 * .addColumn('status', sql`status_type`, (col) => col.notNull())
 *
 * // Drop in the down migration (after dropping the table):
 * await db.schema.dropType('status_type').execute();
 * ```
 */
export async function createEnum(
  db: Kysely<any>,
  name: string,
  values: readonly string[],
): Promise<void> {
  await db.schema.createType(name).asEnum(values).execute();
}
