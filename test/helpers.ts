import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import type { TestContext } from "node:test";
import ts from "typescript";

const TMP_ROOT = path.join(import.meta.dirname, ".tmp");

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
  const paths = Object.entries(files).map(([name, content]) => {
    const file = path.join(dir, name);
    writeFileSync(file, content);
    return file;
  });
  const program = ts.createProgram(paths, {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    types: ["node"],
  });
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const file = diagnostic.file;
    const line = file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    const where = file
      ? `${path.basename(file.fileName)}:${(line?.line ?? 0) + 1} `
      : "";
    return `${where}${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`;
  });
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
