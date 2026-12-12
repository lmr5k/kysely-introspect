/**
 * Replacement for an inferred type. A plain string is used for reading and
 * writing alike, the object form types both directions separately. Nullability,
 * defaults and generated columns are added by kysely-introspect in either case, so the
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

function composeColumnType(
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

/**
 * Composes the type of a table column. `created_at` columns with a default are
 * immutable unless their column override is in the object form.
 */
export function renderTableColumnType(
  column: ColumnTraits & {
    name: string;
    columnOverride?: TypeOverride;
    typeOverride?: TypeOverride;
  },
  inferredType: TypeOverride,
): string {
  const { columnOverride, typeOverride } = column;
  const type = columnOverride ?? typeOverride ?? inferredType;
  if (
    typeof columnOverride === "object" ||
    !isTimestampColumn(column) ||
    column.name !== "created_at"
  ) {
    return composeColumnType(type, column);
  }
  const { select, insert } =
    typeof type === "string" ? { select: type, insert: type } : type;
  return composeColumnType({ select, insert, update: "never" }, column);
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
