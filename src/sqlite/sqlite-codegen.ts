/** biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any, schema is unknown at codegen time */

import { existsSync, writeFileSync } from "node:fs";
import * as nodePath from "node:path";
import { Kysely, sql } from "kysely";
import pluralize from "pluralize";
import {
  getDeclaredNames,
  toPascalCase,
  toPropertyKey,
} from "../shared/naming.js";
import { renderTypeImports, type TypeImport } from "../shared/type-imports.js";
import {
  type ColumnTraits,
  composeColumnType,
  composeTypeOverride,
  getSelectType,
  ignoredTimestampOverride,
  isTimestampColumn,
  type TypeOverride,
} from "../shared/type-overrides.js";
import {
  findDuplicateNames,
  findUnmatchedOverrides,
} from "../shared/warnings.js";
import { NodeSqliteDialect } from "./node-sqlite-kysely/node-sqlite-dialect.js";

export type { TypeImport, TypeOverride };

// ---------------------------------------------------------------------------
// Config for introspection + codegen
// ---------------------------------------------------------------------------

export interface KysforgeSqliteConfig {
  /**
   * Path to the SQLite database file.
   */
  databasePath: string;

  output: {
    /** Absolute or cwd-relative path for the generated database types file. */
    database: string;
  };

  /**
   * When `true`, database views are introspected and included in the generated
   * `Database` interface as read-only types (`Selectable` only, no `Insertable`
   * or `Updateable`, since SQLite views are read-only by default).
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
     * Map of declared types to the type used for all their columns, regardless
     * of case. A size is ignored unless the key has one: `"varchar"` covers
     * `VARCHAR(36)`, but `"varchar(36)"` wins over it. Columns declared without
     * a type count as `"blob"`.
     *
     * @example { json: { select: "Json", insert: "string", update: "string" } }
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

const TYPE_MAPPING: Record<string, string> = {
  integer: "number",
  int: "number",
  tinyint: "number",
  smallint: "number",
  mediumint: "number",
  bigint: "number",
  "unsigned big int": "number",
  int2: "number",
  int8: "number",

  real: "number",
  double: "number",
  "double precision": "number",
  float: "number",
  numeric: "number",
  decimal: "number",

  text: "string",
  character: "string",
  varchar: "string",
  "varying character": "string",
  nchar: "string",
  "native character": "string",
  nvarchar: "string",
  clob: "string",

  blob: "Buffer",
};

function normalizeType(declaredType: string): string {
  return declaredType.toLowerCase().trim();
}

/** Looks up the type as declared, then without a size like `(255)`. */
function findByType<T>(
  entries: Map<string, T>,
  declaredType: string,
): T | undefined {
  const name = normalizeType(declaredType);
  return (
    entries.get(name) ??
    entries.get(name.replace(/\s*\([^)]*\)\s*/g, "").trim())
  );
}

const BUILT_IN_TYPES = new Map(Object.entries(TYPE_MAPPING));

function createTypeOverrides(
  config: KysforgeSqliteConfig,
): Map<string, TypeOverride> {
  const overrides = new Map<string, TypeOverride>();
  for (const [key, override] of Object.entries(config.overrides?.types ?? {})) {
    const name = normalizeType(key);
    if (overrides.has(name)) {
      throw new Error(
        `kysforge: overrides.types contains more than one entry for the type "${name}".`,
      );
    }
    overrides.set(name, override);
  }
  return overrides;
}

function resolveInferredType(col: ColumnMetadata, warnings: string[]): string {
  const mapped = findByType(BUILT_IN_TYPES, col.dataType);
  if (mapped) return mapped;

  if (!col.columnOverride && !col.typeOverride) {
    warnings.push(
      `Unknown data type "${col.dataType}", defaulting to "unknown"`,
    );
  }
  return "unknown";
}

function createDbConnection(config: KysforgeSqliteConfig): Kysely<any> {
  const resolved = nodePath.resolve(process.cwd(), config.databasePath);
  // node:sqlite would create the file.
  if (!existsSync(resolved)) {
    throw new Error(`kysforge: database file "${resolved}" does not exist.`);
  }
  return new Kysely<any>({
    dialect: new NodeSqliteDialect(resolved),
  });
}

interface RawColumnRow {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
  hidden: number;
}

async function getColumns(
  db: Kysely<any>,
  objectName: string,
): Promise<Omit<ColumnMetadata, "columnOverride" | "typeOverride">[]> {
  // `pragma_table_xinfo` is like `pragma_table_info` but also returns
  // hidden/generated columns, with `hidden` indicating:
  //   0 = normal column
  //   1 = hidden column in a virtual table
  //   2 = STORED generated column
  //   3 = VIRTUAL generated column
  const result = await sql<RawColumnRow>`
    SELECT cid, name, type, "notnull", dflt_value, pk, hidden
    FROM pragma_table_xinfo(${objectName})
    ORDER BY cid
  `.execute(db);

  return result.rows
    .filter((c) => c.hidden !== 1) // hide virtual-table hidden columns
    .map((c) => {
      const isGenerated = c.hidden === 2 || c.hidden === 3;
      // An INTEGER PRIMARY KEY is auto-assigned a rowid when omitted,
      // and explicit DEFAULTs are exposed via `dflt_value`.
      const hasDefaultValue =
        c.dflt_value !== null || (c.pk === 1 && /int/i.test(c.type));

      return {
        name: c.name,
        dataType: c.type || "blob",
        isNullable: c.notnull === 0 && c.pk === 0,
        hasDefaultValue,
        isGenerated,
      };
    });
}

async function introspectDatabase(
  db: Kysely<any>,
  config: KysforgeSqliteConfig,
): Promise<{
  tables: TableMetadata[];
  views: ViewMetadata[];
}> {
  const objectRows = await sql<{ name: string; type: string }>`
    SELECT name, type
    FROM sqlite_master
    WHERE type IN ('table', 'view')
      AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `.execute(db);

  const tableNames = objectRows.rows
    .filter((r) => r.type === "table")
    .map((r) => r.name);
  const viewNames = objectRows.rows
    .filter((r) => r.type === "view")
    .map((r) => r.name);

  const typeOverrides = createTypeOverrides(config);
  const getColumnMetadata = async (
    objectName: string,
  ): Promise<ColumnMetadata[]> =>
    (await getColumns(db, objectName)).map((col) => ({
      ...col,
      columnOverride: config.overrides?.columns?.[`${objectName}.${col.name}`],
      typeOverride: findByType(typeOverrides, col.dataType),
    }));

  const tables: TableMetadata[] = [];
  for (const name of tableNames) {
    tables.push({ name, columns: await getColumnMetadata(name) });
  }

  const views: ViewMetadata[] = [];
  if (config.views) {
    for (const name of viewNames) {
      views.push({ name, columns: await getColumnMetadata(name) });
    }
  }

  return { tables, views };
}

// ---------------------------------------------------------------------------
// Code generation
// ---------------------------------------------------------------------------

function renderTableColumnType(col: ColumnMetadata, tsType: string): string {
  if (typeof col.columnOverride === "object") {
    return composeColumnType(col.columnOverride, col);
  }
  if (!col.columnOverride && col.typeOverride) {
    return composeTypeOverride(col.typeOverride, col);
  }

  const nullable = col.isNullable ? " | null" : "";
  if (isTimestampColumn(col)) {
    return col.name === "created_at"
      ? `ColumnType<string${nullable}, string | undefined, never>`
      : `ColumnType<string${nullable}, string | undefined, string${nullable}>`;
  }
  return composeColumnType(col.columnOverride ?? tsType, col);
}

function generateDatabaseFile(
  tables: TableMetadata[],
  config: KysforgeSqliteConfig,
  warnings: string[],
  views: ViewMetadata[] = [],
): string {
  let out = `// Auto-generated by kysforge. Do not edit manually.\n`;
  out += `// Generated at: ${new Date().toISOString()}\n\n`;

  out += renderTypeImports(
    [],
    config.imports ?? [],
    getDeclaredNames(tables, views),
  );

  out += `\n// ====================================\n`;
  out += `// Table Interfaces\n`;
  out += `// ====================================\n\n`;

  for (const table of tables) {
    const tableName = toPascalCase(table.name);
    const ifaceName = `${tableName}Table`;

    out += `export interface ${ifaceName} {\n`;
    for (const col of table.columns) {
      const tsType = resolveInferredType(col, warnings);
      out += `  ${toPropertyKey(col.name)}: ${renderTableColumnType(col, tsType)};`;

      if (col.columnOverride) {
        out += ` // codegen override - original: '${tsType}'`;
        if (typeof col.columnOverride === "string" && isTimestampColumn(col)) {
          warnings.push(ignoredTimestampOverride(`${table.name}.${col.name}`));
        }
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
        const tsType = resolveInferredType(col, warnings);
        const selectType = getSelectType(
          col.columnOverride ?? col.typeOverride ?? tsType,
        );
        const nullable = col.isNullable ? " | null" : "";
        out += `  ${toPropertyKey(col.name)}: ${selectType}${nullable};`;
        if (col.columnOverride) {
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

export interface SqliteCodegenResult {
  tables: number;
  views: number;
  databasePath: string;
  warnings: string[];
}

export async function sqliteCodegen(
  config: KysforgeSqliteConfig,
): Promise<SqliteCodegenResult> {
  const db = createDbConnection(config);
  const warnings: string[] = [];

  try {
    const { tables, views } = await introspectDatabase(db, config);

    warnings.push(
      ...findUnmatchedOverrides(config.overrides?.columns, [
        ...tables,
        ...views,
      ]),
      ...findDuplicateNames(getDeclaredNames(tables, views)),
    );
    const databasePath = nodePath.resolve(
      process.cwd(),
      config.output.database,
    );
    writeFileSync(
      databasePath,
      generateDatabaseFile(tables, config, warnings, views),
      "utf-8",
    );

    return {
      tables: tables.length,
      views: views.length,
      databasePath,
      warnings,
    };
  } finally {
    await db.destroy();
  }
}
