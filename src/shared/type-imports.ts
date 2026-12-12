export interface TypeImport {
  /**
   * Module specifier, written to the generated file as is. Relative paths are
   * therefore relative to the generated file.
   */
  from: string;

  /** Names to import. `"Json as DbJson"` imports under another name. */
  types: string[];
}

function parseName(type: string): { imported: string; local: string } {
  const [imported = "", local = imported] = type.trim().split(/\s+as\s+/);
  return { imported, local };
}

const KYSELY_IMPORT: TypeImport = {
  from: "kysely",
  types: ["ColumnType", "Generated", "Insertable", "Selectable", "Updateable"],
};

/**
 * Renders the imports kysely-introspect needs itself followed by the configured ones,
 * merged by module and without duplicates. Throws when a configured import
 * takes a name that another import or one of `declaredNames` already uses.
 */
export function renderTypeImports(
  builtIn: TypeImport[],
  configured: TypeImport[],
  declaredNames: string[],
): string {
  const modules = new Map<string, string[]>();
  const origins = new Map<string, string>();

  const add = (
    { from, types }: TypeImport,
    assertFree?: (local: string, imported: string) => void,
  ) => {
    const specifiers = modules.get(from) ?? [];
    modules.set(from, specifiers);
    for (const type of types) {
      const { imported, local } = parseName(type);
      const origin = JSON.stringify([from, imported]);
      if (origins.get(local) === origin) {
        continue;
      }
      assertFree?.(local, imported);
      origins.set(local, origin);
      specifiers.push(
        imported === local ? imported : `${imported} as ${local}`,
      );
    }
  };

  for (const entry of [KYSELY_IMPORT, ...builtIn]) {
    add(entry);
  }
  for (const entry of configured) {
    add(entry, (local, imported) => {
      if (!origins.has(local) && !declaredNames.includes(local)) {
        return;
      }
      throw new Error(
        `kysely-introspect: the import of "${local}" from "${entry.from}" clashes with another type of that name in the generated file. Import it under a different name, e.g. "${imported} as Custom${imported}".`,
      );
    });
  }

  const [kysely, ...others] = Array.from(modules)
    .filter(([, specifiers]) => specifiers.length > 0)
    .map(
      ([from, specifiers]) =>
        `import type { ${specifiers.join(", ")} } from ${JSON.stringify(from)};\n`,
    );
  return others.length > 0 ? `${kysely}\n${others.join("")}` : `${kysely}`;
}
