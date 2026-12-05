// Whether an error from a file-system call means the file or folder is
// missing (`ENOENT`). Anything else, such as `EACCES` or `EISDIR`, is not.
export function isMissingFile(error: unknown): boolean {
  return errorCode(error) === "ENOENT";
}

/** The `code` of a Node system error, such as `ENOTDIR`, or undefined for any other value. */
export function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}
