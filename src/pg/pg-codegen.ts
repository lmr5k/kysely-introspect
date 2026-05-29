/** biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any, schema is unknown at codegen time */

import { writeFileSync } from "node:fs";
import * as nodePath from "node:path";
import { type Dialect, Kysely } from "kysely";
import pluralize from "pluralize";

// ---------------------------------------------------------------------------
// Config for introspection + codegen
// ---------------------------------------------------------------------------

export interface KysforgePgConfig {
  /**
   * PostgreSQL connection settings. All fields except `port` are required.
   * `port` defaults to `5432`.
   */
  connection: {
    host: string;
    port?: number;
    database: string;
    user: string;
    password: string;
  };

  /**
   * Which PostgreSQL driver to use for introspection. Both `"pg"` and
   * `"postgres"` (postgres.js) are supported, but only as optional peer
   * dependencies — whichever you pick must be installed.
   *
   * When omitted, the driver is auto-detected at runtime: `"pg"` is preferred,
   * falling back to `"postgres"`. Set this explicitly to disambiguate when both
   * packages are installed.
   *
   * @default auto-detected ("pg" preferred, then "postgres")
   */
  driver?: "pg" | "postgres";

  /**
   * PostgreSQL schemas to introspect. Defaults to `["public"]`.
   *
   * @example ["public", "auth"]
   */
  schemas?: string[];

  output: {
    /** Absolute or cwd-relative path for the generated database types file. */
    database: string;

    /**
     * Absolute or cwd-relative path for the generated enum types file.
     * If omitted, enums are written into the same file as the database types.
     */
    enums?: string;

    /**
     * Module specifier used to import enum types inside the generated database
     * file (e.g. `"@my-app/shared"`).
     *
     * Only relevant when `enums` points to a separate file.
     * If omitted, the generator derives a relative import path automatically.
     */
    enumsImportPath?: string;
  };

  /**
   * When `true`, database views are introspected and included in the generated
   * `Database` interface as read-only types (`Selectable` only, no `Insertable`
   * or `Updateable`, since PostgreSQL does not allow inserts/updates on views).
   *
   * @default false
   */
  views?: boolean;

  overrides?: {
    /**
     * Map of `"table.column"` or `"view.column"` keys to TypeScript type
     * strings that replace the inferred type in the generated interface.
     *
     * @example { "books.type": '"book"' }
     */
    columns?: Record<string, string>;
  };
}

// ---------------------------------------------------------------------------
// Database introspection
// ---------------------------------------------------------------------------

interface ColumnMetadata {
  name: string;
  dataType: string;
  isNullable: boolean;
  hasDefaultValue: boolean;
  isGenerated?: boolean;
  overrideType?: string;
}

interface TableMetadata {
  name: string;
  columns: ColumnMetadata[];
}

interface ViewMetadata {
  name: string;
  columns: ColumnMetadata[];
}

interface EnumType {
  name: string;
  values: string[];
}

const TYPE_MAPPING: Record<string, string> = {
  int2: "number",
  int4: "number",
  int8: "number",
  integer: "number",
  smallint: "number",
  bigint: "number",
  decimal: "number",
  numeric: "number",
  real: "number",
  "double precision": "number",
  float4: "number",
  float8: "number",
  money: "number",

  varchar: "string",
  char: "string",
  text: "string",
  citext: "string",
  uuid: "string",

  bool: "boolean",
  boolean: "boolean",

  json: "unknown",
  jsonb: "unknown",

  date: "Date",
  timestamp: "Date",
  timestamptz: "Date",
  "timestamp with time zone": "Date",
  "timestamp without time zone": "Date",
  time: "string",
  timetz: "string",
  interval: "string",

  bytea: "Buffer",

  _int2: "number[]",
  _int4: "number[]",
  _int8: "number[]",
  _text: "string[]",
  _varchar: "string[]",
  _uuid: "string[]",
};

async function canImport(specifier: string): Promise<boolean> {
  try {
    await import(specifier);
    return true;
  } catch {
    return false;
  }
}

async function resolveDriver(
  preferred: KysforgePgConfig["driver"],
): Promise<"pg" | "postgres"> {
  if (preferred) {
    if (!(await canImport(preferred))) {
      throw new Error(
        `kysforge: driver "${preferred}" is configured but the package is not installed. Run \`npm install ${preferred}\`.`,
      );
    }
    return preferred;
  }

  if (await canImport("pg")) {
    return "pg";
  }
  if (await canImport("postgres")) {
    return "postgres";
  }

  throw new Error(
    'kysforge: no PostgreSQL driver found. Install either "pg" or "postgres" to run codegen.',
  );
}

async function createDialect(config: KysforgePgConfig): Promise<Dialect> {
  const { connection } = config;
  const driver = await resolveDriver(config.driver);

  if (driver === "pg") {
    const { PostgresDialect } = await import("kysely");
    const { Pool } = await import("pg");
    return new PostgresDialect({
      pool: new Pool({
        host: connection.host,
        port: connection.port ?? 5432,
        database: connection.database,
        user: connection.user,
        password: connection.password,
        max: 1,
      }),
    });
  }

  const { PostgresJSDialect } = await import("kysely-postgres-js");
  const { default: postgres } = await import("postgres");
  return new PostgresJSDialect({
    postgres: postgres({
      host: connection.host,
      port: connection.port ?? 5432,
      database: connection.database,
      user: connection.user,
      password: connection.password,
      max: 1,
    }),
  });
}

async function createDbConnection(
  config: KysforgePgConfig,
): Promise<Kysely<any>> {
  return new Kysely<any>({ dialect: await createDialect(config) });
}

async function getGeneratedColumns(
  db: Kysely<any>,
  schemas: string[],
): Promise<Map<string, boolean>> {
  const rows = await db
    .selectFrom("information_schema.columns as c")
    .select([
      "c.table_schema as table_schema",
      "c.table_name as table_name",
      "c.column_name as column_name",
      "c.is_generated as is_generated",
    ])
    .where("c.table_schema", "in", schemas)
    .execute();

  const map = new Map<string, boolean>();
  for (const row of rows as any[]) {
    map.set(
      `${row.table_schema}.${row.table_name}.${row.column_name}`,
      row.is_generated === "ALWAYS",
    );
  }
  return map;
}

async function getEnumTypes(
  db: Kysely<any>,
  schemas: string[],
): Promise<EnumType[]> {
  const result = await db
    .selectFrom("pg_type as t")
    .innerJoin("pg_enum as e", "e.enumtypid", "t.oid")
    .innerJoin("pg_namespace as n", "n.oid", "t.typnamespace")
    .select(["t.typname as name", "e.enumlabel as value"])
    .where("n.nspname", "in", schemas)
    .orderBy("t.typname")
    .orderBy("e.enumsortorder")
    .execute();

  const enumMap = new Map<string, string[]>();
  for (const row of result as any[]) {
    if (!enumMap.has(row.name)) enumMap.set(row.name, []);
    enumMap.get(row.name)?.push(row.value);
  }

  return Array.from(enumMap.entries()).map(([name, values]) => ({
    name,
    values,
  }));
}

async function introspectDatabase(
  db: Kysely<any>,
  config: KysforgePgConfig,
): Promise<{
  tables: TableMetadata[];
  enums: EnumType[];
  views: ViewMetadata[];
}> {
  const schemas = config.schemas ?? ["public"];

  const viewRows = await db
    .selectFrom("information_schema.tables as t")
    .select(["t.table_name as name", "t.table_schema as schema"])
    .where("t.table_schema", "in", schemas)
    .where("t.table_type", "=", "VIEW")
    .orderBy("t.table_name")
    .execute();
  const viewNames = new Set((viewRows as any[]).map((r) => r.name));

  const allTables = await db.introspection.getTables();
  const enumTypes = await getEnumTypes(db, schemas);
  const generatedMap = await getGeneratedColumns(db, schemas);

  const tables = allTables.filter(
    (table) =>
      schemas.includes(table.schema ?? "public") && !viewNames.has(table.name),
  );

  const tableMetadata: TableMetadata[] = tables.map((table) => ({
    name: table.name,
    columns: table.columns.map((col) => ({
      name: col.name,
      dataType: col.dataType,
      isNullable: col.isNullable,
      hasDefaultValue: col.hasDefaultValue,
      isGenerated:
        generatedMap.get(
          `${table.schema ?? "public"}.${table.name}.${col.name}`,
        ) ?? false,
      overrideType: config.overrides?.columns?.[`${table.name}.${col.name}`],
    })),
  }));

  let views: ViewMetadata[] = [];
  if (config.views && viewRows.length > 0) {
    const colRows = await db
      .selectFrom("information_schema.columns as c")
      .select([
        "c.table_schema as table_schema",
        "c.table_name as table_name",
        "c.column_name as column_name",
        "c.udt_name as data_type",
        "c.is_nullable as is_nullable",
      ])
      .where("c.table_schema", "in", schemas)
      .where("c.table_name", "in", Array.from(viewNames))
      .orderBy("c.table_name")
      .orderBy("c.ordinal_position")
      .execute();

    views = viewRows.map((view) => ({
      name: view.name,
      columns: colRows
        .filter(
          (c) => c.table_name === view.name && c.table_schema === view.schema,
        )
        .map((c) => ({
          name: c.column_name,
          dataType: c.data_type,
          isNullable: c.is_nullable === "YES",
          hasDefaultValue: false,
          isGenerated: false,
          overrideType:
            config.overrides?.columns?.[`${view.name}.${c.column_name}`],
        })),
    }));
  }

  return { tables: tableMetadata, enums: enumTypes, views };
}

// ---------------------------------------------------------------------------
// Code generation
// ---------------------------------------------------------------------------

function toPascalCase(str: string): string {
  return str
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
}

function toEnumKey(value: string): string {
  return value
    .split(/[-_]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join("");
}

function mapDataType(
  dataType: string,
  enumTypes: EnumType[],
  warnings: string[],
): string {
  const enumType = enumTypes.find((e) => e.name === dataType);
  if (enumType) {
    return toPascalCase(enumType.name);
  }

  const mapped = TYPE_MAPPING[dataType.toLowerCase()];
  if (mapped) {
    return mapped;
  }

  warnings.push(`Unknown data type "${dataType}" - defaulting to "unknown"`);
  return "unknown";
}

function isTimestampColumn(col: ColumnMetadata): boolean {
  return (
    col.hasDefaultValue &&
    (col.name === "created_at" ||
      col.name === "updated_at" ||
      col.name === "deleted_at")
  );
}

function generateEnumFile(enums: EnumType[]): string {
  let out = `// Auto-generated by kysforge. Do not edit manually.\n`;
  out += `// Generated at: ${new Date().toISOString()}\n\n`;

  if (enums.length === 0) {
    out += `// No enums found in database\n`;
    return out;
  }

  for (const e of enums) {
    const name = toPascalCase(e.name);
    out += `export const ${name} = {\n`;
    for (const v of e.values) out += `  ${toEnumKey(v)}: "${v}",\n`;
    out += `} as const;\n\n`;
    out += `export type ${name} = (typeof ${name})[keyof typeof ${name}];\n\n`;
  }

  return out;
}

function generateDatabaseFile(
  tables: TableMetadata[],
  enums: EnumType[],
  config: KysforgePgConfig,
  warnings: string[],
  views: ViewMetadata[] = [],
): string {
  const enumsImportPath = config.output.enumsImportPath;

  let out = `// Auto-generated by kysforge. Do not edit manually.\n`;
  out += `// Generated at: ${new Date().toISOString()}\n\n`;

  out += `import type { ColumnType, Generated, Insertable, Selectable, Updateable } from "kysely";\n`;

  if (enums.length > 0) {
    const names = enums.map((e) => toPascalCase(e.name)).sort();
    if (config.output.enums) {
      // Derive a relative import path if enumsImportPath is not set
      const importFrom =
        enumsImportPath ??
        (() => {
          const dbDir = nodePath.dirname(
            nodePath.resolve(process.cwd(), config.output.database),
          );
          const enumsAbs = nodePath.resolve(process.cwd(), config.output.enums);
          let rel = nodePath.relative(dbDir, enumsAbs).replace(/\.ts$/, ".js");
          if (!rel.startsWith(".")) {
            rel = `./${rel}`;
          }
          return rel;
        })();
      out += `\nimport type { ${names.join(", ")} } from "${importFrom}";\n`;
    } else {
      // Inline enum types
      out += `\n${generateEnumFile(enums)}`;
    }
  }

  out += `\n// ====================================\n`;
  out += `// Table Interfaces\n`;
  out += `// ====================================\n\n`;

  for (const table of tables) {
    const tableName = toPascalCase(table.name);
    const ifaceName = `${tableName}Table`;

    out += `export interface ${ifaceName} {\n`;
    for (const col of table.columns) {
      const tsType = mapDataType(col.dataType, enums, warnings);
      const selectType = col.overrideType ?? tsType;
      const nullable = col.isNullable ? " | null" : "";
      const isTs = isTimestampColumn(col);

      if (isTs && col.name === "created_at") {
        out += `  ${col.name}: ColumnType<Date${nullable}, string | Date | undefined, never>;`;
      } else if (isTs) {
        out += `  ${col.name}: ColumnType<Date${nullable}, string | Date | undefined, string | Date${nullable}>;`;
      } else if (col.isGenerated) {
        out += `  ${col.name}: ColumnType<${selectType}${nullable}, never, never>;`;
      } else if (col.hasDefaultValue) {
        out += `  ${col.name}: Generated<${selectType}${nullable}>;`;
      } else {
        out += `  ${col.name}: ${selectType}${nullable};`;
      }

      if (col.overrideType) {
        out += ` // codegen override - original: '${tsType}'`;
      }
      out += "\n";
    }
    out += `}\n\n`;

    const singular = pluralize.singular(tableName);
    out += `export type ${singular} = Selectable<${ifaceName}>;\n`;
    out += `export type New${singular} = Insertable<${ifaceName}>;\n`;
    out += `export type ${singular}Update = Updateable<${ifaceName}>;\n\n`;
  }

  if (views.length > 0) {
    out += `// ====================================\n`;
    out += `// View Interfaces (read-only)\n`;
    out += `// ====================================\n\n`;

    for (const view of views) {
      const viewName = toPascalCase(view.name);
      const ifaceName = `${viewName}View`;

      out += `export interface ${ifaceName} {\n`;
      for (const col of view.columns) {
        const tsType = mapDataType(col.dataType, enums, warnings);
        const selectType = col.overrideType ?? tsType;
        const nullable = col.isNullable ? " | null" : "";
        out += `  ${col.name}: ${selectType}${nullable};`;
        if (col.overrideType) {
          out += ` // codegen override - original: '${tsType}'`;
        }
        out += "\n";
      }
      out += `}\n\n`;

      const singular = pluralize.singular(viewName);
      out += `export type ${singular} = Selectable<${ifaceName}>;\n\n`;
    }
  }

  out += `// ====================================\n`;
  out += `// Database Interface\n`;
  out += `// ====================================\n\n`;
  out += `export interface Database {\n`;
  for (const table of tables) {
    out += `  ${table.name}: ${toPascalCase(table.name)}Table;\n`;
  }
  for (const view of views) {
    out += `  ${view.name}: ${toPascalCase(view.name)}View;\n`;
  }
  out += `}\n`;

  return out;
}

// ---------------------------------------------------------------------------
// runner
// ---------------------------------------------------------------------------

export interface PgCodegenResult {
  tables: number;
  enums: number;
  views: number;
  schemas: string[];
  databasePath: string;
  enumsPath?: string;
  warnings: string[];
}

export async function pgCodegen(
  config: KysforgePgConfig,
): Promise<PgCodegenResult> {
  const db = await createDbConnection(config);
  const warnings: string[] = [];

  try {
    const schemas = config.schemas ?? ["public"];
    const { tables, enums, views } = await introspectDatabase(db, config);

    let enumsPath: string | undefined;
    if (config.output.enums) {
      enumsPath = nodePath.resolve(process.cwd(), config.output.enums);
      writeFileSync(enumsPath, generateEnumFile(enums), "utf-8");
    }

    const databasePath = nodePath.resolve(
      process.cwd(),
      config.output.database,
    );
    writeFileSync(
      databasePath,
      generateDatabaseFile(tables, enums, config, warnings, views),
      "utf-8",
    );

    return {
      tables: tables.length,
      enums: enums.length,
      views: views.length,
      schemas,
      databasePath,
      enumsPath,
      warnings,
    };
  } finally {
    await db.destroy();
  }
}
