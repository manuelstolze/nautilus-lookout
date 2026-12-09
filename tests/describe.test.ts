import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { COMMANDS, describeModule } from "../src/adapters/cli.ts";
import { ERROR_CODES } from "../src/readiness/errors.ts";
import { MODULE_VERSION_RANGES } from "../src/readiness/versions.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const SCRIPT = join(PROJECT_ROOT, "scripts", "lookout.ts");
/** Every command the Lookout accepts. Adding a command means adding it here and to the command table. */
const DISPATCHED = ["check", "suggest", "show", "log", "view", "describe", "--version"];

function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: PROJECT_ROOT,
    encoding: "utf8",
    env: { ...process.env, PATH: "" },
  });
}

/** The command names that the help text lists. */
function helpCommands(text: string): string[] {
  const lines = text.split("\n");
  return lines
    .slice(lines.indexOf("Commands:") + 1)
    .filter((line) => line.startsWith("  "))
    .map((line) => line.trim().split(" ")[0] ?? "");
}

type Described = {
  module: string;
  version: string;
  requires: Record<string, string>;
  errors: Array<{ code: string; category: string; exit_code: number; meaning: string }>;
  commands: Array<{
    name: string;
    usage: string;
    options: { properties: Record<string, unknown> };
    arguments?: Record<string, string>;
    output: { fields: Record<string, string> };
    errors: string[];
  }>;
};

describe("describe --json", () => {
  test("matches the snapshot taken before the shared parser, apart from the version", () => {
    const described = run(["describe", "--json"]);
    assert.equal(described.status, 0, described.stderr);
    const snapshot = JSON.parse(
      readFileSync(join(PROJECT_ROOT, "tests", "fixtures", "describe.json"), "utf8"),
    ) as Described;
    assert.deepEqual({ ...(JSON.parse(described.stdout) as Described), version: "<version>" }, snapshot);
  });

  test("lists check, suggest, show, log, view, describe, and --version, the same commands as the help text", () => {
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

  test("publishes the module requirements from the runtime version ranges", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    assert.deepEqual(description.requires, MODULE_VERSION_RANGES);
  });

  test("fails when a command is missing from the command table", () => {
    const names = describeModule({ module: "lookout", version: "1.0.0" }).commands.map(({ name }) => name);
    for (const command of DISPATCHED) assert.ok(names.includes(command), `describe --json does not list ${command}`);
    assert.equal(COMMANDS.length, DISPATCHED.length);
  });

  test("every listed command runs, and no other command does", () => {
    for (const command of DISPATCHED) {
      const result = run(
        ["check", "suggest", "show", "log", "view"].includes(command) ? [command, "--help"] : [command, "--json"],
      );
      assert.equal(result.status, 0, `${command}: ${result.stderr}`);
    }
    const unknown = run(["readiness", "--json"]);
    assert.equal(unknown.status, 1);
    assert.equal(JSON.parse(unknown.stdout).error.code, "usage");
  });

  test("gives every command options, output fields, and known error codes", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    for (const command of description.commands) {
      assert.deepEqual(
        Object.keys(command.options.properties),
        command.name === "log" ? ["date", "json"] : ["json"],
        `${command.name}: options`,
      );
      assert.ok(Object.keys(command.output.fields).length > 0, `${command.name}: output fields`);
      assert.ok(command.errors.includes("usage"), `${command.name}: usage error`);
      for (const code of command.errors) assert.ok(code in ERROR_CODES, `${command.name}: ${code}`);
    }
    const check = description.commands.find(({ name }) => name === "check");
    assert.deepEqual(check?.errors, [
      "usage",
      "external",
      "module-version-unsupported",
      "unknown-repository",
      "no-report",
    ]);
    assert.deepEqual(Object.keys(check?.output.fields ?? {}), [
      "checked_at",
      "totals",
      "repositories",
      "repositories[].status",
      "repositories[].profile",
      "repositories[].total",
      "repositories[].guidance_tokens",
      "repositories[].checked_at",
      "row",
    ]);
  });

  test("lists every error code, for Charts missing, Charts version, and usage, with its category and exit code", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    assert.deepEqual(
      description.errors.map(({ code }) => code),
      Object.keys(ERROR_CODES),
    );
    assert.deepEqual(
      Object.fromEntries(description.errors.map(({ code, category, exit_code }) => [code, [category, exit_code]])),
      {
        usage: ["usage", 1],
        external: ["external", 4],
        "module-version-unsupported": ["external", 4],
        "unsupported-runtime": ["external", 4],
        "unknown-repository": ["not-found", 2],
        "no-report": ["not-found", 2],
        "no-terminal": ["refused", 3],
      },
    );
    for (const error of description.errors) assert.ok(error.meaning.length > 0, error.code);
  });

  test("prints a prose list without --json and refuses arguments", () => {
    const text = run(["describe"]);
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /^lookout \S+\nCommands:\n  check \[<id>\] \[--json\]\n/);
    assert.match(text.stdout, /\nError codes:\n  usage \(usage, exit 1\): /);
    const extra = run(["describe", "extra", "--json"]);
    assert.equal(extra.status, 1);
    assert.equal(JSON.parse(extra.stdout).error.code, "usage");
  });

  test("lists view, the <id> argument of check, the row checked_at, and the 1.1.0 error codes", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    assert.deepEqual(missingFromDescription(description), []);
  });

  test("the 1.1.0 check fails when any of those items is missing", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    const without = (change: (copy: Described) => void): string[] => {
      const copy = structuredClone(description);
      change(copy);
      return missingFromDescription(copy);
    };
    const check = (copy: Described) => copy.commands.find(({ name }) => name === "check")!;
    assert.deepEqual(
      without((copy) => {
        copy.commands = copy.commands.filter(({ name }) => name !== "view");
      }),
      ["command view"],
    );
    assert.deepEqual(
      without((copy) => {
        delete check(copy).arguments;
      }),
      ["check argument id"],
    );
    assert.deepEqual(
      without((copy) => {
        check(copy).usage = "[--json]";
      }),
      ["check usage <id>"],
    );
    assert.deepEqual(
      without((copy) => {
        delete check(copy).output.fields["repositories[].checked_at"];
      }),
      ["check field repositories[].checked_at"],
    );
    for (const code of ["unknown-repository", "no-report", "no-terminal"]) {
      assert.deepEqual(
        without((copy) => {
          copy.errors = copy.errors.filter((error) => error.code !== code);
        }),
        [`error ${code}`],
      );
    }
  });

  test("lists suggest with its <id> argument, options, output fields, and error codes", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    const suggest = description.commands.find(({ name }) => name === "suggest");
    assert.ok(suggest, "describe --json lists suggest");
    assert.equal(suggest.usage, "<id> [--json]");
    assert.ok(suggest.arguments?.id);
    assert.deepEqual(Object.keys(suggest.options.properties), ["json"]);
    assert.deepEqual(Object.keys(suggest.output.fields), [
      "id",
      "status",
      "profile",
      "passed",
      "total",
      "guidance_tokens",
      "checked_at",
      "reason",
      "missing",
      "facts.guidance",
      "facts.scripts",
      "facts.languages",
      "facts.profile",
      "facts.tokens",
      "facts.charts",
      "report_updated",
    ]);
    assert.deepEqual(suggest.errors, ["usage", "external", "module-version-unsupported", "unknown-repository"]);
  });

  test("lists the three readiness statuses, profile, guidance_tokens, and the five totals keys", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    for (const name of ["check", "show"]) {
      const fields = description.commands.find((command) => command.name === name)?.output.fields ?? {};
      const status = fields["repositories[].status"] ?? "";
      for (const value of ["fully ready", "ready", "not ready", "check failed", "not checked"])
        assert.match(status, new RegExp(value), name);
      assert.ok(fields["repositories[].profile"], name);
      assert.ok(fields["repositories[].guidance_tokens"], name);
      assert.match(fields.totals ?? "", /fully_ready, ready, not_ready, check_failed, not_checked/, name);
      assert.doesNotMatch(JSON.stringify(fields), /partly|CONSTITUTION/, name);
    }
  });

  test("lists log with its usage, options, output fields, errors, and an events catalog", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    const log = description.commands.find(({ name }) => name === "log") as Described["commands"][number] & {
      events?: Array<Record<string, unknown>>;
    };
    assert.ok(log, "describe --json lists log");
    assert.equal(log.usage, "[--date <YYYY-MM-DD>] [--json]");
    assert.deepEqual(log.errors, ["usage"]);
    assert.ok(log.events && log.events.length > 0, "log lists events");
    for (const event of log.events) {
      assert.deepEqual(Object.keys(event).sort(), ["attributes", "name", "optional_attributes", "severity", "summary"]);
      assert.match(String(event.name), /^lookout\./);
      assert.ok(["INFO", "WARN", "ERROR"].includes(String(event.severity)));
      assert.ok(Array.isArray(event.attributes) && Array.isArray(event.optional_attributes));
      assert.ok(String(event.summary).length > 0);
    }
    for (const command of description.commands.filter(({ name }) => name !== "log")) {
      assert.equal("events" in command, false, `${command.name}: events`);
    }
  });

  test("fails when code logs an event name that events lacks, and every event is logged somewhere", () => {
    const description = JSON.parse(run(["describe", "--json"]).stdout) as Described;
    const log = description.commands.find(({ name }) => name === "log") as unknown as {
      events: Array<{ name: string }>;
    };
    const catalog = new Set(log.events.map(({ name }) => name));
    const used = new Set<string>();
    const walk = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith(".ts")) {
          for (const match of readFileSync(path, "utf8").matchAll(/\.write\(\s*"(lookout\.[^"]+)"/g))
            used.add(match[1] as string);
        }
      }
    };
    walk(join(PROJECT_ROOT, "src"));
    assert.deepEqual(
      [...used].filter((name) => !catalog.has(name)),
      [],
      "logged names missing from events",
    );
    assert.deepEqual(
      [...catalog].filter((name) => !used.has(name)),
      [],
      "events that no code logs",
    );
  });

  test("--version --json reports the version from package.json", () => {
    const { version } = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as { version: string };
    const result = run(["--version", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { module: "lookout", version });
  });
});

/** What 1.1.0 adds to describe --json that the description lacks. */
function missingFromDescription(description: Described): string[] {
  const missing: string[] = [];
  const view = description.commands.find(({ name }) => name === "view");
  if (!view) missing.push("command view");
  else if (!view.errors.includes("no-terminal")) missing.push("view error no-terminal");
  const check = description.commands.find(({ name }) => name === "check");
  if (!check?.arguments?.id) missing.push("check argument id");
  if (!check?.usage.includes("<id>")) missing.push("check usage <id>");
  if (!check?.output.fields["repositories[].checked_at"]) missing.push("check field repositories[].checked_at");
  for (const code of ["unknown-repository", "no-report"])
    if (check && !check.errors.includes(code)) missing.push(`check error ${code}`);
  for (const code of ["unknown-repository", "no-report", "no-terminal"]) {
    if (!description.errors.some((error) => error.code === code)) missing.push(`error ${code}`);
  }
  return missing;
}
