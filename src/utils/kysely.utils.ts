import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";

export interface PostgresConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

/**
 * Creates a typed Kysely instance backed by a `pg` connection pool.
 *
 * @example
 * ```ts
 * import { createKyselyInstance } from 'kysely-pg-toolkit';
 *
 * const db = createKyselyInstance<Database>({
 *   host: 'localhost',
 *   port: 5432,
 *   database: 'my_db',
 *   user: 'dev',
 *   password: 'password',
 * });
 * ```
 */
export function createKyselyInstance<T>(config: PostgresConfig): Kysely<T> {
  return new Kysely<T>({
    dialect: new PostgresDialect({
      pool: new Pool({
        host: config.host,
        port: config.port,
        database: config.database,
        user: config.user,
        password: config.password,
      }),
    }),
  });
}

/**
 * Reads PostgreSQL connection config from standard environment variables.
 *
 * Expected variables: `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`,
 * `POSTGRES_USER`, `POSTGRES_PASSWORD`.
 */
export function postgresConfigFromEnv(): PostgresConfig {
  const host = process.env.POSTGRES_HOST;
  const port = process.env.POSTGRES_PORT;
  const database = process.env.POSTGRES_DB;
  const user = process.env.POSTGRES_USER;
  const password = process.env.POSTGRES_PASSWORD;

  if (!host || !port || !database || !user || !password) {
    throw new Error(
      "Missing required environment variables: POSTGRES_HOST, POSTGRES_PORT, POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD",
    );
  }

  return {
    host,
    port: parseInt(port, 10),
    database,
    user,
    password,
  };
}
