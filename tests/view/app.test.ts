// The view in a fake terminal, as the Bridge's readiness-viewer.test.ts runs
// its viewer: the 2-second poll, the check child on s and c, and the
// shutdown. And `lookout view` without a terminal.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";
import { writeReadiness, type ReadinessReport } from "../../src/readiness/readiness-file.ts";
import type { ModuleLocation } from "../../src/readiness/types.ts";
import { runView, type ViewOptions } from "../../src/view/app.ts";
import type { ViewState } from "../../src/view/model.ts";
import { FakeChild } from "./fake-child.ts";
import { statusReport } from "./readiness-fixture.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");
const SCRIPT = join(PROJECT_ROOT, "scripts", "lookout.ts");
const REFUSE_INK = join(import.meta.dirname, "refuse-ink.ts");

type Run = { code: number; stdout: string; stderr: string; states: ViewState[]; rawAfter: boolean | undefined };

// Runs the view with stdin and stdout as a fake terminal. `script` runs once
// raw mode is on, with a way to press keys and to wait.
async function runInTerminal(
  options: Omit<ViewOptions, "fail" | "environment" | "onDraw">,
  script: (press: (text: string, name?: string) => void, states: ViewState[]) => Promise<void>,
): Promise<Run> {
  const saved = {
    inputTTY: process.stdin.isTTY,
    outputTTY: process.stdout.isTTY,
    inputRaw: process.stdin.isRaw,
    setRawMode: process.stdin.setRawMode,
    stdout: process.stdout.write,
    stderr: process.stderr.write,
  };
  let stdout = "";
  let stderr = "";
  const states: ViewState[] = [];
  const press = (text: string, name = text) => {
    process.stdin.emit("keypress", text, { name });
  };
  let started = false;
  process.stdin.isTTY = true;
  process.stdout.isTTY = true;
  process.stdin.setRawMode = ((mode: boolean) => {
    process.stdin.isRaw = mode;
    if (mode && !started) {
      started = true;
      setTimeout(() => void script(press, states), 0);
    }
    return process.stdin;
  }) as typeof process.stdin.setRawMode;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr += String(chunk);
    return true;
  }) as typeof process.stderr.write;
  try {
    const code = await runView({
      // No Bridge unless the test gives one, so the machine's `bridge` is not run.
      bridge: async () => ({}),
      ...options,
      environment: { NO_COLOR: "" },
      fail: (_code, message) => {
        stderr += `${message}\n`;
        return 1;
      },
      onDraw: (state) => {
        states.push(state);
      },
    });
    return { code, stdout, stderr, states, rawAfter: process.stdin.isRaw };
  } finally {
    process.stdin.isTTY = saved.inputTTY;
    process.stdout.isTTY = saved.outputTTY;
    process.stdin.isRaw = saved.inputRaw;
    process.stdin.setRawMode = saved.setRawMode;
    process.stdout.write = saved.stdout;
    process.stderr.write = saved.stderr;
  }
}

const wait = (milliseconds: number) => new Promise((resolveWait) => setTimeout(resolveWait, milliseconds));

async function withState(body: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "lookout-view-test-"));
  try {
    await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function withRow(
  report: ReadinessReport,
  id: string,
  change: Partial<ReadinessReport["repositories"][number]>,
): ReadinessReport {
  return {
    ...report,
    repositories: report.repositories.map((repository) =>
      repository.id === id ? { ...repository, ...change } : repository,
    ),
  };
}

describe("lookout view in a terminal", () => {
  test("a report written while the view runs appears within one poll, with the selection kept by ID", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport("2026-11-27T12:00:00.000Z"));
      const before = await readdir(directory);
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          check: {
            spawn: () => {
              throw new Error("no check");
            },
          },
        },
        async (press, states) => {
          press("j", "down");
          await wait(50);
          assert.equal(states.at(-1)?.selected, "outlook-sync");
          // gamma moves after outlook-sync, and a new repository comes first.
          const next = statusReport("2026-11-28T12:00:00.000Z");
          next.repositories.push({ ...next.repositories[4], id: "aardvark", checked_at: next.checked_at });
          writeReadiness(directory, withRow(next, "gamma", { status: "ready" }));
          await wait(2_300);
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
      const last = result.states.at(-1);
      assert.equal(last?.report?.checked_at, "2026-11-28T12:00:00.000Z");
      assert.ok(last?.report?.repositories.some((repository) => repository.id === "aardvark"));
      assert.equal(last?.selected, "outlook-sync", "the selection stays on its ID");
      assert.match(result.stdout, /Lookout · agent readiness/);
      assert.match(result.stdout, /aardvark/);
      assert.equal(result.rawAfter, false, "raw mode is off after quitting");
      assert.match(result.stdout, /\u001b\[\?1049l/, "the view leaves the alternate screen");
      assert.deepEqual(await readdir(directory), before, "the view writes no files");
    });
  });

  test("s shows the running state, a second s or a c starts nothing, and success reads the report again", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport("2026-11-27T12:00:00.000Z"));
      const child = new FakeChild();
      const calls: string[][] = [];
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          check: {
            command: "lookout",
            spawn: (_command, args) => {
              calls.push(args);
              return child;
            },
          },
        },
        async (press, states) => {
          press("s");
          await wait(20);
          assert.deepEqual(states.at(-1)?.check, { status: "checking" });
          press("s");
          press("c");
          await wait(20);
          assert.deepEqual(calls, [["check", "--json"]]);
          writeReadiness(directory, statusReport("2026-11-28T12:00:00.000Z"));
          child.exit(0);
          await wait(50);
          assert.deepEqual(states.at(-1)?.check, { status: "idle" });
          assert.equal(
            states.at(-1)?.report?.checked_at,
            "2026-11-28T12:00:00.000Z",
            "the report is read again on exit",
          );
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /Checking agent readiness… showing the last result\./);
      assert.match(result.stdout, /checking… · /);
    });
  });

  test("c re-checks the selected row with lookout check <id> --json, and the row updates after the exit", async () => {
    await withState(async (directory) => {
      const saved = statusReport("2026-11-27T12:00:00.000Z");
      writeReadiness(directory, saved);
      const child = new FakeChild();
      const calls: string[][] = [];
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          check: {
            command: "lookout",
            spawn: (_command, args) => {
              calls.push(args);
              return child;
            },
          },
        },
        async (press, states) => {
          press("3");
          press("c");
          await wait(20);
          assert.deepEqual(calls, [["check", "gamma", "--json"]]);
          writeReadiness(
            directory,
            withRow(saved, "gamma", { status: "ready", checked_at: "2026-11-28T08:00:00.000Z" }),
          );
          child.exit(0);
          await wait(50);
          const gamma = states.at(-1)?.report?.repositories.find((repository) => repository.id === "gamma");
          assert.deepEqual([gamma?.status, gamma?.checked_at], ["ready", "2026-11-28T08:00:00.000Z"]);
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
    });
  });

  test("a failed check shows its last stderr line in the overview", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport());
      const child = new FakeChild();
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          check: { spawn: () => child },
        },
        async (press, states) => {
          press("s");
          await wait(20);
          child.stderr.emit("data", "starting\nCharts is not available at charts\n");
          child.exit(1);
          await wait(50);
          assert.deepEqual(states.at(-1)?.check, { status: "error", reason: "Charts is not available at charts" });
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /Readiness check failed: Charts is not available at charts/);
    });
  });

  test("quitting during a check sends SIGTERM and waits for the child before it returns", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport());
      const child = new FakeChild();
      let exited = false;
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          check: { spawn: () => child },
        },
        async (press) => {
          press("s");
          await wait(20);
          press("q");
          await wait(100);
          assert.deepEqual(child.killCalls, ["SIGTERM"]);
          exited = true;
          child.exit(null, "SIGTERM");
        },
      );
      assert.equal(exited, true, "the view waited for the child");
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.rawAfter, false);
    });
  });
});

const BRIDGE: ModuleLocation = { command: "bridge", args: [], available: true, overridden: false };

describe("the view's log records", () => {
  type Written = { name: string; body: string; attributes: Record<string, unknown> };
  const recorder = () => {
    const written: Written[] = [];
    return {
      written,
      log: {
        write: (name: string, body: string, attributes: Record<string, unknown> = {}) => {
          written.push({ name, body, attributes });
        },
      },
    };
  };

  test("a failed check child logs its whole stderr, exit code, and arguments, while the notice shows the last line", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport());
      const child = new FakeChild();
      const { written, log } = recorder();
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          log,
          check: { spawn: () => child },
        },
        async (press, states) => {
          press("s");
          await wait(20);
          child.stderr.emit("data", "line one\nline two\nCharts is not available at charts\n");
          child.exit(1);
          await wait(50);
          assert.deepEqual(states.at(-1)?.check, { status: "error", reason: "Charts is not available at charts" });
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
      assert.equal(written.length, 1);
      assert.equal(written[0]?.name, "lookout.view.check.failed");
      assert.equal(written[0]?.attributes.stderr, "line one\nline two\nCharts is not available at charts\n");
      assert.equal(written[0]?.attributes["exit.code"], 1);
      assert.deepEqual(written[0]?.attributes["process.command_args"], ["check", "--json"]);
    });
  });

  test("a failed fix run logs its repository and stderr; an opened session logs its space", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport("2026-11-27T12:00:00.000Z"));
      const children: FakeChild[] = [];
      const { written, log } = recorder();
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          log,
          bridge: async () => ({ location: BRIDGE }),
          fix: {
            spawn: () => {
              const child = new FakeChild();
              children.push(child);
              return child;
            },
          },
        },
        async (press) => {
          await wait(20);
          press("2");
          press("f");
          await wait(20);
          children[0]?.stderr.emit("data", "bridge says\nno local path\n");
          children[0]?.exit(1);
          await wait(30);
          press("f");
          await wait(20);
          children[1]?.stdout.emit("data", '{"repository":"Lookbook","space":"nautilus-lookbook"}');
          children[1]?.exit(0);
          await wait(30);
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(
        written.map((entry) => entry.name),
        ["lookout.view.fix.failed", "lookout.view.fix.opened"],
      );
      assert.deepEqual(written[0]?.attributes, {
        "repository.id": "Lookbook",
        "exit.code": 1,
        stderr: "bridge says\nno local path\n",
      });
      assert.deepEqual(written[1]?.attributes, { "repository.id": "Lookbook", space: "nautilus-lookbook" });
    });
  });

  test("closing the view while a check or fix child runs logs neither", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport("2026-11-27T12:00:00.000Z"));
      const checkChild = new FakeChild();
      const fixChild = new FakeChild();
      const { written, log } = recorder();
      await runInTerminal(
        {
          stateDirectory: directory,
          log,
          bridge: async () => ({ location: BRIDGE }),
          check: { spawn: () => checkChild },
          fix: { spawn: () => fixChild },
        },
        async (press) => {
          await wait(20);
          press("2");
          press("s");
          press("f");
          await wait(20);
          press("q");
          await wait(50);
          checkChild.stderr.emit("data", "terminated\n");
          fixChild.stderr.emit("data", "terminated\n");
          checkChild.exit(null, "SIGTERM");
          fixChild.exit(null, "SIGTERM");
        },
      );
      assert.deepEqual(written, []);
    });
  });
});

describe("the fix key in a terminal", () => {
  test("f starts a fix child while a check child runs, and other keys keep working", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport("2026-11-27T12:00:00.000Z"));
      const checkChild = new FakeChild();
      const fixChild = new FakeChild();
      const checkCalls: string[][] = [];
      const fixCalls: Array<[string, string[]]> = [];
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          bridge: async () => ({ location: BRIDGE }),
          check: {
            command: "lookout",
            spawn: (_command, args) => {
              checkCalls.push(args);
              return checkChild;
            },
          },
          fix: {
            spawn: (command, args) => {
              fixCalls.push([command, args]);
              return fixChild;
            },
          },
        },
        async (press, states) => {
          await wait(20);
          assert.equal(states.at(-1)?.fixAvailable, true);
          press("2");
          press("s");
          press("f");
          await wait(20);
          assert.deepEqual(checkCalls, [["check", "--json"]]);
          assert.deepEqual(fixCalls, [["bridge", ["specify", "Lookbook", "--readiness", "--json"]]]);
          assert.deepEqual([states.at(-1)?.check.status, states.at(-1)?.fixRunning], ["checking", true]);
          press("j", "down");
          press("0");
          await wait(20);
          assert.equal(states.at(-1)?.selected, "nautilus-lookout", "other keys keep working");
          assert.deepEqual(states.at(-1)?.statusFilter, []);
          fixChild.stdout.emit("data", '{"repository":"Lookbook","space":"nautilus-lookbook"}');
          fixChild.exit(0);
          checkChild.exit(0);
          await wait(50);
          assert.equal(states.at(-1)?.fixRunning, false);
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
    });
  });

  test("the status bar shows the running fix, ignores a second f, and names the opened space", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport());
      const children: FakeChild[] = [];
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          bridge: async () => ({ location: BRIDGE }),
          fix: {
            spawn: () => {
              const child = new FakeChild();
              children.push(child);
              return child;
            },
          },
        },
        async (press, states) => {
          await wait(20);
          press("2");
          press("f");
          press("f");
          await wait(20);
          assert.equal(children.length, 1, "a second f starts nothing");
          children[0].stdout.emit("data", '{"repository":"beta","space":"nautilus-beta"}');
          children[0].exit(0);
          await wait(50);
          const notice = states.at(-1)?.notice;
          assert.equal(notice?.text, "specify session opened in nautilus-beta");
          const remaining = (notice?.until ?? 0) - Date.now();
          assert.ok(remaining > 4_500 && remaining <= 5_000, `about 5 seconds left: ${remaining}`);
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /opening specify session…/);
      assert.match(result.stdout, /specify session opened in nautilus-beta/);
    });
  });

  test("a failed fix run shows bridge specify failed: and its first stderr line until the next key", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport());
      const child = new FakeChild();
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          bridge: async () => ({ location: BRIDGE }),
          fix: { spawn: () => child },
        },
        async (press, states) => {
          await wait(20);
          press("2");
          press("f");
          await wait(20);
          child.stderr.emit("data", "Charts lists no local path for beta\nsecond line\n");
          child.exit(1);
          await wait(50);
          assert.equal(states.at(-1)?.notice?.text, "bridge specify failed: Charts lists no local path for beta");
          press("j", "down");
          await wait(20);
          assert.equal(states.at(-1)?.notice, undefined, "the next key clears the failure");
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /bridge specify failed: Charts lists no local path for beta/);
    });
  });

  test("quitting with a check child and a fix child sends SIGTERM to both and waits for both", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport());
      const checkChild = new FakeChild();
      const fixChild = new FakeChild();
      const exits: string[] = [];
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          bridge: async () => ({ location: BRIDGE }),
          check: { spawn: () => checkChild },
          fix: { spawn: () => fixChild },
        },
        async (press) => {
          await wait(20);
          press("2");
          press("s");
          press("f");
          await wait(20);
          press("q");
          await wait(100);
          assert.deepEqual([checkChild.killCalls, fixChild.killCalls], [["SIGTERM"], ["SIGTERM"]]);
          exits.push("check");
          checkChild.exit(null, "SIGTERM");
          await wait(100);
          assert.deepEqual(exits, ["check"], "the view still waits for the fix child");
          exits.push("fix");
          fixChild.exit(null, "SIGTERM");
        },
      );
      assert.deepEqual(exits, ["check", "fix"], "the view returned only after both exited");
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.rawAfter, false);
    });
  });

  const unsupported = [
    "version 1.0.0 is outside supported range >=0.1.0 <1.0.0",
    "version could not be read; supported range is >=0.1.0 <1.0.0",
  ];
  for (const reason of unsupported) {
    test(`with an unsupported bridge, the status bar shows until the next key: ${reason}`, async () => {
      await withState(async (directory) => {
        writeReadiness(directory, statusReport());
        let spawned = false;
        const result = await runInTerminal(
          {
            stateDirectory: directory,
            bridge: async () => ({ reason }),
            fix: {
              spawn: () => {
                spawned = true;
                return new FakeChild();
              },
            },
          },
          async (press, states) => {
            await wait(20);
            assert.equal(states.at(-1)?.notice?.text, `fix key off: bridge ${reason}`);
            press("f");
            await wait(20);
            assert.equal(states.at(-1)?.notice, undefined, "the next key clears the notice");
            press("2");
            press("f");
            await wait(20);
            assert.deepEqual([states.at(-1)?.fixAvailable, states.at(-1)?.fixRunning], [false, false]);
            press("q");
          },
        );
        assert.equal(result.code, 0, result.stderr);
        assert.equal(spawned, false);
        assert.match(result.stdout, /fix key off: bridge version/);
        assert.doesNotMatch(result.stdout, /f fix/);
      });
    });
  }

  test("without a bridge, no notice appears and f starts nothing", async () => {
    await withState(async (directory) => {
      writeReadiness(directory, statusReport());
      let spawned = false;
      const result = await runInTerminal(
        {
          stateDirectory: directory,
          fix: {
            spawn: () => {
              spawned = true;
              return new FakeChild();
            },
          },
        },
        async (press, states) => {
          await wait(20);
          assert.equal(states.at(-1)?.notice, undefined);
          press("2");
          press("f");
          await wait(20);
          assert.deepEqual([states.at(-1)?.fixAvailable, states.at(-1)?.fixRunning], [false, false]);
          press("q");
        },
      );
      assert.equal(result.code, 0, result.stderr);
      assert.equal(spawned, false);
      assert.doesNotMatch(result.stdout, /f fix|fix key off/);
    });
  });
});

describe("lookout view without a terminal", () => {
  test("prints the reason and exits 3, or no-terminal with --json, without loading Ink", () => {
    const text = spawnSync(process.execPath, ["--import", REFUSE_INK, SCRIPT, "view"], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    assert.equal(text.status, 3);
    assert.equal(text.stderr, "lookout view needs an interactive terminal\n");
    const json = spawnSync(process.execPath, ["--import", REFUSE_INK, SCRIPT, "view", "--json"], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
    });
    assert.equal(json.status, 3);
    assert.deepEqual(JSON.parse(json.stdout), {
      error: { code: "no-terminal", message: "lookout view needs an interactive terminal", details: {} },
    });
  });

  test("refuses unknown options and prints its usage with --help", () => {
    const unknown = spawnSync(process.execPath, [SCRIPT, "view", "--all", "--json"], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
    });
    assert.equal(unknown.status, 1);
    assert.equal(JSON.parse(unknown.stdout).error.code, "usage");
    const help = spawnSync(process.execPath, [SCRIPT, "view", "--help"], { cwd: PROJECT_ROOT, encoding: "utf8" });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /^Usage: lookout view \[--json\]\n/);
  });
});
