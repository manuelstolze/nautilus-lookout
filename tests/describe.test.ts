import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";
import { COMMANDS, describeModule } from "../src/adapters/cli.ts";
import { ERROR_CODES } from "../src/readiness/errors.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const SCRIPT = join(PROJECT_ROOT, "scripts", "lookout.ts");
/** Every command the Lookout accepts. Adding a command means adding it here and to the command table. */
const DISPATCHED = ["check", "show", "describe", "--version"];

function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: PROJECT_ROOT, encoding: "utf8", env: { ...process.env, PATH: "" } });
}

/** The command names that the help text lists. */
function helpCommands(text: string): string[] {
  const lines = text.split("\n");
  return lines.slice(lines.indexOf("Commands:") + 1).filter((line) => line.startsWith("  ")).map((line) => line.trim().split(" ")[0] ?? "");
}

type Described = {
  module: string;
  version: string;
  errors: Array<{ code: string; exit_code: number; meaning: string }>;
  commands: Array<{ name: string; options: { properties: Record<string, unknown> }; output: { fields: Record<string, string> }; errors: string[] }>;
};

describe("describe --json", () => {
  test("lists check, show, describe, and --version, the same commands as the help text", () => {
    const described = run(["describe", "--json"]);
    assert.equal(described.status, 0, described.stderr);
    const description = JSON.parse(described.stdout) as Described;
    assert.equal(description.module, "lookout");
    const names = description.commands.map(({ name }) => name);
    assert.deepEqual(names, DISPATCHED);
    const help = run(["--help"]);
    assert.equal(help.status, 0, help.stderr);
    assert.deepEqual(helpCommands(help.stdout), names);
  });

  test("fails when a command is missing from the command table", () => {
    const names = describeModule({ module: "lookout", version: "1.0.0" }).commands.map(({ name }) => name);
    for (const command of DISPATCHED) assert.ok(names.includes(command), `describe --json does not list ${command}`);
    assert.equal(COMMANDS.length, DISPATCHED.length);
  });

  test("every listed command runs, and no other command does", () => {
    for (const command of DISPATCHED) {
      const result = run(command === "check" || command === "show" ? [command, "--help"] : [command, "--json"]);
      assert.equal(result.status, 0, `${command}: ${result.stderr}`);
    }
    const unknown = run(["readiness", "--json"]);
    assert.equal(unknown.status, 1);
    assert.equal(JSON.parse(unknown.stdout).error.code, "usage");
  });

  test("gives every command options, output fields, and known error codes", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    for (const command of description.commands) {
      assert.deepEqual(Object.keys(command.options.properties), ["json"], `${command.name}: options`);
      assert.ok(Object.keys(command.output.fields).length > 0, `${command.name}: output fields`);
      assert.ok(command.errors.includes("usage"), `${command.name}: usage error`);
      for (const code of command.errors) assert.ok(code in ERROR_CODES, `${command.name}: ${code}`);
    }
    const check = description.commands.find(({ name }) => name === "check");
    assert.deepEqual(check?.errors, ["usage", "external", "module-version-unsupported"]);
    assert.deepEqual(Object.keys(check?.output.fields ?? {}), ["checked_at", "totals", "repositories"]);
  });

  test("lists every error code, for Charts missing, Charts version, and usage, each with exit code 1", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    assert.deepEqual(description.errors.map(({ code }) => code), Object.keys(ERROR_CODES));
    for (const code of ["usage", "external", "module-version-unsupported", "unsupported-runtime"]) {
      assert.ok(description.errors.some((error) => error.code === code), code);
    }
    for (const error of description.errors) {
      assert.equal(error.exit_code, 1, error.code);
      assert.ok(error.meaning.length > 0, error.code);
    }
  });

  test("prints a prose list without --json and refuses arguments", () => {
    const text = run(["describe"]);
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /^lookout \S+\nCommands:\n  check \[--json\]\n/);
    assert.match(text.stdout, /\nError codes:\n  usage \(exit 1\): /);
    const extra = run(["describe", "extra", "--json"]);
    assert.equal(extra.status, 1);
    assert.equal(JSON.parse(extra.stdout).error.code, "usage");
  });
});
