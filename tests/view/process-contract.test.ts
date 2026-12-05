// Runs the process port contract against the view's fake and against the
// real port, which starts Node.

import { startProcess } from "../../src/adapters/processes.ts";
import { FakeProcesses } from "./fake-child.ts";
import { processContract } from "./process-contract.ts";

processContract("the fake process port", () => {
  const processes = new FakeProcesses(
    { printing: { stdout: "out\n", stderr: "err\n", code: 3 }, waiting: { waitForSignal: true } },
    ["missing"],
  );
  return {
    start: processes.start,
    printing: () => ["printing", []],
    waiting: () => ["waiting", []],
    missing: () => ["missing", []],
  };
});

processContract("the real process port", () => ({
  start: startProcess,
  printing: (stdout, stderr, code) => [
    process.execPath,
    [
      "-e",
      `process.stdout.write(${JSON.stringify(stdout)}); process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = ${code};`,
    ],
  ],
  waiting: () => [process.execPath, ["-e", "setInterval(() => {}, 1000);"]],
  missing: () => ["lookout-contract-missing-command", []],
}));
