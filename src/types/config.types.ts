/**
 * Configuration for the kysforge codegen command.
 *
 * Create a `kysforge.config.js` (ESM) file in your project root that exports
 * a default object satisfying this interface.
 *
 * @example
 * ```js
 * // kysforge.config.js
 * export default {
 *   schemas: ["public", "auth"],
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
