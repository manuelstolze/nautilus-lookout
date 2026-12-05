import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  applicableChecks,
  CHECK_MATRIX,
  CHECK_NAMES,
  GUIDANCE_LIMITS,
  profileFor,
} from "../../src/readiness/profiles.ts";

describe("profiles", () => {
  test("gives each tag set exactly one profile, the strictest one", () => {
    assert.equal(profileFor(["service"]), "code");
    assert.equal(profileFor(["infrastructure"]), "infra");
    assert.equal(profileFor(["config"]), "config");
    assert.equal(profileFor(["infrastructure", "cms"]), "code");
    assert.equal(profileFor([]), "code");
    assert.equal(profileFor(undefined), "code");
    assert.equal(profileFor(null), "code");
    assert.equal(profileFor(["infrastructure", "config"]), "infra");
  });

  test("holds the check kinds of each profile", () => {
    const R = "required";
    const r = "recommended";
    assert.deepEqual(
      CHECK_NAMES.map((name) => [name, CHECK_MATRIX[name].code, CHECK_MATRIX[name].infra, CHECK_MATRIX[name].config]),
      [
        ["readme", R, R, R],
        ["contributing", R, R, r],
        ["guidance", R, R, R],
        ["glossary", R, r, null],
        ["verify-command", R, r, null],
        ["guidance-ceiling", R, R, R],
        ["links", r, r, r],
        ["adr", r, r, null],
        ["skills", r, r, r],
        ["guidance-index", r, r, r],
        ["guidance-budget", r, r, r],
      ],
    );
    assert.equal(applicableChecks("code").length, 11);
    assert.equal(applicableChecks("infra").length, 11);
    assert.deepEqual(applicableChecks("config"), [
      "readme",
      "contributing",
      "guidance",
      "guidance-ceiling",
      "links",
      "skills",
      "guidance-index",
      "guidance-budget",
    ]);
  });

  test("holds the guidance budget and ceiling of each profile", () => {
    assert.deepEqual(GUIDANCE_LIMITS, {
      code: { budget: 3_000, ceiling: 6_000 },
      infra: { budget: 3_000, ceiling: 6_000 },
      config: { budget: 1_500, ceiling: 3_000 },
    });
  });
});
