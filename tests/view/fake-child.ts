import { EventEmitter } from "node:events";

// A check child that the test ends by hand, with its output and kill calls.
export class FakeChild extends EventEmitter {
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
