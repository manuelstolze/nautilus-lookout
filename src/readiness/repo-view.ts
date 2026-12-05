// A read-only view of a repository's default branch, for the readiness checks
// and the facts that `lookout suggest` gathers. Both readers build one from
// Git; tests and pure code can use the in-memory view. The view never writes
// to the repository (ADR 0005).

import { posix } from "node:path";

/** The most tree paths a view lists; a longer tree is cut there and marked `partial`. */
export const TREE_PATH_LIMIT = 100_000;

/** The largest file, in bytes, that `read` returns; a larger one reads as missing. */
export const READ_BYTE_LIMIT = 1_048_576;

/** Git's file mode of a symbolic link. */
export const SYMLINK_MODE = "120000";

/** The most symbolic links one path may pass through before it counts as a loop. */
const SYMLINK_HOPS = 40;

export type RepoView = {
  /** Every file path in the default branch's tree, symbolic links included, up to TREE_PATH_LIMIT. */
  list(): readonly string[];
  /** True when the tree had more paths than TREE_PATH_LIMIT and `list` was cut. */
  readonly partial: boolean;
  /** Whether `path` is a listed file, or with a trailing `/` a folder that holds one. */
  exists(path: string): boolean;
  /** The Git file mode of a listed path, such as `100644` or `120000` for a symbolic link. */
  mode(path: string): string | undefined;
  /**
   * The listed file that `path` names after following symbolic links inside the tree, in the
   * path's folders too. Undefined when it is missing, or a link leaves the repository or loops.
   */
  resolve(path: string): Promise<string | undefined>;
  /** A small file's text after following links, or undefined when it is missing or larger than READ_BYTE_LIMIT. */
  read(path: string): Promise<string | undefined>;
  /** A file's size in bytes after following links, or undefined when it is missing. */
  size(path: string): Promise<number | undefined>;
  /** Whether `path` exists and holds more than white space. */
  nonEmpty(path: string): Promise<boolean>;
};

/** One path of a tree listing with its Git file mode. */
export type TreeEntry = { path: string; mode: string };

/** Reads the blobs of listed paths as they are stored, without following links. */
export type BlobSource = {
  /** A blob's text, or undefined when it is missing or larger than READ_BYTE_LIMIT. */
  read(path: string): Promise<string | undefined>;
  /** A blob's size in bytes, or undefined when it is missing. */
  size(path: string): Promise<number | undefined>;
};

/** At most TREE_PATH_LIMIT paths, and whether the list was cut. */
export function capPaths<T>(paths: readonly T[]): { paths: readonly T[]; partial: boolean } {
  return paths.length > TREE_PATH_LIMIT
    ? { paths: paths.slice(0, TREE_PATH_LIMIT), partial: true }
    : { paths, partial: false };
}

function cached<T>(load: (path: string) => Promise<T>): (path: string) => Promise<T> {
  const results = new Map<string, Promise<T>>();
  return (path) => {
    let result = results.get(path);
    if (result === undefined) {
      result = load(path);
      results.set(path, result);
    }
    return result;
  };
}

/** A view over listed paths and their modes, reading blobs through `source` once each. */
export function repoView(entries: readonly TreeEntry[], source: BlobSource): RepoView {
  const capped = capPaths(entries);
  const paths = capped.paths.map((entry) => entry.path);
  const modes = new Map(capped.paths.map((entry) => [entry.path, entry.mode]));
  const readBlob = cached(source.read);
  const sizeOf = cached(source.size);

  const resolve = cached(async (path: string): Promise<string | undefined> => {
    let segments = posix
      .normalize(path)
      .split("/")
      .filter((segment) => segment !== "" && segment !== ".");
    let hops = 0;
    let index = 0;
    while (index < segments.length) {
      if (segments[index] === "..") return undefined;
      const prefix = segments.slice(0, index + 1).join("/");
      if (modes.get(prefix) !== SYMLINK_MODE) {
        index += 1;
        continue;
      }
      hops += 1;
      if (hops > SYMLINK_HOPS) return undefined;
      const target = (await readBlob(prefix))?.trim();
      if (!target || target.startsWith("/")) return undefined;
      const joined = posix.normalize(posix.join(posix.dirname(prefix), target, ...segments.slice(index + 1)));
      if (joined === ".." || joined.startsWith("../")) return undefined;
      segments = joined.split("/").filter((segment) => segment !== "" && segment !== ".");
      index = 0;
    }
    const resolved = segments.join("/");
    return modes.has(resolved) ? resolved : undefined;
  });

  const read = async (path: string): Promise<string | undefined> => {
    const resolved = await resolve(path);
    return resolved === undefined ? undefined : readBlob(resolved);
  };

  return {
    list: () => paths,
    partial: capped.partial,
    exists: (path) => (path.endsWith("/") ? paths.some((candidate) => candidate.startsWith(path)) : modes.has(path)),
    mode: (path) => modes.get(path),
    resolve,
    read,
    size: async (path) => {
      const resolved = await resolve(path);
      return resolved === undefined ? undefined : sizeOf(resolved);
    },
    nonEmpty: async (path) => ((await read(path)) ?? "").trim().length > 0,
  };
}

/** A file mode for a plain, non-executable file. */
const FILE_MODE = "100644";

/** An in-memory view of `files`, keyed by path, and of symbolic `links`, each keyed by path with its target. */
export function memoryRepoView(
  files: Readonly<Record<string, string>>,
  links: Readonly<Record<string, string>> = {},
): RepoView {
  const blobs: Record<string, string> = { ...files, ...links };
  const entries: TreeEntry[] = [
    ...Object.keys(files).map((path) => ({ path, mode: FILE_MODE })),
    ...Object.keys(links).map((path) => ({ path, mode: SYMLINK_MODE })),
  ];
  const text = (path: string): string | undefined => (Object.hasOwn(blobs, path) ? blobs[path] : undefined);
  return repoView(entries, {
    read: async (path) => {
      const value = text(path);
      return value !== undefined && Buffer.byteLength(value) <= READ_BYTE_LIMIT ? value : undefined;
    },
    size: async (path) => {
      const value = text(path);
      return value === undefined ? undefined : Buffer.byteLength(value);
    },
  });
}
