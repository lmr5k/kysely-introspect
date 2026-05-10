#!/usr/bin/env node

import "dotenv/config";

import { promises as fs } from "node:fs";
import * as path from "node:path";
import type { Kysely } from "kysely";
import {
  FileMigrationProvider,
  Migrator,
  NO_MIGRATIONS,
} from "kysely/migration";
import {
  createKyselyInstance,
  postgresConfigFromEnv,
} from "../src/utils/kysely.utils.js";

// Resolve migrations directory: CLI arg -> env var -> default ./migrations
function resolveMigrationsDir(cliArg?: string): string {
  const raw = cliArg ?? process.env.MIGRATIONS_DIR ?? "migrations";
  return path.resolve(process.cwd(), raw);
}

function createMigrator(db: Kysely<unknown>, migrationsDir: string): Migrator {
  return new Migrator({
    db,
    provider: new FileMigrationProvider({
      fs,
      path,
      migrationFolder: migrationsDir,
    }),
  });
}

interface MigrationResult {
  migrationName: string;
  status: "Success" | "Error" | "NotExecuted";
}

function logResults(results: MigrationResult[] | undefined): void {
  results?.forEach((it) => {
    if (it.status === "Success") {
      console.info(`  ✓ ${it.migrationName}`);
    } else if (it.status === "Error") {
      console.error(`  ✗ ${it.migrationName}`);
    }
  });
}

async function migrateUp(migrationsDir: string): Promise<void> {
  const db = createKyselyInstance(postgresConfigFromEnv());
  const migrator = createMigrator(db, migrationsDir);

  console.info("Running pending migrations...");
  const { error, results } = await migrator.migrateToLatest();

  logResults(results);

  if (error) {
    console.error("Migration up failed:", error);
    await db.destroy();
    process.exit(1);
  }

  if (!results || results.length === 0) {
    console.info("No pending migrations.");
  } else {
    console.info(`Done - ${results.length} migration(s) applied.`);
  }

  await db.destroy();
}

async function migrateDown(migrationsDir: string, steps = 1): Promise<void> {
  const db = createKyselyInstance(postgresConfigFromEnv());
  const migrator = createMigrator(db, migrationsDir);

  console.info(`Rolling back ${steps} migration(s)...`);

  let error: unknown = null;
  const results: MigrationResult[] = [];

  for (let i = 0; i < steps; i++) {
    const result = await migrator.migrateDown();
    if (result.error) {
      error = result.error;
      break;
    }
    if (result.results) results.push(...result.results);
    if (!result.results || result.results.length === 0) break;
  }

  logResults(results);

  if (error) {
    console.error("Migration down failed:", error);
    await db.destroy();
    process.exit(1);
  }

  if (results.length === 0) {
    console.info("No migrations to roll back.");
  } else {
    console.info(`Done - ${results.length} migration(s) rolled back.`);
  }

  await db.destroy();
}

async function migrateStatus(migrationsDir: string): Promise<void> {
  const db = createKyselyInstance(postgresConfigFromEnv());
  const migrator = createMigrator(db, migrationsDir);

  try {
    const migrations = await migrator.getMigrations();

    if (migrations.length === 0) {
      console.info("No migrations found.");
      await db.destroy();
      return;
    }

    let applied = 0;
    let pending = 0;

    console.info("─".repeat(72));
    for (const m of migrations) {
      if (m.executedAt) {
        applied++;
        console.info(`  Applied   ${m.name}`);
        console.info(`            ${m.executedAt.toISOString()}`);
      } else {
        pending++;
        console.info(`  Pending   ${m.name}`);
      }
    }
    console.info("─".repeat(72));
    console.info(`  ${applied} applied, ${pending} pending\n`);
  } catch (error) {
    console.error("Failed to retrieve migration status:", error);
    await db.destroy();
    process.exit(1);
  }

  await db.destroy();
}

async function migrateTo(migrationsDir: string, target: string): Promise<void> {
  const db = createKyselyInstance(postgresConfigFromEnv());
  const migrator = createMigrator(db, migrationsDir);

  console.info(`Migrating to: ${target}...`);

  const result =
    target === "none"
      ? await migrator.migrateTo(NO_MIGRATIONS)
      : await migrator.migrateTo(target);

  logResults(result.results);

  if (result.error) {
    console.error("Migration to target failed:", result.error);
    await db.destroy();
    process.exit(1);
  }

  console.info(`Done - migrated to "${target}".`);
  await db.destroy();
}

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

function parseArgs(argv: string[]) {
  // Strip --migrations-dir <path> from argv, return remaining args + dir value
  let migrationsDir: string | undefined;
  const remaining: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--migrations-dir" && argv[i + 1]) {
      migrationsDir = argv[++i];
    } else {
      remaining.push(argv[i]);
    }
  }

  return { remaining, migrationsDir };
}

function printHelp(): void {
  console.info("Kysely migration CLI");
  console.info("=".repeat(72));
  console.info("\nUsage:");
  console.info("  kysforge migrate [--migrations-dir <path>] <command> [args]");
  console.info("\nCommands:");
  console.info("  up               Run all pending migrations");
  console.info("  down [N]         Roll back N migrations (default: 1)");
  console.info("  status           Show applied/pending status");
  console.info("  to <name>        Migrate to a specific migration");
  console.info("  to none          Roll back all migrations");
  console.info("\nOptions:");
  console.info(
    "  --migrations-dir Path to migrations folder (default: ./migrations)",
  );
  console.info("\nEnvironment variables:");
  console.info("  POSTGRES_HOST, POSTGRES_PORT, POSTGRES_DB,");
  console.info("  POSTGRES_USER, POSTGRES_PASSWORD");
  console.info("  MIGRATIONS_DIR   Alternative to --migrations-dir");
  console.info("=".repeat(72));
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2); // already stripped the 'migrate' subcommand by main.ts
  const { remaining, migrationsDir: cliMigrationsDir } = parseArgs(rawArgs);

  const [command, arg] = remaining;
  const migrationsDir = resolveMigrationsDir(cliMigrationsDir);

  switch (command) {
    case "up":
      await migrateUp(migrationsDir);
      break;

    case "down": {
      const steps = arg ? parseInt(arg, 10) : 1;
      if (Number.isNaN(steps) || steps < 1) {
        console.error(
          "Invalid step count for 'down' - must be a positive integer.",
        );
        process.exit(1);
      }
      await migrateDown(migrationsDir, steps);
      break;
    }

    case "status":
      await migrateStatus(migrationsDir);
      break;

    case "to":
      if (!arg) {
        console.error(
          "Target name required. Use 'none' to roll back all migrations.",
        );
        process.exit(1);
      }
      await migrateTo(migrationsDir, arg);
      break;

    default:
      printHelp();
      process.exit(1);
  }
}

export { main as runMigrate };
