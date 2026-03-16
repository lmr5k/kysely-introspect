/**
 * Configuration for the kysely-pg codegen command.
 *
 * Create a `kysely-pg.config.js` (ESM) file in your project root that exports
 * a default object satisfying this interface.
 *
 * @example
 * ```js
 * // kysely-pg.config.js
 * export default {
 *   output: {
 *     database: './src/database.generated.ts',
 *     enums: './src/enums.generated.ts',
 *     enumsImportPath: '@my-app/shared',
 *   },
 *   overrides: {
 *     columns: {
 *       'books.type': '"book"',
 *     },
 *   },
 * };
 * ```
 */
export interface KyselyPgConfig {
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

  overrides?: {
    /**
     * Map of `"table.column"` keys to TypeScript type strings that replace the
     * inferred type in the generated Selectable interface.
     *
     * @example { "books.type": '"book"' }
     */
    columns?: Record<string, string>;
  };
}
