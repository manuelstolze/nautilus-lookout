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
    assert.deepEqual(await bridgeFor(environment, directory), {});
  }));

test("bridge 0.1.0 and 0.3.0 are available; 1.0.0 and 3.1.0 are not", () =>
  withFolder(async (directory) => {
    const supported = join(directory, "supported");
    const unsupported = join(directory, "unsupported");
    fakeBridgeOnPath(supported, "0.1.0");
    assert.deepEqual(await bridgeFor({ PATH: supported }, directory), {
      location: { command: "bridge", args: [], available: true, overridden: false },
    });

    fakeBridgeOnPath(supported, "0.3.0");
    assert.deepEqual(await bridgeFor({ PATH: supported }, directory), {
      location: { command: "bridge", args: [], available: true, overridden: false },
    });

    for (const version of ["1.0.0", "3.1.0"]) {
      fakeBridgeOnPath(unsupported, version);
      assert.deepEqual(await bridgeFor({ PATH: unsupported }, directory), {
        reason: `version ${version} is outside supported range >=0.1.0 <1.0.0`,
      });
    }
  }));

test("NAUTILUS_BRIDGE names a checkout that overrides bridge on PATH", () =>
  withFolder(async (directory) => {
    const onPath = join(directory, "path");
    const checkout = join(directory, "checkout");
    fakeBridgeOnPath(onPath, "1.0.0");
    fakeBridgeCheckout(checkout, "0.2.2");
    const bridge = await bridgeFor({ PATH: onPath, NAUTILUS_BRIDGE: checkout }, directory);
    assert.deepEqual(bridge, {
      location: {
        command: process.execPath,
        args: [join(checkout, "bin", "bridge.js")],
        available: true,
        overridden: true,
      },
    });

    fakeBridgeCheckout(checkout, "1.0.0");
    assert.deepEqual(await bridgeFor({ PATH: onPath, NAUTILUS_BRIDGE: checkout }, directory), {
      reason: "version 1.0.0 is outside supported range >=0.1.0 <1.0.0",
    });

    // The override wins even when it holds no command and PATH has a good one.
    fakeBridgeOnPath(onPath, "0.2.2");
    const missing = locateBridge({ PATH: onPath, NAUTILUS_BRIDGE: join(directory, "none") }, directory);
    assert.deepEqual([missing.available, missing.overridden], [false, true]);
    assert.deepEqual(await bridgeFor({ PATH: onPath, NAUTILUS_BRIDGE: join(directory, "none") }, directory), {});
  }));

test("a bridge whose version cannot be read is found but not supported", () =>
  withFolder(async (directory) => {
    const onPath = join(directory, "path");
    const checkout = join(directory, "checkout");
    fakeBridgeOnPath(onPath, "not-a-version");
    fakeBridgeCheckout(checkout, "not-a-version");
    const unread = { reason: "version could not be read; supported range is >=0.1.0 <1.0.0" };
    assert.deepEqual(await bridgeFor({ PATH: onPath }, directory), unread);
    assert.deepEqual(await bridgeFor({ PATH: onPath, NAUTILUS_BRIDGE: checkout }, directory), unread);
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
