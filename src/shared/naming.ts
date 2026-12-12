import pluralize from "pluralize";

const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u;
const INTEGER = /^(0|[1-9]\d*)$/;

function joinPascalCase(words: string[]): string {
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
}

/** Converts a database name to a type name that is a valid identifier. */
export function toPascalCase(str: string): string {
  const name = joinPascalCase(str.split("_"));
  if (IDENTIFIER.test(name)) {
    return name;
  }
  const sanitized = joinPascalCase(str.split(/[^\p{ID_Continue}$]+|_/u));
  return IDENTIFIER.test(sanitized) ? sanitized : `_${sanitized}`;
}

/** Quotes a property name unless it is valid without quotes. */
export function toPropertyKey(name: string): string {
  return IDENTIFIER.test(name) || INTEGER.test(name)
    ? name
    : JSON.stringify(name);
}

function toEnumKey(value: string): string {
  const toKey = (words: string[]) =>
    joinPascalCase(words.map((w) => w.toLowerCase()));
  const key = toKey(value.split(/[-_]/));
  if (IDENTIFIER.test(key) || INTEGER.test(key)) {
    return key;
  }
  const sanitized = toKey(value.split(/[^\p{ID_Continue}$]+|_/u));
  return IDENTIFIER.test(sanitized) ? sanitized : value;
}

/** Pairs each enum value with a property key that is unique in the enum. */
export function toEnumEntries(
  values: string[],
): [key: string, value: string][] {
  const used = new Set<string>();
  return values.map((value) => {
    let key = toEnumKey(value);
    while (used.has(key)) {
      key += "_";
    }
    used.add(key);
    return [key, value];
  });
}

/** All type names kysely-introspect generates for the given objects. */
export function getDeclaredNames(
  tables: { name: string }[],
  views: { name: string }[],
  enums: { name: string }[] = [],
): string[] {
  return [
    "Database",
    ...enums.map((e) => toPascalCase(e.name)),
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
  ];
}
