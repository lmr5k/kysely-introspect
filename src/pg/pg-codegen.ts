/** biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any, schema is unknown at codegen time */

import { writeFileSync } from "node:fs";
import * as nodePath from "node:path";
import { type Dialect, Kysely } from "kysely";
import pluralize from "pluralize";
import {
  getDeclaredNames,
  toEnumEntries,
  toPascalCase,
  toPropertyKey,
} from "../shared/naming.js";
import { renderTypeImports, type TypeImport } from "../shared/type-imports.js";
import {
  type ColumnTraits,
  getSelectType,
  isTimestampColumn,
  renderTableColumnType,
  type TypeOverride,
} from "../shared/type-overrides.js";

import {
  findDuplicateNames,
  findUnmatchedOverrides,
} from "../shared/warnings.js";

export type { TypeImport, TypeOverride };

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
   * or `Updateable`), even if PostgreSQL could update them. Materialized views
   * are not included.
   *
   * @default false
   */
  views?: boolean;

  /**
   * Type imports to add to the generated database file, so overrides can refer
   * to types of your own.
   *
   * @example [{ from: "./json.types.js", types: ["Json"] }]
   */
  imports?: TypeImport[];

  /**
   * Replacements for inferred types. `columns` wins over `types`, which wins
   * over the built-in mapping. Overridden columns do not produce an unknown
   * data type warning.
   */
  overrides?: {
    /**
     * Map of `"table.column"` or `"view.column"` keys to the type that replaces
     * the inferred one.
     *
     * @example { "books.type": '"book"' }
     */
    columns?: Record<string, TypeOverride>;

    /**
     * Map of PostgreSQL type names to the type used for all their columns.
     * Accepts built-in types (`"int8"` or `"bigint"`), extension types, enums
     * and domains. Array types are separate types with their own key
     * (`"jsonb[]"`). A domain without a key of its own uses the one of its
     * base type.
     *
     * @example { jsonb: { select: "Json", insert: "string", update: "string" } }
     */
    types?: Record<string, TypeOverride>;
  };
}

// ---------------------------------------------------------------------------
// Database introspection
// ---------------------------------------------------------------------------

interface ColumnMetadata extends ColumnTraits {
  name: string;
  dataType: string;
  /** For a domain the type it is based on, otherwise the same as `dataType`. */
  baseType: string;
  columnOverride?: TypeOverride;
  typeOverride?: TypeOverride;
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

const INT8 = "string | number | bigint";

/**
 * Types as returned by both `pg` and `postgres`, by `pg_type.typname`. Types
 * the drivers return differently (`interval`, `point`, `circle`, `numeric[]`)
 * are left out on purpose.
 */
const TYPE_MAPPING: Record<string, TypeOverride> = {
  int2: "number",
  int4: "number",
  int8: { select: "string", insert: INT8, update: INT8 },
  float4: "number",
  float8: "number",
  numeric: {
    select: "string",
    insert: "string | number",
    update: "string | number",
  },
  money: {
    select: "string",
    insert: "string | number",
    update: "string | number",
  },
  oid: "number",

  char: "string",
  bpchar: "string",
  varchar: "string",
  text: "string",
  citext: "string",
  name: "string",
  uuid: "string",
  xml: "string",
  bit: "string",
  varbit: "string",
  tsvector: "string",
  tsquery: "string",

  bool: "boolean",

  json: "unknown",
  jsonb: "unknown",

  date: "Date",
  timestamp: "Date",
  timestamptz: "Date",
  time: "string",
  timetz: "string",

  bytea: "Buffer",

  inet: "string",
  cidr: "string",
  macaddr: "string",
  macaddr8: "string",

  box: "string",
  line: "string",
  lseg: "string",
  path: "string",
  polygon: "string",

  int4range: "string",
  int8range: "string",
  numrange: "string",
  daterange: "string",
  tsrange: "string",
  tstzrange: "string",

  _int2: "number[]",
  _int4: "number[]",
  _int8: {
    select: "string[]",
    insert: "(string | number)[]",
    update: "(string | number)[]",
  },
  _float4: "number[]",
  _float8: "number[]",
  _money: {
    select: "string[]",
    insert: "(string | number)[]",
    update: "(string | number)[]",
  },
  _oid: "number[]",
  _bpchar: "string[]",
  _varchar: "string[]",
  _text: "string[]",
  _uuid: "string[]",
  _bool: "boolean[]",
  _json: "unknown[]",
  _jsonb: "unknown[]",
  _date: "Date[]",
  _timestamp: "Date[]",
  _timestamptz: "Date[]",
  _time: "string[]",
  _timetz: "string[]",
  _bytea: "Buffer[]",
  _inet: "string[]",
  _cidr: "string[]",
  _macaddr: "string[]",
  _numrange: "string[]",
};

const TYPE_ALIASES: Record<string, string> = {
  smallint: "int2",
  integer: "int4",
  int: "int4",
  bigint: "int8",
  decimal: "numeric",
  real: "float4",
  float: "float8",
  "double precision": "float8",
  boolean: "bool",
  "character varying": "varchar",
  character: "bpchar",
  char: "bpchar",
  "bit varying": "varbit",
  "time without time zone": "time",
  "time with time zone": "timetz",
  "timestamp without time zone": "timestamp",
  "timestamp with time zone": "timestamptz",
};

function toCatalogTypeName(typeName: string): string {
  const name = typeName.trim();
  if (name.endsWith("[]")) return `_${toCatalogTypeName(name.slice(0, -2))}`;
  return TYPE_ALIASES[name.toLowerCase()] ?? name;
}

function createTypeOverrides(
  config: KysforgePgConfig,
): Map<string, TypeOverride> {
  const overrides = new Map<string, TypeOverride>();
  for (const [key, override] of Object.entries(config.overrides?.types ?? {})) {
    const name = toCatalogTypeName(key);
    if (overrides.has(name)) {
      throw new Error(
        `kysforge: overrides.types contains more than one entry for the type "${name}".`,
      );
    }
    overrides.set(name, override);
  }
  return overrides;
}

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

interface ColumnDetails {
  isGenerated: boolean;
  identity?: "ALWAYS" | "BY DEFAULT";
  /** For a domain the type it is based on, otherwise the column's own type. */
  baseType: string;
}

async function getColumnDetails(
  db: Kysely<any>,
  schemas: string[],
): Promise<Map<string, ColumnDetails>> {
  const rows = await db
    .selectFrom("information_schema.columns as c")
    .select([
      "c.table_schema as table_schema",
      "c.table_name as table_name",
      "c.column_name as column_name",
      "c.is_generated as is_generated",
      "c.identity_generation as identity_generation",
      "c.udt_name as base_type",
    ])
    .where("c.table_schema", "in", schemas)
    .execute();

  const map = new Map<string, ColumnDetails>();
  for (const row of rows as any[]) {
    map.set(`${row.table_schema}.${row.table_name}.${row.column_name}`, {
      isGenerated: row.is_generated === "ALWAYS",
      identity: row.identity_generation ?? undefined,
      baseType: row.base_type,
    });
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

async function findMissingTypes(
  db: Kysely<any>,
  typeNames: string[],
): Promise<string[]> {
  if (typeNames.length === 0) return [];
  const rows = await db
    .selectFrom("pg_type as t")
    .select("t.typname as name")
    .where("t.typname", "in", typeNames)
    .execute();
  const existing = new Set((rows as any[]).map((row) => row.name));
  return typeNames.filter((name) => !existing.has(name));
}

async function introspectDatabase(
  db: Kysely<any>,
  config: KysforgePgConfig,
  warnings: string[],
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
  const columnDetails = await getColumnDetails(db, schemas);
  const typeOverrides = createTypeOverrides(config);
  for (const name of await findMissingTypes(db, [...typeOverrides.keys()])) {
    warnings.push(
      `Override for type "${name}" has no effect - the database has no such type`,
    );
  }

  const tables = allTables.filter(
    (table) =>
      schemas.includes(table.schema ?? "public") && !viewNames.has(table.name),
  );

  const tableMetadata: TableMetadata[] = tables.map((table) => ({
    name: table.name,
    columns: table.columns.map((col) => {
      const details = columnDetails.get(
        `${table.schema ?? "public"}.${table.name}.${col.name}`,
      );
      return {
        name: col.name,
        dataType: col.dataType,
        baseType: details?.baseType ?? col.dataType,
        isNullable: col.isNullable,
        hasDefaultValue: col.hasDefaultValue,
        isGenerated: details?.isGenerated ?? false,
        identity: details?.identity,
        columnOverride:
          config.overrides?.columns?.[`${table.name}.${col.name}`],
        typeOverride:
          typeOverrides.get(col.dataType) ??
          typeOverrides.get(details?.baseType ?? col.dataType),
      };
    }),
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
        "c.domain_name as domain_name",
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
          baseType: c.data_type,
          isNullable: c.is_nullable === "YES",
          hasDefaultValue: false,
          isGenerated: false,
          columnOverride:
            config.overrides?.columns?.[`${view.name}.${c.column_name}`],
          typeOverride:
            typeOverrides.get(c.domain_name) ?? typeOverrides.get(c.data_type),
        })),
    }));
  }

  return { tables: tableMetadata, enums: enumTypes, views };
}

// ---------------------------------------------------------------------------
// Code generation
// ---------------------------------------------------------------------------

function mapDataType(
  dataType: string,
  enumTypes: EnumType[],
): TypeOverride | undefined {
  const enumType = enumTypes.find((e) => e.name === dataType);
  return enumType ? toPascalCase(enumType.name) : TYPE_MAPPING[dataType];
}

function resolveInferredType(
  col: ColumnMetadata,
  enumTypes: EnumType[],
  warnings: string[],
): TypeOverride {
  const mapped =
    mapDataType(col.dataType, enumTypes) ??
    mapDataType(col.baseType, enumTypes);
  if (mapped) {
    return mapped === "Date" && isTimestampColumn(col)
      ? { select: "Date", insert: "string | Date", update: "string | Date" }
      : mapped;
  }

  if (!col.columnOverride && !col.typeOverride) {
    warnings.push(
      `Unknown data type "${col.dataType}" - defaulting to "unknown"`,
    );
  }
  return "unknown";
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
    for (const [key, value] of toEnumEntries(e.values)) {
      out += `  ${toPropertyKey(key)}: ${JSON.stringify(value)},\n`;
    }
    out += `} as const;\n\n`;
    out += `export type ${name} = (typeof ${name})[keyof typeof ${name}];\n\n`;
  }

  return out;
}

function getRelativeImportPath(fromFile: string, toFile: string): string {
  const fromDir = nodePath.dirname(nodePath.resolve(process.cwd(), fromFile));
  const relative = nodePath
    .relative(fromDir, nodePath.resolve(process.cwd(), toFile))
    .replace(/\.ts$/, ".js");
  return relative.startsWith(".") ? relative : `./${relative}`;
}

function generateDatabaseFile(
  tables: TableMetadata[],
  enums: EnumType[],
  config: KysforgePgConfig,
  warnings: string[],
  views: ViewMetadata[] = [],
): string {
  let out = `// Auto-generated by kysforge. Do not edit manually.\n`;
  out += `// Generated at: ${new Date().toISOString()}\n\n`;

  const inlineEnums = enums.length > 0 && !config.output.enums;
  const enumImport: TypeImport[] =
    enums.length > 0 && config.output.enums
      ? [
          {
            from:
              config.output.enumsImportPath ??
              getRelativeImportPath(
                config.output.database,
                config.output.enums,
              ),
            types: enums.map((e) => toPascalCase(e.name)).sort(),
          },
        ]
      : [];
  out += renderTypeImports(
    enumImport,
    config.imports ?? [],
    getDeclaredNames(tables, views, inlineEnums ? enums : []),
  );

  if (inlineEnums) {
    out += `\n${generateEnumFile(enums)}`;
  }

  out += `\n// ====================================\n`;
  out += `// Table Interfaces\n`;
  out += `// ====================================\n\n`;

  for (const table of tables) {
    const tableName = toPascalCase(table.name);
    const ifaceName = `${tableName}Table`;

    out += `export interface ${ifaceName} {\n`;
    for (const col of table.columns) {
      const tsType = resolveInferredType(col, enums, warnings);
      out += `  ${toPropertyKey(col.name)}: ${renderTableColumnType(col, tsType)};`;

      if (col.columnOverride) {
        out += ` // codegen override - original: '${getSelectType(tsType)}'`;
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
        const tsType = resolveInferredType(col, enums, warnings);
        const selectType = getSelectType(
          col.columnOverride ?? col.typeOverride ?? tsType,
        );
        const nullable = col.isNullable ? " | null" : "";
        out += `  ${toPropertyKey(col.name)}: ${selectType}${nullable};`;
        if (col.columnOverride) {
          out += ` // codegen override - original: '${getSelectType(tsType)}'`;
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
    out += `  ${toPropertyKey(table.name)}: ${toPascalCase(table.name)}Table;\n`;
  }
  for (const view of views) {
    out += `  ${toPropertyKey(view.name)}: ${toPascalCase(view.name)}View;\n`;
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
    const { tables, enums, views } = await introspectDatabase(
      db,
      config,
      warnings,
    );

    warnings.push(
      ...findUnmatchedOverrides(config.overrides?.columns, [
        ...tables,
        ...views,
      ]),
      ...findDuplicateNames(getDeclaredNames(tables, views, enums)),
    );
    const databaseFile = generateDatabaseFile(
      tables,
      enums,
      config,
      warnings,
      views,
    );

    let enumsPath: string | undefined;
    if (config.output.enums) {
      enumsPath = nodePath.resolve(process.cwd(), config.output.enums);
      writeFileSync(enumsPath, generateEnumFile(enums), "utf-8");
    }

    const databasePath = nodePath.resolve(
      process.cwd(),
      config.output.database,
    );
    writeFileSync(databasePath, databaseFile, "utf-8");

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
