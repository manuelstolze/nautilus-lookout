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

// The fake port: each start records its call and gives a new FakeChild.
export class FakeProcesses {
  readonly calls: StartCall[] = [];
  readonly children: FakeChild[] = [];

  readonly start: ProcessStarter = (command, args, options) => {
    this.calls.push({ command, args, options });
    const child = new FakeChild();
    this.children.push(child);
    return child;
  };
}
