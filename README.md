# kysforge

Migration CLI, schema helpers, and codegen for **Kysely** + **PostgreSQL** projects.

## Features

- **Migration CLI** - `up`, `down`, `status`, `to <target>`, `create-migration`
- **Column helpers** - UUID PKs, timestamps, foreign keys via `.$call()` chaining
- **Index helpers** - single, composite, trigram (GIN) indexes
- **Trigger helpers** - `updated_at` auto-update trigger
- **Codegen** - introspect your database and generate fully-typed Kysely interfaces

---

## Installation

```bash
npm install kysforge
# peer deps (skip if already installed)
npm install kysely pg
```

---

## Quick start

### 1. Environment variables

```bash
POSTGRES_HOST=localhost
POSTGRES_PORT=5432
POSTGRES_DB=my_db
POSTGRES_USER=dev
POSTGRES_PASSWORD=password
```

Use a `.env` file - the CLI loads it automatically via `dotenv`.

### 2. Add scripts to `package.json`

```json
{
  "scripts": {
    "migrate": "kysforge migrate",
    "migration:create": "kysforge create-migration",
    "codegen": "kysforge codegen"
  }
}
```

### 3. Create your first migration

```bash
npm run migration:create add-users-table
# -> migrations/20260316120000-add-users-table.ts
```

Migration files are written to `./migrations/` by default.
Override with `MIGRATIONS_DIR` env var or `--migrations-dir` CLI flag.

### 4. Run migrations

```bash
npm run migrate up          # apply all pending
npm run migrate down        # roll back one
npm run migrate down 3      # roll back three
npm run migrate status      # show applied / pending
npm run migrate to none     # roll back everything
npm run migrate to 20260316120000-add-users-table  # migrate to specific name
```

> **TypeScript migrations:** The CLI runs compiled JavaScript. If your migration
> files are `.ts` you need to compile them first.

---

## Codegen

Introspect your live database and generate TypeScript types for Kysely.

### 1. Create `kysforge.config.js` in your project root

```js
// kysforge.config.js
/** @type {import('kysforge').KyselyPgConfig} */
export default {
  // Optional: schemas to introspect. Defaults to ["public"].
  schemas: ["public", "auth"],
  output: {
    database: "./src/database.generated.ts",
    // Optional: write enums to a separate file
    enums: "./src/enums.generated.ts",
    // Optional: module specifier used to import enums inside the database file
    // If omitted, a relative path is derived automatically.
    enumsImportPath: "@my-app/shared",
  },
  // Optional: include views in the generated output. Defaults to false.
  // Views are read-only, only a Selectable type is generated (no Insertable/Updateable).
  views: true,
  overrides: {
    columns: {
      // Override inferred TypeScript type for specific columns or view columns
      "books.type": '"book"',
      "movies.type": '"movie"',
    },
  },
};
```

### 2. Run codegen

```bash
npm run codegen
# or with a custom config path:
kysforge codegen --config ./config/kysforge.config.js
# or via env var:
KYSELY_PG_CONFIG=./config/kysforge.config.js kysforge codegen
```

### Generated output (example)

```ts
// database.generated.ts
import type {
  ColumnType,
  Generated,
  Insertable,
  Selectable,
  Updateable,
} from "kysely";

export interface UsersTable {
  id: Generated<string>;
  email: string;
  created_at: ColumnType<Date, string | Date | undefined, never>;
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>;
}

export type User = Selectable<UsersTable>;
export type NewUser = Insertable<UsersTable>;
export type UserUpdate = Updateable<UsersTable>;

// Views, read-only, Selectable only
export interface ActiveUsersView {
  id: string | null;
  email: string | null;
}

export type ActiveUser = Selectable<ActiveUsersView>;

export interface Database {
  users: UsersTable;
  active_users: ActiveUsersView;
}
```

---

## Library API

Import utilities directly for use inside migration files.

```ts
import {
  createKyselyInstance,
  postgresConfigFromEnv,
  withUuidPrimaryKey,
  withTimestampColumns,
  setupTimestampIndexesAndTrigger,
  createSingleIndex,
  createMultiIndex,
  createTrigramIndex,
  setupUpdatedAtTrigger,
} from "kysforge";
```

### `createKyselyInstance<T>(config)`

Creates a typed Kysely instance backed by a `pg` connection pool.

```ts
const db = createKyselyInstance<Database>({
  host: "localhost",
  port: 5432,
  database: "my_db",
  user: "dev",
  password: "password",
});
```

### `postgresConfigFromEnv()`

Reads `POSTGRES_HOST/PORT/DB/USER/PASSWORD` from `process.env`.

---

### Column helpers

All helpers are used with Kysely's `.$call()` pattern inside `createTable`.

#### `withUuidPrimaryKey(columnName, version)`

Adds a UUID primary key column.

- `"v7"` uses the built-in `uuidv7()` (PostgreSQL 17+, no extension needed) and produces time-ordered values that are friendlier to btree indexes.
- `"v4"` uses `uuid_generate_v4()` and requires `CREATE EXTENSION IF NOT EXISTS "uuid-ossp"` in your init migration.

```ts
await db.schema
  .createTable("users")
  .$call(withUuidPrimaryKey("id", "v7"))
  .execute();
```

#### `withTimestampColumns(options?)`

Adds `created_at` and `updated_at` columns (`timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP`).

| Option | Default |
|---|---|
| `createdAtColumnName` | `"created_at"` |
| `updatedAtColumnName` | `"updated_at"` |

```ts
await db.schema
  .createTable("posts")
  .$call(withUuidPrimaryKey("id", "v7"))
  .$call(withTimestampColumns())
  .execute();

// Wire up indexes + auto-update trigger (see prerequisites below)
await setupTimestampIndexesAndTrigger(db, "posts");
```

**Prerequisite:** A PL/pgSQL function named `update_<updatedAtColumnName>_column()` must exist in the database. Add it in your first/init migration:

```sql
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ language 'plpgsql';
```

If you use a custom `updatedAtColumnName`, create a matching function (e.g. `update_last_modified_column()`) and pass the same name to `setupUpdatedAtTrigger`.

---

### Index helpers

#### `createSingleIndex(db, table, column, options?)`

```ts
await createSingleIndex(db, "users", "email", { unique: true });
await createSingleIndex(db, "posts", "deleted_at", { notNull: true }); // partial index
```

#### `createMultiIndex(db, table, columns[], options?)`

```ts
await createMultiIndex(db, "orders", ["user_id", "status"]);
await createMultiIndex(db, "posts", ["author_id", "published_at"], {
  unique: true,
});
```

#### `createTrigramIndex(db, table, column, options?)`

Creates a GIN trigram index for fast `ILIKE` / similarity queries.
Installs `pg_trgm` automatically.

```ts
await createTrigramIndex(db, "products", "name");
await createTrigramIndex(db, "articles", "body", { notNull: true });
```

### `setupUpdatedAtTrigger(db, table, columnName?)`

Installs a `BEFORE UPDATE` trigger that calls `update_<columnName>_column()` to keep the timestamp column current. Defaults to `"updated_at"`. Pass a custom name only when you used a non-default column name in `withTimestampColumns`.

```ts
await setupUpdatedAtTrigger(db, "posts");                        // uses updated_at
await setupUpdatedAtTrigger(db, "posts", "last_modified");       // custom column
```

---

## Complete migration example

```ts
import type { Kysely } from "kysely";
import { sql } from "kysely";
import {
  withUuidPrimaryKey,
  withTimestampColumns,
  setupTimestampIndexesAndTrigger,
  createSingleIndex,
  createMultiIndex,
} from "kysforge";

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema.createType("post_status").asEnum(["draft", "published", "archived"]).execute();

  await db.schema
    .createTable("posts")
    .$call(withUuidPrimaryKey("id", "v7"))
    .$call(withTimestampColumns())
    .addColumn("user_id", "uuid", (col) => col.notNull().references("users").onDelete("cascade"))
    .addColumn("title", "varchar(255)", (col) => col.notNull())
    .addColumn("body", "text")
    .addColumn("status", sql`post_status`, (col) => col.notNull())
    .addColumn("published_at", "timestamptz")
    .execute();

  await setupTimestampIndexesAndTrigger(db, "posts");
  await createSingleIndex(db, "posts", "user_id");
  await createSingleIndex(db, "posts", "status");
  await createMultiIndex(db, "posts", ["user_id", "status"]);
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable("posts").execute();
  await db.schema.dropType("post_status").execute();
}
```

---

## Resources

- [Kysely documentation](https://kysely.dev/)
- [PostgreSQL data types](https://www.postgresql.org/docs/current/datatype.html)
- [pg_trgm extension](https://www.postgresql.org/docs/current/pgtrgm.html)
