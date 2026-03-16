# kysely-pg-toolkit

Migration CLI, schema helpers, and codegen for **Kysely** + **PostgreSQL** projects.

## Features

- **Migration CLI** — `up`, `down`, `status`, `to <target>`, `create-migration`
- **Column helpers** — UUID PKs, timestamps, foreign keys via `.$call()` chaining
- **Index helpers** — single, composite, trigram (GIN) indexes
- **Trigger helpers** — `updated_at` auto-update trigger
- **Enum helpers** — create PostgreSQL enum types
- **Codegen** — introspect your database and generate fully-typed Kysely interfaces

---

## Installation

```bash
npm install kysely-pg-toolkit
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

Use a `.env` file — the CLI loads it automatically via `dotenv`.

### 2. Add scripts to `package.json`

```json
{
  "scripts": {
    "migrate": "kysely-pg migrate",
    "migration:create": "kysely-pg create-migration",
    "codegen": "kysely-pg codegen"
  }
}
```

### 3. Create your first migration

```bash
npm run migration:create add-users-table
# → migrations/20260316120000-add-users-table.ts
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
> files are `.ts` you need to compile them first (`tsc`) or run the CLI through
> [tsx](https://github.com/privatenumber/tsx):
> ```bash
> npx tsx node_modules/.bin/kysely-pg migrate up
> ```

---

## Codegen

Introspect your live database and generate TypeScript types for Kysely.

### 1. Create `kysely-pg.config.js` in your project root

```js
// kysely-pg.config.js
/** @type {import('kysely-pg-toolkit').KyselyPgConfig} */
export default {
  output: {
    database: './src/database.generated.ts',
    // Optional: write enums to a separate file
    enums: './src/enums.generated.ts',
    // Optional: module specifier used to import enums inside the database file
    // If omitted, a relative path is derived automatically.
    enumsImportPath: '@my-app/shared',
  },
  overrides: {
    columns: {
      // Override inferred TypeScript type for specific columns
      'books.type': '"book"',
      'movies.type': '"movie"',
    },
  },
};
```

### 2. Run codegen

```bash
npm run codegen
# or with a custom config path:
kysely-pg codegen --config ./config/kysely-pg.config.js
# or via env var:
KYSELY_PG_CONFIG=./config/kysely-pg.config.js kysely-pg codegen
```

### Generated output (example)

```ts
// database.generated.ts
import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';

export interface UsersTable {
  id: Generated<string>;
  email: string;
  created_at: ColumnType<Date, string | Date | undefined, never>;
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>;
}

export type User = Selectable<UsersTable>;
export type NewUser = Insertable<UsersTable>;
export type UserUpdate = Updateable<UsersTable>;

export interface Database {
  users: UsersTable;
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
  withForeignKey,
  setupTimestampIndexesAndTrigger,
  createForeignKeyIndex,

  createSingleIndex,
  createMultiIndex,
  createTrigramIndex,

  setupUpdatedAtTrigger,
  createEnum,
} from 'kysely-pg-toolkit';
```

### `createKyselyInstance<T>(config)`

Creates a typed Kysely instance backed by a `pg` connection pool.

```ts
const db = createKyselyInstance<Database>({
  host: 'localhost', port: 5432, database: 'my_db',
  user: 'dev', password: 'password',
});
```

### `postgresConfigFromEnv()`

Reads `POSTGRES_HOST/PORT/DB/USER/PASSWORD` from `process.env`.

---

### Column helpers

All helpers are used with Kysely's `.$call()` pattern inside `createTable`.

#### `withUuidPrimaryKey(columnName?)`

Adds a UUID primary key with `uuid_generate_v4()` as its default.

**Prerequisite:** `CREATE EXTENSION IF NOT EXISTS "uuid-ossp"` (add in your
init migration).

```ts
await db.schema
  .createTable('users')
  .$call(withUuidPrimaryKey())        // default column name: 'id'
  .$call(withUuidPrimaryKey('uid'))   // custom name
  .execute();
```

#### `withTimestampColumns()`

Adds `created_at` and `updated_at` (`timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP`).

```ts
await db.schema
  .createTable('posts')
  .$call(withUuidPrimaryKey())
  .$call(withTimestampColumns())
  .execute();

// Wire up indexes + auto-update trigger (see prerequisites below)
await setupTimestampIndexesAndTrigger(db, 'posts');
```

**Prerequisite:** The `update_updated_at_column()` PL/pgSQL function must exist
in the database. Add it in your first/init migration:

```sql
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ language 'plpgsql';
```

#### `withForeignKey(referenceTable, options?)`

Adds a UUID foreign-key column referencing another table.

```ts
// → user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
.$call(withForeignKey('users'))

// Custom column name + restrict
.$call(withForeignKey('organizations', { columnName: 'org_id', onDelete: 'restrict' }))

// Nullable FK
.$call(withForeignKey('categories', { optional: true, onDelete: 'set null' }))
```

Options:

| Option            | Default                              | Description                         |
|-------------------|--------------------------------------|-------------------------------------|
| `columnName`      | `<referenceTable singular>_id`       | Column name                         |
| `referenceColumn` | `"id"`                               | Column in the referenced table      |
| `onDelete`        | `"cascade"`                          | `cascade` / `restrict` / `set null` |
| `optional`        | `false`                              | Allow `NULL`                        |

---

### Index helpers

#### `createSingleIndex(db, table, column, options?)`

```ts
await createSingleIndex(db, 'users', 'email', { unique: true });
await createSingleIndex(db, 'posts', 'deleted_at', { notNull: true }); // partial index
```

#### `createMultiIndex(db, table, columns[], options?)`

```ts
await createMultiIndex(db, 'orders', ['user_id', 'status']);
await createMultiIndex(db, 'posts', ['author_id', 'published_at'], { unique: true });
```

#### `createTrigramIndex(db, table, column, options?)`

Creates a GIN trigram index for fast `ILIKE` / similarity queries.
Installs `pg_trgm` automatically.

```ts
await createTrigramIndex(db, 'products', 'name');
await createTrigramIndex(db, 'articles', 'body', { notNull: true });
```

#### `createForeignKeyIndex(db, table, referenceTable, columnName?)`

Convenience wrapper around `createSingleIndex` for FK columns.

```ts
await createForeignKeyIndex(db, 'posts', 'users');        // → idx_posts_user_id
await createForeignKeyIndex(db, 'posts', 'users', 'author_id'); // explicit name
```

---

### Enum helpers

```ts
await createEnum(db, 'status_type', ['active', 'inactive', 'pending']);

// Use in a table:
.addColumn('status', sql`status_type`, (col) => col.notNull())

// Drop in down migration (after dropping the table):
await db.schema.dropType('status_type').execute();
```

---

## Complete migration example

```ts
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import {
  withUuidPrimaryKey,
  withTimestampColumns,
  withForeignKey,
  setupTimestampIndexesAndTrigger,
  createForeignKeyIndex,
  createSingleIndex,
  createMultiIndex,
  createEnum,
} from 'kysely-pg-toolkit';

export async function up(db: Kysely<any>): Promise<void> {
  await createEnum(db, 'post_status', ['draft', 'published', 'archived']);

  await db.schema
    .createTable('posts')
    .$call(withUuidPrimaryKey())
    .$call(withTimestampColumns())
    .$call(withForeignKey('users'))
    .addColumn('title', 'varchar(255)', (col) => col.notNull())
    .addColumn('body', 'text')
    .addColumn('status', sql`post_status`, (col) => col.notNull())
    .addColumn('published_at', 'timestamptz')
    .execute();

  await setupTimestampIndexesAndTrigger(db, 'posts');
  await createForeignKeyIndex(db, 'posts', 'users');
  await createSingleIndex(db, 'posts', 'status');
  await createMultiIndex(db, 'posts', ['user_id', 'status']);
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('posts').execute();
  await db.schema.dropType('post_status').execute();
}
```

---

## Best practices

- **Table name constants** — export table name strings as constants in your own
  `table.constants.ts` to avoid typos across migration files and repositories.
- **Migration order** — create parent tables (no FK deps) before child tables.
- **Down migrations** — drop child tables before parent tables; drop enum types
  after dropping the tables that use them.
- **Foreign key indexes** — always index FK columns with `createForeignKeyIndex`.
- **Large migrations** — split into named helper functions for readability.

---

## Resources

- [Kysely documentation](https://kysely.dev/)
- [PostgreSQL data types](https://www.postgresql.org/docs/current/datatype.html)
- [pg_trgm extension](https://www.postgresql.org/docs/current/pgtrgm.html)
