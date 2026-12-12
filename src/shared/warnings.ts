interface DatabaseObject {
  name: string;
  columns: { name: string }[];
}

export function findDuplicateNames(names: string[]): string[] {
  const duplicates = names.filter((name, i) => names.indexOf(name) !== i);
  return Array.from(
    new Set(duplicates),
    (name) =>
      `Type name "${name}" is generated more than once - the generated file will not compile`,
  );
}

export function findUnmatchedOverrides(
  overrides: Record<string, unknown> | undefined,
  objects: DatabaseObject[],
): string[] {
  const keys = new Set(
    objects.flatMap(({ name, columns }) =>
      columns.map((column) => `${name}.${column.name}`),
    ),
  );
  return Object.keys(overrides ?? {})
    .filter((key) => !keys.has(key))
    .map(
      (key) =>
        `Override for "${key}" has no effect - no such column was generated`,
    );
}
