/** biome-ignore-all lint/suspicious/noExplicitAny: the schema is unknown at codegen time */

import {
  type Kysely,
  MssqlAdapter,
  MysqlAdapter,
  PostgresAdapter,
  SqliteAdapter,
} from "kysely";

const ADAPTERS = {
  PostgreSQL: PostgresAdapter,
  SQLite: SqliteAdapter,
  MySQL: MysqlAdapter,
  "SQL Server": MssqlAdapter,
};

/** Throws for known other dialects. Unknown adapters are accepted. */
export function assertDialect(
  db: Kysely<any>,
  expected: "PostgreSQL" | "SQLite",
): void {
  const { adapter } = db.getExecutor();
  const actual = Object.entries(ADAPTERS).find(
    ([, Adapter]) => adapter instanceof Adapter,
  )?.[0];
  if (actual !== undefined && actual !== expected) {
    throw new Error(
      `kysely-introspect: expected a Kysely instance for ${expected}, got one for ${actual}.`,
    );
  }
}
