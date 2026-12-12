import pluralize from "pluralize";

export function toPascalCase(str: string): string {
  return str
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
}

/** All type names the generated database file declares itself. */
export function getDeclaredNames(
  tables: { name: string }[],
  views: { name: string }[],
  inlineEnums: { name: string }[] = [],
): Set<string> {
  return new Set([
    "Database",
    ...inlineEnums.map((e) => toPascalCase(e.name)),
    ...tables.flatMap(({ name }) => {
      const tableName = toPascalCase(name);
      const singular = pluralize.singular(tableName);
      return [
        `${tableName}Table`,
        singular,
        `New${singular}`,
        `${singular}Update`,
      ];
    }),
    ...views.flatMap(({ name }) => {
      const viewName = toPascalCase(name);
      return [`${viewName}View`, pluralize.singular(viewName)];
    }),
  ]);
}
