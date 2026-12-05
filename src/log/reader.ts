import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isMissingFile } from "../adapters/files.ts";
import { logFileName } from "./writer.ts";

const EVENT_PREFIX = "lookout.";

/** Whether `text` is a real calendar date in the form YYYY-MM-DD. */
export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

/** The lines of one day's file, or undefined when there is no file; other read errors are thrown. */
export function readLogFile(stateDirectory: string, date: string): string[] | undefined {
  try {
    return readFileSync(join(stateDirectory, logFileName(date)), "utf8").split("\n");
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}

/** `<Timestamp> <repository ID or "lookout"> <event label> <Body>`, or undefined when the line is not a record. */
export function readableRecord(line: string): string | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { Timestamp, Body, Attributes } = value as Record<string, unknown>;
  if (typeof Timestamp !== "string" || typeof Body !== "string") return undefined;
  if (Attributes === null || typeof Attributes !== "object" || Array.isArray(Attributes)) return undefined;
  const attributes = Attributes as Record<string, unknown>;
  const name = attributes["event.name"];
  if (typeof name !== "string") return undefined;
  const label = name.startsWith(EVENT_PREFIX) ? name.slice(EVENT_PREFIX.length) : name;
  const repository = attributes["repository.id"];
  const subject = typeof repository === "string" && repository !== "" ? repository : "lookout";
  return `${Timestamp} ${subject} ${label} ${Body.replace(/\s*\r?\n\s*/g, " ")}`;
}
