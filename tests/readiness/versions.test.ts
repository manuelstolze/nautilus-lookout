import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { MODULE_VERSION_RANGES, supportsVersion } from "../../src/readiness/versions.ts";

describe("the Charts version range", () => {
  for (const version of ["4.3.0", "0.1.0"]) {
    test(`accepts Charts ${version}`, () => {
      assert.equal(supportsVersion(version, MODULE_VERSION_RANGES.charts), true);
    });
  }

  for (const version of ["0.2.0", "5.0.0"]) {
    test(`rejects Charts ${version}`, () => {
      assert.equal(supportsVersion(version, MODULE_VERSION_RANGES.charts), false);
    });
  }
});
