#!/usr/bin/env node

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const migrationName = process.argv[2];

if (!migrationName) {
  console.error("Error: migration name is required");
  console.error("Usage: kysely-pg create-migration <migration-name>");
  process.exit(1);
}

// Honour MIGRATIONS_DIR env var; fall back to ./migrations in cwd
const migrationsDir = resolve(
  process.cwd(),
  process.env.MIGRATIONS_DIR ?? "migrations",
);

const now = new Date();
const timestamp = [
  now.getFullYear(),
  String(now.getMonth() + 1).padStart(2, "0"),
  String(now.getDate()).padStart(2, "0"),
  String(now.getHours()).padStart(2, "0"),
  String(now.getMinutes()).padStart(2, "0"),
  String(now.getSeconds()).padStart(2, "0"),
].join("");

const fileName = `${timestamp}-${migrationName}.ts`;
const filePath = join(migrationsDir, fileName);

const template = `import type { Kysely } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
  // TODO: implement up migration
  // Example:
  // await db.schema
  //   .createTable("table_name")
  //   .$call(withUuidPrimaryKey())
  //   .$call(withTimestampColumns())
  //   .addColumn("name", "text", (col) => col.notNull())
  //   .execute();
  //
  // await setupTimestampIndexesAndTrigger(db, "table_name");
}

export async function down(db: Kysely<any>): Promise<void> {
  // TODO: implement down migration
  // Example:
  // await db.schema.dropTable("table_name").execute();
}
`;

try {
  mkdirSync(migrationsDir, { recursive: true });
  writeFileSync(filePath, template, "utf-8");
  console.log(`Migration created: ${fileName}`);
  console.log(`Path: ${filePath}`);
} catch (error) {
  console.error("Failed to create migration:", error);
  process.exit(1);
}
