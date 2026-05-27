/** biome-ignore-all lint/suspicious/noExplicitAny: Kysely needs any, schema is unknown at codegen time */

import { writeFileSync } from "node:fs";
import * as nodePath from "node:path";
import { Kysely, sql } from "kysely";
import pluralize from "pluralize";
import { NodeSqliteDialect } from "./node-sqlite-kysely/node-sqlite-dialect.js";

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

function mapSqliteType(declaredType: string, warnings: string[]): string {
  const lower = declaredType.toLowerCase().trim();

  if (TYPE_MAPPING[lower]) return TYPE_MAPPING[lower];

  // Strip size/precision suffixes like `VARCHAR(255)` or `DECIMAL(10,2)`
  const base = lower.replace(/\s*\([^)]*\)\s*/g, "").trim();
  if (TYPE_MAPPING[base]) return TYPE_MAPPING[base];

  warnings.push(`Unknown data type "${declaredType}", defaulting to "unknown"`);
  return "unknown";
}

function createDbConnection(config: KysforgeSqliteConfig): Kysely<any> {
  const resolved = nodePath.resolve(process.cwd(), config.databasePath);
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
): Promise<Omit<ColumnMetadata, "overrideType">[]> {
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

  const tables: TableMetadata[] = [];
  for (const name of tableNames) {
    const cols = await getColumns(db, name);
    tables.push({
      name,
      columns: cols.map((c) => ({
        ...c,
        overrideType: config.overrides?.columns?.[`${name}.${c.name}`],
      })),
    });
  }

  const views: ViewMetadata[] = [];
  if (config.views) {
    for (const name of viewNames) {
      const cols = await getColumns(db, name);
      views.push({
        name,
        columns: cols.map((c) => ({
          ...c,
          overrideType: config.overrides?.columns?.[`${name}.${c.name}`],
        })),
      });
    }
  }

  return { tables, views };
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

function isTimestampColumn(col: ColumnMetadata): boolean {
  return (
    col.hasDefaultValue &&
    (col.name === "created_at" ||
      col.name === "updated_at" ||
      col.name === "deleted_at")
  );
}

function generateDatabaseFile(
  tables: TableMetadata[],
  warnings: string[],
  views: ViewMetadata[] = [],
): string {
  let out = `// Auto-generated by kysforge. Do not edit manually.\n`;
  out += `// Generated at: ${new Date().toISOString()}\n\n`;

  out += `import type { ColumnType, Generated, Insertable, Selectable, Updateable } from "kysely";\n`;

  out += `\n// ====================================\n`;
  out += `// Table Interfaces\n`;
  out += `// ====================================\n\n`;

  for (const table of tables) {
    const tableName = toPascalCase(table.name);
    const ifaceName = `${tableName}Table`;

    out += `export interface ${ifaceName} {\n`;
    for (const col of table.columns) {
      const tsType = mapSqliteType(col.dataType, warnings);
      const selectType = col.overrideType ?? tsType;
      const nullable = col.isNullable ? " | null" : "";
      const isTs = isTimestampColumn(col);

      if (isTs && col.name === "created_at") {
        out += `  ${col.name}: ColumnType<string${nullable}, string | undefined, never>;`;
      } else if (isTs) {
        out += `  ${col.name}: ColumnType<string${nullable}, string | undefined, string${nullable}>;`;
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
        const tsType = mapSqliteType(col.dataType, warnings);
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

    const databasePath = nodePath.resolve(
      process.cwd(),
      config.output.database,
    );
    writeFileSync(
      databasePath,
      generateDatabaseFile(tables, warnings, views),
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
