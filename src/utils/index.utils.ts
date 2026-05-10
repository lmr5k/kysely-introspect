/* biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any for migrations */

import { type IndexType, type Kysely, sql } from "kysely";

/**
 * Returns the conventional index name: `idx_<table>_<columns joined by _>`.
 *
 * @example getIndexName('users', ['email']) -> 'idx_users_email'
 */
export function getIndexName(table: string, columns: string[]): string {
  return `idx_${table}_${columns.join("_")}`;
}

/**
 * Creates a GIN trigram index on a single column, enabling fast `ILIKE` /
 * full-text similarity queries.
 *
 * Installs the `pg_trgm` extension automatically (via `CREATE EXTENSION IF
 * NOT EXISTS`).
 *
 * @param options.notNull - When `true`, creates a partial index with
 *   `WHERE <column> IS NOT NULL`.
 *
 * @example
 * ```ts
 * await createTrigramIndex(db, 'products', 'name');
 * await createTrigramIndex(db, 'articles', 'body', { notNull: true });
 * ```
 */
export async function createTrigramIndex(
  db: Kysely<any>,
  table: string,
  column: string,
  options?: { notNull?: boolean },
): Promise<void> {
  await sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`.execute(db);

  const where = options?.notNull
    ? sql` WHERE ${sql.ref(column)} IS NOT NULL`
    : sql``;

  await sql`
    CREATE INDEX IF NOT EXISTS ${sql.id(`idx_${table}_${column}_trgm`)}
    ON ${sql.table(table)}
    USING gin (${sql.ref(column)} gin_trgm_ops)
    ${where}
  `.execute(db);
}

/**
 * Creates a single-column index using Kysely's schema builder.
 *
 * @param options.type    - Index type (`btree` by default).
 * @param options.unique  - Whether the index enforces uniqueness.
 * @param options.notNull - Adds a `WHERE <column> IS NOT NULL` partial filter.
 *
 * @example
 * ```ts
 * await createSingleIndex(db, 'users', 'email', { unique: true });
 * await createSingleIndex(db, 'posts', 'deleted_at', { notNull: true });
 * ```
 */
export async function createSingleIndex(
  db: Kysely<any>,
  table: string,
  column: string,
  options?: { type?: IndexType; unique?: boolean; notNull?: boolean },
): Promise<void> {
  let idx = db.schema
    .createIndex(getIndexName(table, [column]))
    .on(table)
    .column(column)
    .using(options?.type ?? "btree");

  if (options?.unique) {
    idx = idx.unique();
  }
  if (options?.notNull) {
    idx = idx.where(column, "is not", null);
  }

  await idx.execute();
}

/**
 * Creates a composite (multi-column) index using Kysely's schema builder.
 *
 * @param options.type    - Index type (`btree` by default).
 * @param options.unique  - Whether the index enforces uniqueness.
 * @param options.notNull - Adds `WHERE <col> IS NOT NULL` for every column.
 *
 * @example
 * ```ts
 * await createMultiIndex(db, 'orders', ['user_id', 'status']);
 * await createMultiIndex(db, 'posts', ['author_id', 'published_at'], { unique: true });
 * ```
 */
export async function createMultiIndex(
  db: Kysely<any>,
  table: string,
  columns: string[],
  options?: { type?: IndexType; unique?: boolean; notNull?: boolean },
): Promise<void> {
  let idx = db.schema
    .createIndex(getIndexName(table, columns))
    .on(table)
    .columns(columns)
    .using(options?.type ?? "btree");

  if (options?.unique) {
    idx = idx.unique();
  }
  if (options?.notNull) {
    for (const c of columns) {
      idx = idx.where(c, "is not", null);
    }
  }

  await idx.execute();
}
