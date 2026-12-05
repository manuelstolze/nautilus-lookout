import { appendFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { logRecord, type LogAttributes } from "./events.ts";

export const KEEP_DAYS = 14;
export const MAX_TEXT_BYTES = 16 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const LOG_FILE = /^lookout-(\d{4}-\d{2}-\d{2})\.jsonl$/;

export type LogCommand = "check" | "suggest" | "view";

export type Log = {
  write(name: string, body: string, attributes?: LogAttributes): void;
};

export const noopLog: Log = { write() {} };

export type LogOptions = {
  stateDirectory: string;
  now: () => Date;
  pid: number;
  command: LogCommand;
};

export function logFileName(date: string): string {
  return `lookout-${date}.jsonl`;
}

export function utcDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Replaces user information in a URL (`scheme://user:secret@host`) by `***`. */
export function maskUrlUserInfo(text: string): string {
  return text.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#@]+@/gi, "$1***@");
}

/** Keeps at most the last 16 KiB of a text. */
export function capText(text: string): { text: string; truncated: boolean } {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= MAX_TEXT_BYTES) {
    return { text, truncated: false };
  }
  const tail = bytes.subarray(bytes.length - MAX_TEXT_BYTES).toString("utf8");
  return { text: tail.replace(/^\uFFFD+/, ""), truncated: true };
}

function prepare(body: string, attributes: LogAttributes): { body: string; attributes: LogAttributes } {
  let truncated = false;
  const clean = (value: unknown): unknown => {
    if (typeof value !== "string") {
      return value;
    }
    const capped = capText(maskUrlUserInfo(value));
    truncated ||= capped.truncated;
    return capped.text;
  };
  const result: LogAttributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    result[key] = Array.isArray(value) ? value.map(clean) : clean(value);
  }
  const cleanBody = clean(body) as string;
  if (truncated) {
    result.truncated = true;
  }
  return { body: cleanBody, attributes: result };
}

function removeOldFiles(stateDirectory: string, now: Date): void {
  const oldest = utcDate(new Date(now.getTime() - (KEEP_DAYS - 1) * DAY_MS));
  for (const entry of readdirSync(stateDirectory)) {
    const match = LOG_FILE.exec(entry);
    if (match !== null && match[1]! < oldest) {
      try {
        unlinkSync(join(stateDirectory, entry));
      } catch {
        // Any error is skipped: an old file left behind must not stop the write.
      }
    }
  }
}

/** A log that appends each record as one line and never throws. */
export function createLog(options: LogOptions): Log {
  let cleaned = false;
  return {
    write(name, body, attributes = {}) {
      try {
        const now = options.now();
        const prepared = prepare(body, attributes);
        const record = logRecord(
          name,
          prepared.body,
          {
            "lookout.command": options.command,
            "process.pid": options.pid,
            ...prepared.attributes,
          },
          now,
        );
        mkdirSync(options.stateDirectory, { recursive: true });
        if (!cleaned) {
          cleaned = true;
          try {
            removeOldFiles(options.stateDirectory, now);
          } catch {
            // Any error is skipped: a failed cleanup must not stop the record.
          }
        }
        appendFileSync(
          join(options.stateDirectory, logFileName(utcDate(now))),
          `${JSON.stringify(record)}\n`,
        );
      } catch {
        // R7: a log that cannot be written never fails a command. A name
        // outside the catalog is caught by the catalog test, not at run time.
      }
    },
  };
}
