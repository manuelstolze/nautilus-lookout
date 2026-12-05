import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");
const SCRIPT = join(PROJECT_ROOT, "scripts", "lookout.ts");
const REFUSE_INK = join(import.meta.dirname, "refuse-ink.ts");
const EXACT = /^\d+\.\d+\.\d+$/;

test("package.json pins ink and react to exact versions, and @types/react as a dev dependency", () => {
  const manifest = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  assert.equal(manifest.dependencies.ink, "8.0.0");
  assert.equal(manifest.dependencies.react, "19.3.1");
  for (const name of ["ink", "react"]) assert.match(manifest.dependencies[name] ?? "", EXACT, name);
  assert.match(manifest.devDependencies["@types/react"] ?? "", EXACT);
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), ["ink", "react"]);
});

test("check, show, describe, and --version run without loading Ink or React", () => {
  for (const args of [
    ["describe", "--json"],
    ["--version", "--json"],
    ["show", "--json"],
    ["check", "--help"],
  ]) {
    const result = spawnSync(process.execPath, ["--import", REFUSE_INK, SCRIPT, ...args], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
      env: { ...process.env, PATH: "", XDG_STATE_HOME: join(PROJECT_ROOT, "nonexistent-state") },
    });
    assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
    assert.doesNotMatch(result.stderr, /loaded (ink|react)/, args.join(" "));
  }
});

test("the hook refuses Ink, so the test above would catch an import", () => {
  const result = spawnSync(
    process.execPath,
    ["--import", REFUSE_INK, "--input-type=module", "-e", "await import('ink')"],
    {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
    },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /loaded ink/);
});
