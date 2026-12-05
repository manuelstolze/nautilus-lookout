import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Runner } from "../../src/readiness/types.ts";

export type Catalogs = Record<string, Array<Record<string, unknown>>>;

/**
 * Writes a fake Charts checkout at `directory`, for `NAUTILUS_CHARTS`. It lists `catalogs`
 * and reports `version`; `show` adds what `details` gives for an ID, or a missing local path.
 */
export async function writeFakeCharts(
  directory: string,
  catalogs: Catalogs,
  version = "4.0.0",
  details: Record<string, Record<string, unknown>> = {},
): Promise<string> {
  const script = join(directory, "bin", "charts.js");
  await mkdir(join(directory, "bin"), { recursive: true });
  await writeFile(
    script,
    [
      `const catalogs = ${JSON.stringify(catalogs)};`,
      `const details = ${JSON.stringify(details)};`,
      "const [command, ...args] = process.argv.slice(2);",
      "const entries = Object.values(catalogs).flat();",
      `if (command === '--version') console.log(JSON.stringify({ module: 'charts', version: ${JSON.stringify(version)} }));`,
      "else if (command === 'catalog' && args[0] === 'list') console.log(JSON.stringify({ catalogs: Object.keys(catalogs).map((name) => ({ name, path: `/catalogs/${name}`, remote: `git@example.test:${name}.git` })) }));",
      "else if (command === 'find') {",
      "  const catalogIndex = args.indexOf('--catalog');",
      "  if (catalogIndex < 0) { console.log(JSON.stringify({ error: { code: 'usage', message: 'find requires --catalog' } })); process.exitCode = 1; }",
      "  else console.log(JSON.stringify({ entries: catalogs[args[catalogIndex + 1]] ?? [] }));",
      "}",
      "else if (command === 'show') {",
      "  const entry = entries.find((candidate) => candidate.id === args[0]);",
      "  if (!entry) { console.log(JSON.stringify({ error: { code: 'entry-not-found', message: 'not listed' } })); process.exitCode = 2; }",
      "  else console.log(JSON.stringify({ ...entry, local_path: null, local_path_status: 'missing', ...(details[args[0]] ?? {}) }));",
      "}",
      "else process.exit(2);",
    ].join("\n"),
  );
  return script;
}

/** Runs commands with spawnSync, like the Lookout's own runner. */
export function chartsRunner(): Runner {
  return {
    run(command, args, options) {
      const result = spawnSync(command, args, {
        cwd: options?.cwd,
        env: options?.env ?? process.env,
        timeout: options?.timeoutMs,
        encoding: "utf8",
      });
      return {
        code: result.status ?? 1,
        stdout: result.stdout ?? "",
        stderr: result.error ? `${result.stderr ?? ""}${result.error.message}` : (result.stderr ?? ""),
      };
    },
  };
}
