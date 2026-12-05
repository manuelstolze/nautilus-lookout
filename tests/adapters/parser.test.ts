// The shared parser, per schema keyword: type, minimum, enum, pattern,
// required, prefixItems, minItems, and maxItems, and the refused forms.

import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMANDS } from "../../src/adapters/cli.ts";
import {
  booleanOption,
  integerOption,
  parseCommandArguments,
  stringOption,
  type ParserSpec,
} from "../../src/adapters/parser.ts";

const SPEC: ParserSpec = {
  options: {
    properties: {
      json: { type: "boolean" },
      date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      limit: { type: "integer", minimum: 1 },
      kind: { type: "string", enum: ["required", "recommended"] },
    },
    required: [],
  },
  positionals: {
    prefixItems: [{ title: "id", pattern: "^[a-z][a-z0-9-]*$" }, { title: "name" }],
    minItems: 1,
    maxItems: 2,
  },
};

function parsed(args: string[], spec: ParserSpec = SPEC) {
  const result = parseCommandArguments(spec, args);
  assert.ok(result.ok && !result.help, JSON.stringify(result));
  return result;
}

function failure(args: string[], spec: ParserSpec = SPEC): string {
  const result = parseCommandArguments(spec, args);
  assert.equal(result.ok, false, JSON.stringify(result));
  return result.ok ? "" : result.message;
}

test("type: a boolean option is true when given, a string its text, an integer its number", () => {
  const { options, positionals } = parsed(["alpha", "--json", "--date", "2026-12-05", "--limit", "3"]);
  assert.equal(booleanOption(options, "json"), true);
  assert.equal(stringOption(options, "date"), "2026-12-05");
  assert.equal(integerOption(options, "limit"), 3);
  assert.deepEqual(positionals, ["alpha"]);
  assert.equal(booleanOption(parsed(["alpha"]).options, "json"), false);
  assert.match(failure(["alpha", "--limit", "two"]), /--limit must be a whole number/);
});

test("minimum: an integer below it is refused", () => {
  assert.match(failure(["alpha", "--limit", "0"]), /--limit must be at least 1/);
  assert.equal(integerOption(parsed(["alpha", "--limit", "1"]).options, "limit"), 1);
});

test("enum: a value outside it is refused", () => {
  assert.match(failure(["alpha", "--kind", "optional"]), /--kind must be one of required, recommended/);
  assert.equal(stringOption(parsed(["alpha", "--kind", "required"]).options, "kind"), "required");
});

test("pattern: an option value or a positional that does not match is refused", () => {
  assert.match(failure(["alpha", "--date", "05.12.2026"]), /--date must match/);
  assert.match(failure(["Alpha"]), /<id> must match .*: Alpha/);
});

test("required: a missing required option is refused", () => {
  const spec: ParserSpec = { options: { properties: { date: { type: "string" } }, required: ["date"] } };
  assert.match(failure([], spec), /--date is required/);
  assert.equal(stringOption(parsed(["--date", "today"], spec).options, "date"), "today");
});

test("prefixItems, minItems, and maxItems: positional counts and names", () => {
  assert.match(failure([]), /missing <id>/);
  assert.deepEqual(parsed(["alpha", "beta"]).positionals, ["alpha", "beta"]);
  assert.match(failure(["alpha", "beta", "gamma"]), /unexpected argument: gamma/);
  assert.match(
    failure(["--json", "x"], { options: { properties: { json: { type: "boolean" } } } }),
    /unexpected argument: x/,
  );
});

test("--option=value, a value that starts with -, a repeated option, and unknown options are refused", () => {
  assert.match(failure(["alpha", "--date=2026-12-05"]), /--date=2026-12-05 is not accepted/);
  assert.match(failure(["alpha", "--json=true"]), /--json=true is not accepted/);
  assert.match(failure(["alpha", "--date", "-1"]), /--date needs a value/);
  assert.match(failure(["alpha", "--date"]), /--date needs a value/);
  assert.match(failure(["alpha", "--json", "--json"]), /--json can only be used once/);
  assert.match(failure(["alpha", "--all"]), /unknown option: --all/);
  assert.match(failure(["alpha", "-j"]), /unknown option: -j/);
  assert.match(failure(["alpha", "--", "beta"]), /-- is not accepted/);
});

test("--help and -h win over every other argument", () => {
  assert.deepEqual(parseCommandArguments(SPEC, ["--bad", "-h"]), { ok: true, help: true });
  assert.deepEqual(parseCommandArguments(SPEC, ["--help"]), { ok: true, help: true });
});

test("every command-table entry parses its own --json", () => {
  for (const command of COMMANDS) {
    const args = command.name === "suggest" ? ["alpha", "--json"] : ["--json"];
    assert.equal(booleanOption(parsed(args, command).options, "json"), true, command.name);
  }
});
