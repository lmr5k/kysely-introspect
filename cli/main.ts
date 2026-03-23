#!/usr/bin/env node

/**
 * kysforge - CLI entry point
 *
 * Usage:
 *   kysforge migrate up
 *   kysforge migrate down [N]
 *   kysforge migrate status
 *   kysforge migrate to <name>
 *   kysforge create-migration <name>
 *   kysforge codegen [--config <path>]
 */

const command = process.argv[2];

// Shift args so sub-command modules see a clean process.argv
// (each module reads from process.argv[2] onward)
process.argv.splice(2, 1);

switch (command) {
  case "migrate": {
    const { runMigrate } = await import("./migrate.js");
    await runMigrate();
    break;
  }

  case "create-migration": {
    // create-migration reads process.argv[2] as the migration name
    await import("./create-migration.js");
    break;
  }

  case "codegen": {
    const { runCodegen } = await import("./codegen.js");
    await runCodegen();
    break;
  }

  default:
    console.info("kysforge - Kysely + PostgreSQL toolkit");
    console.info("=".repeat(60));
    console.info("\nCommands:");
    console.info("  migrate up                   Run all pending migrations");
    console.info(
      "  migrate down [N]             Roll back N migrations (default 1)",
    );
    console.info("  migrate status               Show applied/pending status");
    console.info("  migrate to <name|none>       Migrate to a specific target");
    console.info(
      "  create-migration <name>      Create a new timestamped migration file",
    );
    console.info(
      "  codegen [--config <path>]    Generate TypeScript types from the database",
    );
    console.info("\nOptions (migrate):");
    console.info(
      "  --migrations-dir <path>      Override MIGRATIONS_DIR env var",
    );
    console.info("\nEnvironment variables:");
    console.info(
      "  POSTGRES_HOST, POSTGRES_PORT, POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD",
    );
    console.info(
      "  MIGRATIONS_DIR               Path to migration files (default: ./migrations)",
    );
    console.info(
      "  KYSELY_PG_CONFIG             Path to codegen config (default: ./kysforge.config.js)",
    );
    console.info("=".repeat(60));
    process.exit(command ? 1 : 0);
}
