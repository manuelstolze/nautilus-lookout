import { record } from "./json.ts";
import type { JsonRecord } from "./types.ts";

/** Every error code the Lookout reports. Every error exits with code 1. */
export const ERROR_CODES = {
  usage: { meaning: "the command, an argument, or an option is invalid" },
  external: { meaning: "Charts is not available, or Charts, Git, or the state folder failed" },
  "module-version-unsupported": { meaning: "the Charts version is outside the supported range" },
  "unsupported-runtime": { meaning: "the Node.js runtime is not supported" },
  "unknown-repository": { meaning: "Charts lists no repository with the ID given to check or suggest" },
  "no-report": { meaning: "no readiness report is saved yet; run lookout check first" },
  "no-terminal": { meaning: "lookout view needs an interactive terminal on stdin and stdout" },
} as const satisfies Record<string, { meaning: string }>;

export type ErrorCode = keyof typeof ERROR_CODES;
export type LookoutError = {
  code: ErrorCode;
  message: string;
  details: JsonRecord;
};

export const ERROR_EXIT_CODE = 1;

/** A Lookout error; a code outside ERROR_CODES, such as one passed on from Charts, becomes `external`. */
export function lookoutError(code: string, message: string, details: unknown = {}): LookoutError {
  return {
    code: code in ERROR_CODES ? code as ErrorCode : "external",
    message,
    details: record(details) ?? {},
  };
}

export function errorOutput(error: Pick<LookoutError, "code" | "message" | "details">): {
  error: { code: string; message: string; details: JsonRecord };
} {
  return { error: { code: error.code, message: error.message, details: error.details } };
}
