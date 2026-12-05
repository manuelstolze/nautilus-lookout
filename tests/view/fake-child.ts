// The view's fake process port: children that the test ends by hand, with
// their output and kill calls, in place of real processes.

import { EventEmitter } from "node:events";
import type { ProcessHandle, ProcessOptions, ProcessStarter } from "../../src/adapters/processes.ts";

// A started child that the test ends by hand, with its output and kill calls.
export class FakeChild extends EventEmitter implements ProcessHandle {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  killCalls: string[] = [];

  kill(signal: "SIGTERM"): boolean {
    this.killCalls.push(signal);
    return true;
  }

  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    this.emit("exit", code, signal);
  }
}

export type StartCall = { command: string; args: string[]; options: ProcessOptions };

// What a scripted fake command does once it starts: write its output and
// exit, or wait until SIGTERM ends it.
export type FakeProgram = { stdout: string; stderr: string; code: number } | { waitForSignal: true };

// The fake port: each start records its call and gives a new FakeChild. The
// test ends a child by hand, unless `programs` scripts its command; a
// command named in `missing` fails to start, as one not on PATH does.
export class FakeProcesses {
  readonly calls: StartCall[] = [];
  readonly children: FakeChild[] = [];

  private readonly programs: Readonly<Record<string, FakeProgram>>;
  private readonly missing: readonly string[];

  constructor(programs: Readonly<Record<string, FakeProgram>> = {}, missing: readonly string[] = []) {
    this.programs = programs;
    this.missing = missing;
  }

  readonly start: ProcessStarter = (command, args, options) => {
    this.calls.push({ command, args, options });
    const child = new FakeChild();
    this.children.push(child);
    const program = this.programs[command];
    if (program && "waitForSignal" in program) {
      child.kill = (signal) => {
        child.killCalls.push(signal);
        setImmediate(() => child.exit(null, signal));
        return true;
      };
    }
    // Like a real process, a scripted one reports only after the caller has
    // attached its listeners.
    setImmediate(() => {
      if (this.missing.includes(command)) {
        child.emit("error", Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" }));
      } else if (program && !("waitForSignal" in program)) {
        if (program.stdout) child.stdout.emit("data", Buffer.from(program.stdout));
        if (program.stderr) child.stderr.emit("data", Buffer.from(program.stderr));
        child.exit(program.code);
      }
    });
    return child;
  };
}
