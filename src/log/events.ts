// The Lookout log: one catalog of events, and the record form. A record
// follows the OpenTelemetry logs data model (docs/adr/0006-*).

export type Severity = "INFO" | "WARN" | "ERROR";

export const SEVERITY_NUMBER: Record<Severity, number> = {
  INFO: 9,
  WARN: 13,
  ERROR: 17,
};

export type LogEvent = {
  name: string;
  severity: Severity;
  summary: string;
  attributes: string[];
  optional_attributes: string[];
};

export type LogAttributes = Record<string, unknown>;

export type LogRecord = {
  Timestamp: string;
  SeverityText: Severity;
  SeverityNumber: number;
  Body: string;
  Attributes: LogAttributes;
};

export const LOG_EVENTS: LogEvent[] = [
  {
    name: "lookout.repository.checked",
    severity: "INFO",
    summary:
      "A repository read ended fully ready, ready, not ready, or not checked.",
    attributes: [
      "repository.id",
      "status",
      "profile",
      "passed",
      "total",
      "duration_ms",
    ],
    optional_attributes: ["reason", "truncated"],
  },
  {
    name: "lookout.repository.check_failed",
    severity: "WARN",
    summary: "A repository read ended check failed, with its full reason.",
    attributes: ["repository.id", "profile", "reason", "duration_ms"],
    optional_attributes: ["truncated"],
  },
  {
    name: "lookout.check.completed",
    severity: "INFO",
    summary: "check or check <id> read its repositories and saved the report.",
    attributes: ["repository.count", "duration_ms"],
    optional_attributes: [
      "repository.id",
      "totals.fully_ready",
      "totals.ready",
      "totals.not_ready",
      "totals.check_failed",
      "totals.not_checked",
    ],
  },
  {
    name: "lookout.check.failed",
    severity: "ERROR",
    summary: "check or check <id> ended with an error before it saved.",
    attributes: ["error.code", "duration_ms"],
    optional_attributes: ["repository.id"],
  },
  {
    name: "lookout.suggest.completed",
    severity: "INFO",
    summary: "suggest read one repository and printed its suggestions.",
    attributes: ["repository.id", "report_updated", "duration_ms"],
    optional_attributes: [],
  },
  {
    name: "lookout.suggest.failed",
    severity: "ERROR",
    summary: "suggest ended with an error.",
    attributes: ["error.code", "duration_ms"],
    optional_attributes: ["repository.id"],
  },
  {
    name: "lookout.view.check.failed",
    severity: "ERROR",
    summary: "The view's check child failed, with its whole standard error.",
    attributes: ["process.command_args", "stderr"],
    optional_attributes: ["exit.code", "signal", "truncated"],
  },
  {
    name: "lookout.view.fix.failed",
    severity: "ERROR",
    summary: "The view's fix child failed, with its whole standard error.",
    attributes: ["repository.id", "stderr"],
    optional_attributes: ["exit.code", "signal", "truncated"],
  },
  {
    name: "lookout.view.fix.opened",
    severity: "INFO",
    summary: "The view's fix run opened a specify session.",
    attributes: ["repository.id", "space"],
    optional_attributes: [],
  },
];

export function findLogEvent(name: string): LogEvent | undefined {
  return LOG_EVENTS.find((event) => event.name === name);
}

export function timestampOf(now: Date): string {
  return `${now.toISOString().slice(0, 19)}Z`;
}

export function logRecord(
  name: string,
  body: string,
  attributes: LogAttributes,
  now: Date,
): LogRecord {
  const event = findLogEvent(name);
  if (event === undefined) {
    throw new Error(`unknown log event: ${name}`);
  }
  return {
    Timestamp: timestampOf(now),
    SeverityText: event.severity,
    SeverityNumber: SEVERITY_NUMBER[event.severity],
    Body: body,
    Attributes: { "event.name": name, ...attributes },
  };
}
