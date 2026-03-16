// Kysely instance factory + connection config

// Config type (for user's kysely-pg.config.ts)
export type { KyselyPgConfig } from "./types/config.types.js";

// Column helpers
export {
  createForeignKeyIndex,
  setupTimestampIndexesAndTrigger,
  withCreatedAtColumn,
  withForeignKey,
  withTimestampColumns,
  withUpdatedAtColumn,
  withUuidPrimaryKey,
} from "./utils/column.utils.js";

// Index helpers
export {
  createMultiIndex,
  createSingleIndex,
  createTrigramIndex,
  getIndexName,
} from "./utils/index.utils.js";
export {
  createKyselyInstance,
  type PostgresConfig,
  postgresConfigFromEnv,
} from "./utils/kysely.utils.js";
// Trigger helpers
export { setupUpdatedAtTrigger } from "./utils/trigger.utils.js";
// Type / enum helpers
export { createEnum } from "./utils/type.utils.js";
