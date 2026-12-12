# kysely-introspect

Database introspection + Kysely type generation for **PostgreSQL** and **SQLite**.

A small, programmatic codegen library. No CLI, no env-var magic, you import a function, pass your Kysely instance, and get a fully-typed `Database` interface written to disk.

Previously published as `kysforge`, see [Migrating from kysforge](#migrating-from-kysforge).

## Features

- **PostgreSQL codegen**: tables, views, enums, generated columns, configurable overrides
- **SQLite codegen**: tables, views, generated (STORED/VIRTUAL) columns, configurable overrides
- **Type overrides**: per column or per database type, with separate types for reading and writing, backed by your own type imports
- **Programmatic API**: no CLI, no env vars; call from your own script or build step
- **Any driver**: works with every Kysely dialect for PostgreSQL or SQLite, you bring the instance
- **Kysely-native output**: emits `ColumnType`, `Generated`, `Selectable`, `Insertable`, `Updateable`

## Requirements

- Node `>=24`
- `kysely >= 0.29` as a peer dep
- A Kysely dialect for your database and its driver

## Installation

```bash
npm install --save-dev kysely-introspect
```

---

## PostgreSQL

```ts
import { Kysely, PostgresDialect } from "kysely";
import { pgCodegen } from "kysely-introspect/pg";
import pg from "pg";

const db = new Kysely<unknown>({
  dialect: new PostgresDialect({
    pool: new pg.Pool({ connectionString: process.env.DATABASE_URL }),
  }),
});

const result = await pgCodegen({
  db,

  // Optional: schemas to introspect. Defaults to ["public"].
  schemas: ["public", "auth"],

  output: {
    database: "./src/database.generated.ts",
    // Optional: write enums to a separate file.
    enums: "./src/enums.generated.ts",
    // Optional: module specifier used to import enums inside the database file.
    // If omitted, a relative path is derived automatically.
    enumsImportPath: "@my-app/shared",
  },

  // Optional: include views as read-only types in the Database interface.
  views: true,

  // Optional: override the inferred TS type for specific columns or for all
  // columns of a database type. See "Type overrides".
  overrides: {
    columns: {
      "books.type": '"book"',
      "movies.type": '"movie"',
    },
    types: {
      vector: "string",
    },
  },
});

// `result` is a PgCodegenResult, log it, print warnings, exit non-zero
// on unknown types, etc. kysely-introspect itself does not log or call process.exit.
console.info(
  `Generated ${result.tables} table(s), ${result.enums} enum(s), ${result.views} view(s)`,
);
for (const w of result.warnings) console.warn(w);

await db.destroy();
```

The function returns a `PgCodegenResult` with the counts, the resolved `databasePath` / `enumsPath`, the `schemas` that were introspected, and a `warnings` array (e.g. unknown data types). On failure it throws, wrap the call in `try/catch` if you need custom error handling.

### The Kysely instance

Pass any Kysely instance for PostgreSQL, for example with `pg`, postgres.js (through `kysely-postgres-js`) or PGlite. You can reuse the one of your application:

- Plugins such as `CamelCasePlugin` are ignored, the generated names are always those of the database.
- The instance stays open. Call `db.destroy()` yourself when the script is done.
- An instance for another database is rejected.

### Type mapping notes

Types describe what `pg` and postgres.js return, not what would be convenient:

- `int8`, `numeric` and `money` are selected as `string`, because neither of them converts to a lossy `number`. Writing accepts numbers as well, `int8` also `bigint`.
- `json` and `jsonb` are `unknown`.
- Domains use the mapping of their base type.
- `GENERATED ALWAYS AS IDENTITY` and generated columns are read-only.
- `interval`, `point`, `circle` and `numeric[]` are returned differently by `pg` and `postgres`. Like arrays of enums, extension types and domains, they resolve to `unknown` with a warning. Use [type overrides](#type-overrides) to set the type your driver returns.

Other drivers may parse types differently, PGlite for example returns `int8` as a number and `bytea` as a `Uint8Array`. Override such types, also if you changed a parser yourself, for example with `pg.types.setTypeParser`.

### Generated output (example)

```ts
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

// Views are read-only: Selectable only, no Insertable / Updateable.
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

## SQLite

Works with any Kysely instance for SQLite. `kysely-introspect/node-sqlite` contains a dialect for Node's built-in `node:sqlite`, so no native dependency is required. With `better-sqlite3`, use the `SqliteDialect` of Kysely instead.

```ts
import { Kysely } from "kysely";
import { NodeSqliteDialect } from "kysely-introspect/node-sqlite";
import { sqliteCodegen } from "kysely-introspect/sqlite";

// Takes the arguments of `DatabaseSync`. Opening the file read-only prevents
// that a missing one is created.
const db = new Kysely<unknown>({
  dialect: new NodeSqliteDialect("./data/app.db", { readOnly: true }),
});

const result = await sqliteCodegen({
  db,

  output: {
    database: "./src/database.generated.ts",
  },

  // Optional: include views as read-only types in the Database interface.
  views: true,

  // Optional: override the inferred TS type for specific columns or for all
  // columns of a declared type. See "Type overrides".
  overrides: {
    columns: {
      "users.role": '"admin" | "member"',
    },
    types: {
      boolean: "0 | 1",
    },
  },
});

// `result` is a SqliteCodegenResult with `tables`, `views`, `databasePath`,
// and a `warnings` array. Errors are thrown rather than logged.
console.info(`Generated ${result.tables} table(s) and ${result.views} view(s)`);
for (const w of result.warnings) console.warn(w);

await db.destroy();
```

### Type mapping notes

SQLite stores values under five storage classes (INTEGER, REAL, TEXT, BLOB, NULL) but accepts arbitrary declared type names. `kysely-introspect` maps only declared types that correspond to a real storage class:

- `INTEGER`, `INT`, `BIGINT`, `INT2`, … → `number`
- `REAL`, `DOUBLE`, `FLOAT`, `NUMERIC`, `DECIMAL` → `number`
- `TEXT`, `VARCHAR(n)`, `CHAR`, `CLOB` → `string`
- `BLOB` → `Uint8Array`, as returned by `node:sqlite` (`better-sqlite3` returns a `Buffer`, which is one)

Anything else (e.g. `BOOLEAN`, `DATETIME`, `JSONB`, custom names) is recorded in the result's `warnings` array and resolves to `unknown`. Use [type overrides](#type-overrides) to plug in the type you actually want, per column or for a declared type as a whole.

Columns without a declared type, such as expressions in views, resolve to `unknown` with a warning too.

`INTEGER PRIMARY KEY` columns that alias the rowid are auto-assigned and emitted as `Generated<number>`. This does not apply to composite keys, `INT PRIMARY KEY` or `WITHOUT ROWID` tables. `STORED` and `VIRTUAL` generated columns are emitted as `ColumnType<T, never, never>`.

---

## Type overrides

Both generators accept the same two options: `overrides` replaces inferred types, `imports` makes your own types available to the generated file.

```ts
imports: [{ from: "./json.types.js", types: ["Json", "ChatState"] }],
overrides: {
  // every column of a database type
  types: {
    jsonb: { select: "Json", insert: "string", update: "string" },
    vector: "string",
  },
  // single columns
  columns: {
    "runs.state": { select: "ChatState", insert: "string", update: "string" },
    "books.type": '"book"',
  },
},
```

```ts
import type { Json, ChatState } from "./json.types.js";

export interface RunsTable {
  input: ColumnType<Json, string, string>; // jsonb not null
  output: ColumnType<Json | null, string | null | undefined, string | null>; // jsonb
  state: ColumnType<ChatState, string | undefined, string>; // jsonb not null default '{}'
}
```

A column override wins over a type override, which wins over the built-in mapping. An overridden column no longer produces an unknown data type warning. A column override that matches no generated column, for example after a rename, produces a warning of its own.

### One type or three

- A **string** is used for selecting, inserting and updating.
- **`{ select, insert, update }`** types each of them separately. Use `"never"` for `insert` or `update` to forbid writing.

Give the plain type in both cases. `kysely-introspect` adds `| null`, makes columns with a default optional on insert and makes generated columns and `GENERATED ALWAYS AS IDENTITY` columns read-only. Wrapping a type in `ColumnType` or `Generated` yourself breaks this, because Kysely does not unwrap nested column types. In views only the `select` type is used.

Requiring a `string` for writing JSON is useful with `pg`: it turns a JavaScript array into a PostgreSQL array literal, so a forgotten `JSON.stringify` becomes a compile error. Do **not** do this with postgres.js, which stringifies JSON parameters itself and would store your string as a JSON string.

### Type names

In **PostgreSQL**, `types` accepts built-in types under either name (`int8` or `bigint`), extension types, enums and domains. A name that does not exist in the database produces a warning.

- **Arrays** are types of their own and need their own key, for example `"jsonb[]": "Json[]"`. An override for the element type does not extend to them, because drivers parse them differently: `pg` returns `numeric` as a string, `numeric[]` as numbers and arrays of enums as an unparsed string.
- A **domain** uses the override of its base type unless it has one of its own.
- An **enum** override replaces the type of the columns. The enum itself is still generated.

In **SQLite**, `types` refers to the declared type, regardless of case. `"varchar"` covers `VARCHAR(36)`, an exact `"varchar(36)"` wins over it. There are no arrays, domains or enums.

### Timestamp columns

`created_at` columns with a default can be set on insert but not updated. This also holds when their type is overridden, unless a column override in the object form says otherwise. In PostgreSQL, `created_at`, `updated_at` and `deleted_at` columns of a date type with a default also accept strings when writing. In SQLite, such columns are typed as `string` if their declared type is unknown, for example `DATETIME`.

### Imports

`from` is written to the generated file as is, so relative paths are relative to that file. Entries for the same module are merged, also with the imports `kysely-introspect` writes itself. If a name is already taken in the generated file, `kysely-introspect` throws without writing anything; import the type under another name then: `types: ["User as AuthUser"]`.

---

## Names

Tables and views become PascalCase interfaces (`user_roles` → `UserRolesTable`) with singular row types (`UserRole`). Characters that are not allowed in a type name are removed, a leading digit gets an underscore: `my-table` → `MyTableTable`, `2fa_codes` → `_2faCodesTable`. Column names and `Database` keys keep the name from the database and are quoted where necessary.

## Limitations

- Schemas are not part of the generated names. Tables, views or types of the same name in several schemas collide. If two type names are the same, the result contains a warning.
- PostgreSQL partitions are generated as tables of their own, materialized views are not generated.
- SQLite virtual tables bring along their internal tables, for example `docs_data` and `docs_idx` with FTS5.

---

## Migrating from kysforge

- Replace the package: `npm uninstall kysforge && npm install --save-dev kysely-introspect`.
- PostgreSQL: pass `db` instead of `connection` and `driver`.
- SQLite: pass `db` instead of `databasePath`. `NodeSqliteDialect` moved from `kysforge/sqlite` to `kysely-introspect/node-sqlite`.
- Close the instance yourself with `db.destroy()`.
- `KysforgePgConfig` and `KysforgeSqliteConfig` are now `PgCodegenConfig` and `SqliteCodegenConfig`.

---

## Development

`npm run check` runs lint and type check. `npm test` builds the package and runs the tests, which start a PostgreSQL container and therefore need Docker.

---

## Resources

- [Kysely documentation](https://kysely.dev/)
- [`pg` driver](https://github.com/brianc/node-postgres)
- [`postgres` (postgres.js) driver](https://github.com/porsager/postgres)
- [`kysely-postgres-js` dialect](https://github.com/igalklebanov/kysely-postgres-js)
- [Node `node:sqlite` docs](https://nodejs.org/api/sqlite.html)
