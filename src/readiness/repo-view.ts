// A read-only view of a repository's default branch, for the facts that
// `lookout suggest` gathers. Both readers build one from Git; tests and pure
// code can use the in-memory view. The view never writes to the repository.

/** The most tree paths a view lists; a longer tree is cut there and marked `partial`. */
export const TREE_PATH_LIMIT = 100_000;

/** The largest file, in bytes, that `read` returns; a larger one reads as missing. */
export const READ_BYTE_LIMIT = 1_048_576;

export type RepoView = {
  /** Every file path in the default branch's tree, up to TREE_PATH_LIMIT. */
  list(): readonly string[];
  /** True when the tree had more paths than TREE_PATH_LIMIT and `list` was cut. */
  readonly partial: boolean;
  /** Whether `path` is a listed file, or with a trailing `/` a folder that holds one. */
  exists(path: string): boolean;
  /** A small file's text, or undefined when it is missing or larger than READ_BYTE_LIMIT. */
  read(path: string): Promise<string | undefined>;
  /** Whether `path` exists and holds more than white space. */
  nonEmpty(path: string): Promise<boolean>;
};

/** At most TREE_PATH_LIMIT paths, and whether the list was cut. */
export function capPaths(paths: readonly string[]): { paths: readonly string[]; partial: boolean } {
  return paths.length > TREE_PATH_LIMIT
    ? { paths: paths.slice(0, TREE_PATH_LIMIT), partial: true }
    : { paths, partial: false };
}

/** A view over listed paths, with `read` for a file's text. */
export function repoView(paths: readonly string[], read: (path: string) => Promise<string | undefined>): RepoView {
  const capped = capPaths(paths);
  const files = new Set(capped.paths);
  return {
    list: () => capped.paths,
    partial: capped.partial,
    exists: (path) => path.endsWith("/")
      ? capped.paths.some((candidate) => candidate.startsWith(path))
      : files.has(path),
    read,
    nonEmpty: async (path) => ((await read(path)) ?? "").trim().length > 0,
  };
}

/** An in-memory view of `files`, keyed by path. */
export function memoryRepoView(files: Readonly<Record<string, string>>): RepoView {
  return repoView(Object.keys(files), async (path) => {
    const text = Object.hasOwn(files, path) ? files[path] : undefined;
    return text !== undefined && Buffer.byteLength(text) <= READ_BYTE_LIMIT ? text : undefined;
  });
}
