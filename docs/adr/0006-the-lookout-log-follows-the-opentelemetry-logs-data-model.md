---
status: accepted
---

# The Lookout log follows the OpenTelemetry logs data model

The Lookout writes one log of its own runs, as one OpenTelemetry log record per line (JSONL), in one file per UTC day, `lookout-YYYY-MM-DD.jsonl`, in its state folder, `nautilus-lookout/`. A record has exactly the top-level keys `Timestamp` (UTC, ISO 8601, to the second), `SeverityText` and `SeverityNumber` (`INFO` 9, `WARN` 13, or `ERROR` 17, fixed per event name), `Body` (the event's sentence), and `Attributes`. `Attributes` holds `event.name`, `lookout.command` (`check`, `suggest`, or `view`), `process.pid`, `repository.id` for an event about one repository, and the event's own attributes. Event names start with `lookout.`, and `lookout describe --json` lists every one under the `log` command's `events`, with its severity, summary, and attributes. The Lookout keeps the last 14 UTC days and deletes older log files before its first record in a process. `lookout log` prints a day as readable lines, or with `--json` as the stored lines. Logging never changes a command's output, exit code, or saved report; a log file that cannot be written is skipped without a message.

The Lookout keeps only the latest readiness report, so a failed child of `lookout view`, an earlier read's reason, and every run's timing are gone once the run ends. The log keeps them for 14 days. It copies the format of the Bridge's watcher log as a convention, so one Nautilus log reads like another and tools such as `jq` work the same on both. The origin is [nautilus-bridge ADR 0037](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/adr/0037-the-watcher-log-follows-the-opentelemetry-logs-data-model.md) and, for sharing no code, [nautilus-bridge ADR 0036](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/adr/0036-the-bridge-and-the-lookout-call-each-other-through-their-commands.md); this ADR repeats what a reader of the Lookout needs from them.

## Considered options

Format options, with the reasons of nautilus-bridge ADR 0037:

- **IEC 62351-14 audit-log format.** Rejected: it defines security-event logging for power-system communication, with required fields and event classes that a developer tool does not have, and no tool a developer already uses reads it.
- **RFC 5424 syslog with structured data.** Rejected: it fixes facilities and a line form for a syslog daemon, which the Lookout does not run, and its structured data is harder to read and to filter than JSON.
- **logfmt (`key=value` lines).** Rejected: it is easy to read, but it has no types, nesting, or names for severity and body, and a multi-line standard error needs its own escaping.
- **Two files per day, one for errors and one for the rest.** Rejected: it splits one story in two, so a reader must merge files by time to see what led to an error.

The Lookout's own options:

- **A shared logging package with the Bridge.** Rejected: nautilus-bridge ADR 0036 rejects shared packages between modules. The format is a convention that each module implements.
- **A readiness history, such as earlier reports or a trend of statuses.** Rejected for this change: what is lost is diagnostic, a child's whole standard error, earlier reasons, and timings, which a history of reports would not keep. A history is a new data product with its own form and readers. The `lookout.repository.checked` records give 14 days of statuses as a side effect.
- **A `warning:` line on standard error when a log file cannot be written, as the Bridge's watcher prints.** Rejected: the Bridge's `bridge-specify` skill reads the standard output of `lookout suggest --json`, and `lookout view` reads the last standard-error line of a failed child. A new line would change what they see, and a lost record must not fail a check.
- **One file per command, such as `check-*.jsonl` and `view-*.jsonl`.** Rejected: the view and its check child write in the same seconds, and one file keeps their records in order.

## Consequences

- Scripts select records by `event.name` and `repository.id`, not by the wording of `Body`.
- Adding an event or an attribute is a minor version change. Renaming or removing one, or changing its meaning, is a major change, because readers select by name. A change of the format itself needs a new Lookout ADR; the Lookout does not follow the Bridge's format automatically.
- A logged text keeps its last 16 KiB, with `truncated: true`, and user information in a URL (`scheme://user:secret@host`) is replaced by `***`, because the log keeps a clone's reason for 14 days where the report keeps only the last one.
- A check child that fails cleanly leaves two records, its own `lookout.check.failed` and the view's `lookout.view.check.failed`. The view alone sees the child's whole standard error and signal; the child alone sees its repositories and timings.
- The Lookout writes only its own state folder, so the log needs no change to [constitution rule III](../../CONSTITUTION.md). The view still writes no files of its own except its records in the log.
- Several Lookout processes may append to one day's file; each record is one append, so records do not interleave.
- No log screen, `--follow`, filters, log levels, or export to an OpenTelemetry collector exist; `lookout log --json` with `jq` covers filtering.
