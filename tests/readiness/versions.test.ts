import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { MODULE_VERSION_RANGES, supportsVersion } from "../../src/readiness/versions.ts";

describe("the Charts version range", () => {
  for (const version of ["0.1.0", "0.1.5"]) {
    test(`accepts Charts ${version}`, () => {
      assert.equal(supportsVersion(version, MODULE_VERSION_RANGES.charts), true);
    });
  }

  for (const version of ["0.2.0", "4.3.0", "1.0.0"]) {
    test(`rejects Charts ${version}`, () => {
      assert.equal(supportsVersion(version, MODULE_VERSION_RANGES.charts), false);
    });
  }
});

test("a version in either part of a || range is supported", () => {
  for (const version of ["1.2.0", "3.0.0"]) assert.equal(supportsVersion(version, "^1.2 || ^3.0"), true);
  assert.equal(supportsVersion("2.0.0", "^1.2 || ^3.0"), false);
});

describe("the Bridge version range", () => {
  for (const version of ["0.1.0", "0.2.10", "0.3.0", "0.4.0", "0.10.0", "0.999.999"]) {
    test(`accepts Bridge ${version}`, () => {
      assert.equal(supportsVersion(version, MODULE_VERSION_RANGES.bridge), true);
    });
  }

  for (const version of ["0.0.9", "1.0.0", "3.1.0"]) {
    test(`rejects Bridge ${version}`, () => {
      assert.equal(supportsVersion(version, MODULE_VERSION_RANGES.bridge), false);
    });
  }
});

test("a range that cannot be parsed supports no version", () => {
  for (const range of ["", ">=0.1.0 <1", ">= 0.1.0", ">0.1.0", "0.1.0", ">=0.1.0 ^0.1", "^0.1 || ~0.2", "^0.1 ||"]) {
    assert.equal(supportsVersion("0.1.0", range), false, range);
  }
});
