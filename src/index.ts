export type { KyselyPgConfig } from "./types/config.types.js";

export {
  setupTimestampIndexesAndTrigger,
  withTimestampColumns,
  withUuidPrimaryKey,
} from "./utils/column.utils.js";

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

export { setupUpdatedAtTrigger } from "./utils/trigger.utils.js";
