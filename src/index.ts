// Kysely instance factory + connection config
export {
  createKyselyInstance,
  postgresConfigFromEnv,
  type PostgresConfig,
} from "./utils/kysely.utils.js";

// Column helpers
export {
  withUuidPrimaryKey,
  withCreatedAtColumn,
  withUpdatedAtColumn,
  withTimestampColumns,
  withForeignKey,
  setupTimestampIndexesAndTrigger,
  createForeignKeyIndex,
} from "./utils/column.utils.js";

// Index helpers
export {
  getIndexName,
  createSingleIndex,
  createMultiIndex,
  createTrigramIndex,
} from "./utils/index.utils.js";

// Trigger helpers
export { setupUpdatedAtTrigger } from "./utils/trigger.utils.js";

// Type / enum helpers
export { createEnum } from "./utils/type.utils.js";

// Config type (for user's kysely-pg.config.ts)
export type { KyselyPgConfig } from "./types/config.types.js";
