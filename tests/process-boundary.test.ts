// Only the boundary files that CONTRIBUTING.md names may start processes;
// every other source file reaches them through an injected port
// (testing-boundaries skill).

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

type SourceFile = { path: string; text: string };

const BOUNDARY_FILES: readonly string[] = ["src/adapters/processes.ts", "src/readiness/readers.ts"];
const BOUNDARY_SKILL = ".agents/skills/engineering/testing-boundaries/SKILL.md";
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"]);

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

// A static import, an export from, or a dynamic import of child_process,
// with or without the node: prefix.
const CHILD_PROCESS_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'](?:node:)?child_process["']/;

function boundaryViolations(files: SourceFile[], boundaryFiles: readonly string[] = BOUNDARY_FILES): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const path = relative(repositoryRoot, file.path).split(sep).join("/");
    if (!path.startsWith("src/") || boundaryFiles.includes(path)) continue;
    if (CHILD_PROCESS_IMPORT.test(file.text)) {
      violations.push(
        `${path} imports node:child_process but is not a boundary file; inject a port instead, as ${BOUNDARY_SKILL} says`,
      );
    }
  }
  return violations;
}

async function readSourceFiles(folder: string): Promise<SourceFile[]> {
  const files: SourceFile[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) files.push(...(await readSourceFiles(path)));
    else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(path)))
      files.push({ path, text: await readFile(path, "utf8") });
  }
  return files;
}

const fixtures = (files: SourceFile[]): SourceFile[] =>
  files.map((file) => ({ path: join(repositoryRoot, file.path), text: file.text }));

test("a source file outside the boundary files may not import node:child_process", () => {
  const violations = boundaryViolations(
    fixtures([
      { path: "src/readiness/facts.ts", text: 'import { spawn } from "node:child_process";' },
      { path: "src/readiness/json.ts", text: 'const { execFile } = await import("child_process");' },
      { path: "src/log/writer.ts", text: 'export { spawn } from "node:child_process";' },
    ]),
  );
  assert.equal(violations.length, 3);
  assert.match(violations[0]!, /src\/readiness\/facts\.ts imports node:child_process/);
  assert.match(violations[0]!, /testing-boundaries/);
  assert.match(violations[1]!, /src\/readiness\/json\.ts/);
  assert.match(violations[2]!, /src\/log\/writer\.ts/);
});

test("boundary files, tests, scripts, and bin may import node:child_process", () => {
  const text = 'import { spawn } from "node:child_process";';
  assert.deepEqual(
    boundaryViolations(
      fixtures([
        ...BOUNDARY_FILES.map((path) => ({ path, text })),
        { path: "tests/readiness/readers.test.ts", text },
        { path: "scripts/lookout.ts", text },
        { path: "bin/lookout.js", text },
      ]),
    ),
    [],
  );
});

test("source files reach processes only through boundary files", async () => {
  const violations = boundaryViolations(await readSourceFiles(join(repositoryRoot, "src")));
  assert.deepEqual(violations, [], violations.join("\n"));
});
