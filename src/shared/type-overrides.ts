/**
 * Replacement for an inferred type. A plain string is used for reading and
 * writing alike, the object form types both directions separately. Nullability,
 * defaults and generated columns are added by kysforge in either case, so the
 * types must not be a `ColumnType` or `Generated` themselves.
 *
 * Use `"never"` for `insert` or `update` to make a column read-only there.
 *
 * @example { select: "Json", insert: "string", update: "string" }
 */
export type TypeOverride =
  | string
  | { select: string; insert: string; update: string };

export interface ColumnTraits {
  isNullable: boolean;
  hasDefaultValue: boolean;
  isGenerated?: boolean;
  identity?: "ALWAYS" | "BY DEFAULT";
}

export function getSelectType(override: TypeOverride): string {
  return typeof override === "string" ? override : override.select;
}

export function composeColumnType(
  override: TypeOverride,
  column: ColumnTraits,
): string {
  const { select, insert, update } =
    typeof override === "string"
      ? { select: override, insert: override, update: override }
      : override;
  const nullable = column.isNullable ? " | null" : "";
  const selectType = `${select}${nullable}`;

  if (column.isGenerated || column.identity === "ALWAYS") {
    return `ColumnType<${selectType}, never, never>`;
  }

  const hasDefault = column.hasDefaultValue || column.identity !== undefined;
  if (select === insert && insert === update) {
    return hasDefault ? `Generated<${selectType}>` : selectType;
  }

  const optional = hasDefault || column.isNullable ? " | undefined" : "";
  const insertType =
    insert === "never" ? insert : `${insert}${nullable}${optional}`;
  const updateType = update === "never" ? update : `${update}${nullable}`;
  return `ColumnType<${selectType}, ${insertType}, ${updateType}>`;
}

/** Composes a type-wide override, keeping `created_at` immutable. */
export function composeTypeOverride(
  override: TypeOverride,
  column: ColumnTraits & { name: string },
): string {
  if (!isTimestampColumn(column) || column.name !== "created_at") {
    return composeColumnType(override, column);
  }
  const split =
    typeof override === "string"
      ? { select: override, insert: override }
      : override;
  return composeColumnType({ ...split, update: "never" }, column);
}

export function isTimestampColumn(
  column: ColumnTraits & { name: string },
): boolean {
  return (
    column.hasDefaultValue &&
    (column.name === "created_at" ||
      column.name === "updated_at" ||
      column.name === "deleted_at")
  );
}

export function ignoredTimestampOverride(key: string): string {
  return `Override for "${key}" has no effect - timestamp columns with a default only accept the { select, insert, update } form`;
}
