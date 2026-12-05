import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";
import { atLeast, enginesRange, minimumNodeVersion, runtimeError } from "../bin/lookout.js";
import { writeFakeCharts } from "./adapters/fake-charts.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const BIN = join(PROJECT_ROOT, "bin", "lookout.js");

describe("Node version check", () => {
  test("compares a lower, an equal, and a higher version", () => {
    assert.equal(atLeast("25.9.9", "26.0.0"), false);
    assert.equal(atLeast("26.0.0", "26.0.0"), true);
    assert.equal(atLeast("26.0.1", "26.0.0"), true);
    assert.equal(atLeast("27.0.0", "26.4.0"), true);
    assert.equal(atLeast("26.3.9", "26.4.0"), false);
    assert.equal(atLeast("100.0.0", "99.0.0"), true);
    assert.equal(atLeast("26.1.0-nightly20261101abc", "26.0.0"), true);
    assert.equal(atLeast("25.9.0-pre", "26.0.0"), false);
  });

  test("reads the minimum from a >= range", () => {
    assert.equal(minimumNodeVersion(">=26"), "26.0.0");
    assert.equal(minimumNodeVersion(">= 26.4"), "26.4.0");
    assert.equal(minimumNodeVersion(">=26.4.1"), "26.4.1");
    assert.throws(() => minimumNodeVersion("^26"), /engines\.node must have the form/);
  });

  test("gives unsupported-runtime with both versions only below the minimum", () => {
    assert.deepEqual(runtimeError("25.1.0", ">=26"), {
      code: "unsupported-runtime",
      message: "lookout needs Node 26.0.0 or later, but this is Node 25.1.0",
      details: { required: "26.0.0", running: "25.1.0" },
    });
    assert.equal(runtimeError("26.0.0", ">=26"), null);
    assert.equal(runtimeError("26.5.0", ">=26"), null);
  });

  test("takes the minimum from engines in package.json, which this Node meets", async () => {
    const manifest = JSON.parse(await readFile(join(PROJECT_ROOT, "package.json"), "utf8")) as {
      engines: { node: string };
    };
    assert.equal(enginesRange(), manifest.engines.node);
    assert.equal(minimumNodeVersion(enginesRange()), "26.0.0");
    assert.equal(runtimeError(process.versions.node, enginesRange()), null);
  });

  test("checks the version before it loads the rest of the Lookout", async () => {
    const source = await readFile(join(PROJECT_ROOT, "bin", "lookout.js"), "utf8");
    const imports = [...source.matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1]);
    assert.deepEqual(imports, ["node:fs", "node:path", "node:url"]);
    assert.ok(source.indexOf("runtimeError(process.versions.node") < source.indexOf('import("../scripts/lookout.ts")'));
  });

  test("exits 4 with unsupported-runtime when Node is too old, and with external when the Lookout fails to load", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lookout-bin-runtime-"));
    try {
      await mkdir(join(directory, "bin"));
      await copyFile(BIN, join(directory, "bin", "lookout.js"));
      const bin = join(directory, "bin", "lookout.js");
      await writeFile(join(directory, "package.json"), JSON.stringify({ type: "module", engines: { node: ">=9999" } }));
      const old = spawnSync(process.execPath, [bin, "--version", "--json"], { encoding: "utf8" });
      assert.equal(old.status, 4, old.stderr);
      assert.equal(JSON.parse(old.stdout).error.code, "unsupported-runtime");
      // Without scripts/lookout.ts the import fails, an error outside the Lookout's own handling.
      await writeFile(join(directory, "package.json"), JSON.stringify({ type: "module", engines: { node: ">=1" } }));
      const broken = spawnSync(process.execPath, [bin, "--version", "--json"], { encoding: "utf8" });
      assert.equal(broken.status, 4, broken.stderr);
      assert.equal(JSON.parse(broken.stdout).error.code, "external");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("lookout check through bin/lookout.js", () => {
  test("reports every repository, saves the report under nautilus-lookout, and handles missing Charts", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lookout-bin-test-"));
    try {
      await writeFakeCharts(directory, {
        private: [
          { type: "repository", id: "alpha" },
          { type: "system", id: "platform" },
          { type: "repository", id: "beta" },
        ],
        work: [{ type: "repository", id: "gamma" }],
      });
      const state = join(directory, "state");
      const environment = { ...process.env, NAUTILUS_CHARTS: directory, XDG_STATE_HOME: state };
      const result = spawnSync(process.execPath, [BIN, "check"], { encoding: "utf8", env: environment });

      assert.equal(result.status, 0, result.stderr);
      for (const id of ["alpha", "beta", "gamma"])
        assert.match(result.stdout, new RegExp(`^${id} \\| not checked`, "m"));
      assert.doesNotMatch(result.stdout, /platform/);
      assert.match(result.stdout, /Totals: fully ready 0, ready 0, not ready 0, check failed 0, not checked 3/);
      const stored = JSON.parse(await readFile(join(state, "nautilus-lookout", "readiness.json"), "utf8")) as {
        repositories: Array<{ id: string }>;
      };
      assert.deepEqual(
        stored.repositories.map((repository) => repository.id),
        ["alpha", "beta", "gamma"],
      );
      assert.equal(existsSync(join(state, "nautilus-bridge")), false);

      const missing = spawnSync(process.execPath, [BIN, "check"], {
        encoding: "utf8",
        env: { ...process.env, NAUTILUS_CHARTS: "", PATH: "", XDG_STATE_HOME: join(directory, "missing-state") },
      });
      assert.equal(missing.status, 4);
      assert.equal(missing.stdout, "");
      assert.equal(missing.stderr, "Charts is not available at charts\n");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("lookout --version through bin/lookout.js", () => {
  test("prints the module name and the package version, as JSON with --json", async () => {
    const { version } = JSON.parse(await readFile(join(PROJECT_ROOT, "package.json"), "utf8")) as { version: string };
    const json = spawnSync(process.execPath, [BIN, "--version", "--json"], { encoding: "utf8" });
    assert.equal(json.status, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout), { module: "lookout", version });
    const text = spawnSync(process.execPath, [BIN, "--version"], { encoding: "utf8" });
    assert.equal(text.status, 0, text.stderr);
    assert.equal(text.stdout, `lookout ${version}\n`);
  });

  test("runs describe --json through the bin entry", () => {
    const result = spawnSync(process.execPath, [BIN, "describe", "--json"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).module, "lookout");
  });
});

describe("the shared parser behind every command", () => {
  // Each command with an option written as --option=value; suggest also gets its <id>.
  const cases: Array<[command: string, args: string[]]> = [
    ["check", ["--json=true"]],
    ["suggest", ["alpha", "--json=true"]],
    ["show", ["--json=true"]],
    ["log", ["--date=2026-12-05"]],
    ["view", ["--json=true"]],
    ["describe", ["--json=true"]],
    ["--version", ["--json=true"]],
  ];
  for (const [command, args] of cases) {
    test(`lookout ${command} ${args.join(" ")} --json fails with usage and exit 1`, () => {
      const result = spawnSync(process.execPath, [BIN, command, ...args, "--json"], {
        cwd: PROJECT_ROOT,
        encoding: "utf8",
        env: { ...process.env, PATH: "", XDG_STATE_HOME: join(tmpdir(), "lookout-parser-unused-state") },
      });
      assert.equal(result.status, 1, result.stderr);
      const output = JSON.parse(result.stdout) as { error: { code: string; message: string } };
      assert.equal(output.error.code, "usage");
      assert.match(output.error.message, /is not accepted; write --\w+ and its value apart/);
    });
  }
});
