// Finding `bridge` for the view's fix key, with fake `bridge` commands on
// PATH and a fake Bridge checkout for NAUTILUS_BRIDGE.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CATEGORY_EXIT_CODES, errorExitCode, forwardedError, reportedCode } from "../../src/readiness/errors.ts";
import { locateBridge, moduleFailure } from "../../src/readiness/modules.ts";
import { supportedBridge } from "../../src/readiness/versions.ts";
import type { CommandResult, Environment } from "../../src/readiness/types.ts";

function withFolder(body: (directory: string) => Promise<void> | void): Promise<void> | void {
  const directory = mkdtempSync(join(tmpdir(), "lookout-bridge-test-"));
  const done = () => rmSync(directory, { recursive: true, force: true });
  try {
    const result = body(directory);
    if (result instanceof Promise) return result.finally(done);
    done();
  } catch (error) {
    done();
    throw error;
  }
}

// A `bridge` command on a PATH folder that prints the given version.
function fakeBridgeOnPath(folder: string, version: string): void {
  mkdirSync(folder, { recursive: true });
  const script = join(folder, "bridge");
  writeFileSync(script, `#!/bin/sh\necho '{"module":"bridge","version":"${version}"}'\n`);
  chmodSync(script, 0o755);
}

// A Bridge checkout whose bin/bridge.js prints the given version.
function fakeBridgeCheckout(folder: string, version: string): void {
  mkdirSync(join(folder, "bin"), { recursive: true });
  writeFileSync(
    join(folder, "bin", "bridge.js"),
    `console.log(JSON.stringify({ module: "bridge", version: "${version}" }));\n`,
  );
}

function runnerFor(environment: Environment): (command: string, args: string[]) => CommandResult {
  return (command, args) => {
    const result = spawnSync(command, args, {
      encoding: "utf8",
      env: { ...process.env, PATH: environment.PATH ?? "" },
    });
    return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  };
}

async function bridgeFor(environment: Environment, home: string) {
  return supportedBridge(environment, home, runnerFor(environment));
}

test("a missing bridge is unavailable", () =>
  withFolder(async (directory) => {
    const environment = { PATH: join(directory, "empty") };
    assert.equal(locateBridge(environment, directory).available, false);
    assert.equal(await bridgeFor(environment, directory), undefined);
  }));

test("bridge 3.0.0 is unavailable, and 3.1.x is available", () =>
  withFolder(async (directory) => {
    const old = join(directory, "old");
    const current = join(directory, "current");
    fakeBridgeOnPath(old, "3.0.0");
    fakeBridgeOnPath(current, "3.1.1");
    assert.equal(await bridgeFor({ PATH: old }, directory), undefined);
    assert.deepEqual(await bridgeFor({ PATH: current }, directory), {
      command: "bridge",
      args: [],
      available: true,
      overridden: false,
    });
  }));

test("bridge 4.0.0 is outside ^3.1 and unavailable", () =>
  withFolder(async (directory) => {
    fakeBridgeOnPath(directory, "4.0.0");
    assert.equal(await bridgeFor({ PATH: directory }, directory), undefined);
  }));

test("NAUTILUS_BRIDGE names a checkout that overrides bridge on PATH", () =>
  withFolder(async (directory) => {
    const onPath = join(directory, "path");
    const checkout = join(directory, "checkout");
    fakeBridgeOnPath(onPath, "3.0.0");
    fakeBridgeCheckout(checkout, "3.1.0");
    const bridge = await bridgeFor({ PATH: onPath, NAUTILUS_BRIDGE: checkout }, directory);
    assert.deepEqual(bridge, {
      command: process.execPath,
      args: [join(checkout, "bin", "bridge.js")],
      available: true,
      overridden: true,
    });

    // The override wins even when it holds no command and PATH has a good one.
    fakeBridgeOnPath(onPath, "3.1.1");
    const missing = locateBridge({ PATH: onPath, NAUTILUS_BRIDGE: join(directory, "none") }, directory);
    assert.deepEqual([missing.available, missing.overridden], [false, true]);
    assert.equal(await bridgeFor({ PATH: onPath, NAUTILUS_BRIDGE: join(directory, "none") }, directory), undefined);
  }));

test("a file-system error other than a missing file is thrown, not read as no bridge", () =>
  withFolder((directory) => {
    const onPath = join(directory, "path");
    mkdirSync(onPath);
    symlinkSync("bridge", join(onPath, "bridge"));
    assert.throws(() => locateBridge({ PATH: onPath }, directory), { code: "ELOOP" });

    const checkout = join(directory, "checkout");
    mkdirSync(join(checkout, "bin"), { recursive: true });
    symlinkSync("bridge.js", join(checkout, "bin", "bridge.js"));
    assert.throws(() => locateBridge({ PATH: "", NAUTILUS_BRIDGE: checkout }, directory), { code: "ELOOP" });
  }));

test("a forwarded code the Lookout does not know keeps its value, in category external with exit code 4", () => {
  const forwarded = forwardedError("catalog-locked", "the catalog is locked", { catalog: "nautilus" });
  assert.deepEqual(forwarded, {
    code: "catalog-locked",
    category: "external",
    message: "the catalog is locked",
    details: { catalog: "nautilus" },
  });
  assert.equal(CATEGORY_EXIT_CODES[forwarded.category], 4);
  assert.equal(errorExitCode(reportedCode(forwarded.code)), 4);

  const failure = moduleFailure(
    {
      code: 4,
      stdout: JSON.stringify({ error: { code: "catalog-locked", message: "locked", details: {} } }),
      stderr: "",
    },
    "charts find",
  );
  assert.equal(failure.code, "catalog-locked");
  assert.equal(failure.category, "external");
  assert.equal(reportedCode("usage"), "usage");
});
