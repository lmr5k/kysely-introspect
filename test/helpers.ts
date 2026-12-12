import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import type { TestContext } from "node:test";

const TMP_ROOT = path.join(import.meta.dirname, ".tmp");
const TSC = path.join(
  import.meta.dirname,
  "../node_modules/typescript/bin/tsc",
);

/** Creates a directory inside the repo, so generated files can resolve kysely. */
export function createTempDir(t: TestContext): string {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(path.join(TMP_ROOT, "run-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes `files` to `dir`, type-checks them and returns all error messages. */
export function typeCheck(
  dir: string,
  files: Record<string, string>,
): string[] {
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content);
  }
  writeFileSync(
    path.join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        target: "ESNext",
        module: "NodeNext",
        types: ["node"],
      },
      files: Object.keys(files),
    }),
  );
  const { status, stdout } = spawnSync(
    process.execPath,
    [TSC, "-p", dir, "--pretty", "false"],
    { encoding: "utf8", cwd: dir },
  );
  return status === 0 ? [] : stdout.trim().split("\n");
}

/** Returns the type of a column as written in the generated file. */
export function columnType(
  generated: string,
  interfaceName: string,
  column: string,
): string | undefined {
  const body = generated
    .split(`export interface ${interfaceName} {\n`)[1]
    ?.split("\n}")[0];
  return body
    ?.split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith(`${column}: `))
    ?.slice(column.length + 2)
    .replace(/;( \/\/.*)?$/, "");
}
