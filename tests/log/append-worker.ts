import { createLog } from "../../src/log/writer.ts";

const [stateDirectory, count] = process.argv.slice(2);
const log = createLog({
  stateDirectory: stateDirectory!,
  now: () => new Date("2026-12-04T10:00:00Z"),
  pid: process.pid,
  command: "check",
});
for (let index = 0; index < Number(count); index += 1) {
  log.write("lookout.view.check.failed", "failed", {
    "process.command_args": ["check"],
    stderr: "x".repeat(2000),
  });
}
