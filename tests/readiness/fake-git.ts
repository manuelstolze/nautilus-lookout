import type { GitRunner } from "../../src/readiness/readers.ts";

/**
 * A Git that answers a clone and the reads of a default branch holding `files`, keyed by path,
 * and symbolic `links`, keyed by path with their targets: `ls-tree -r -z` with modes, and
 * `cat-file -s` and `cat-file -p`. It works for a clone and, with `-C <path>`, a local ref.
 */
export function fakeTreeGit(
  files: Readonly<Record<string, string>>,
  links: Readonly<Record<string, string>> = {},
): GitRunner {
  const blobs: Record<string, string> = { ...files, ...links };
  const entries = [
    ...Object.keys(files).map((path) => `100644 blob ${"a".repeat(40)}\t${path}\0`),
    ...Object.keys(links).map((path) => `120000 blob ${"b".repeat(40)}\t${path}\0`),
  ].join("");
  return async (_command, rawArgs) => {
    const args = rawArgs[0] === "-C" ? rawArgs.slice(2) : rawArgs;
    const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
    if (args[0] === "ls-tree") return ok(entries);
    if (args[0] === "cat-file") {
      const object = args.at(-1) ?? "";
      const path = object.slice(object.indexOf(":") + 1);
      if (!Object.hasOwn(blobs, path)) return { code: 128, stdout: "", stderr: "fatal: not a valid object name" };
      const text = blobs[path] ?? "";
      return ok(args[1] === "-s" ? `${Buffer.byteLength(text)}\n` : text);
    }
    return ok("");
  };
}
