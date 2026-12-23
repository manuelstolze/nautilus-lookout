# Structure

This document describes how nautilus-lookout is laid out and what its commands do. The mandatory rules are in [CONSTITUTION.md](../CONSTITUTION.md), and the terms in [GLOSSARY.md](../GLOSSARY.md).

## Layout

```text
bin/lookout.js          the `lookout` command: checks the Node version, then loads scripts/lookout.ts
scripts/lookout.ts      the composition root: reads package.json, wires the process runner, environment, and home folder
scripts/tag-version.mjs tags main with v<version> from package.json; run by .github/workflows/tag-version.yml
src/adapters/           the Lookout's edges: the command line, the argument parser, files, and processes
  cli.ts                the command line: the command table, dispatch, show, log, view, describe, and --version
  parser.ts             the shared argument parser on node:util parseArgs, which reads each command's options and positionals from the command table
  files.ts              isMissingFile, the one test for a missing file that every file-system catch uses
  processes.ts          a boundary file: the process port of `lookout view`, which starts the check and fix children and runs `bridge --version`
src/log/                the Lookout log (ADR 0006)
  events.ts             LOG_EVENTS, the catalog of every lookout.* event, and the record form
  writer.ts             appends records to lookout-YYYY-MM-DD.jsonl in the state folder, caps and masks texts, and removes files older than 14 days
  reader.ts             reads a day's file for `lookout log`
src/readiness/          the readiness check, which came from the Bridge
  readiness.ts          `check` and `check <id>`: finds and version-checks Charts, reads, checks, saves, and prints the report or the row
  suggest.ts            `suggest <id>`: re-checks one repository through the `check <id>` path, updates its row, and prints the failed checks with hints and facts
  profiles.ts           the profiles from Charts tags, the kind of each check per profile, and the guidance budgets and ceilings
  checks.ts             the eleven readiness checks as functions over a RepoView, and the status rules
  markdown.ts           Markdown helpers: relative links, @path imports, commands in code, and skill frontmatter
  guidance-size.ts      the startup guidance count in estimated tokens, and the agent skills
  hints.ts              the fix hint and path of each check, the one table that `suggest` and `lookout view` share
  facts.ts              the repository facts for `suggest`: guidance files, script names, languages, and the Charts context
  readers.ts            a boundary file: temporary shallow clones and local default-branch refs (ADR 0002), and the RepoView that check and suggest share (ADR 0005)
  repo-view.ts          RepoView: the default branch's tree paths with their modes, capped at 100,000, symbolic links resolved inside the tree, and reads of single small files
  readiness-file.ts     the report's form, and reading and writing readiness.json
  charts.ts             the Charts commands: catalog list, find, and show
  modules.ts            finding `charts` and `bridge` on PATH or through NAUTILUS_CHARTS and NAUTILUS_BRIDGE, and running them with --json
  versions.ts           the supported ranges, Charts ^0.1 and Bridge >=0.1.0 <1.0.0, and the version check
  state.ts              the state folder, nautilus-lookout/, which holds readiness.json and the log files
  errors.ts             the error codes, their categories, and the exit code of each category
  json.ts               JSON helpers: reading a JSON object and parsing a module's --json output
  types.ts              the shared types: the environment, command results, the runner, and module locations
src/view/               `lookout view`, ported from the former Bridge readiness screen
  app.ts                the terminal session: the terminal check, the 2-second poll, the keys, the check and fix children, and the shutdown
  model.ts              the pure state: rows, labels, fix hints from hints.ts, filters, selection, row age, layout choice, and keys
  draw.ts               the screen's surfaces and status bar, and the Ink elements that draw them
  check.ts              runs `lookout check [<id>] --json` as one child at a time, and reports a failed child to the log
  fix.ts                runs `bridge specify <id> --readiness --json` for the fix key, apart from the check child, and reports a failed run to the log
  ui/palette.ts         the view's fixed palette and its colour depths (ADR 0004)
  ui/style.ts           the text of the shared parts: pills, strips, the selected row, the stacked bar, and the status bar
  ui/parts.ts           the shared parts drawn with Ink (ADR 0003)
  ui/text.ts            text helpers: widths in code points, cutting with `…`, and padding
tests/                  node:test tests
  architecture.test.ts  the boundary test: only the boundary files in CONTRIBUTING.md import node:child_process in src
  fixtures/             the describe --json snapshot
  adapters/             command tests through the CLI, with a fake Charts checkout, the parser tests, and the Runner contract suite
  log/                  tests of the event catalog, the log writer, and the log reader
  readiness/            tests of the checks, readers, facts, modules, and report file, partly carried over from the Bridge, and the Git contract suite
  view/                 tests of the view's model, drawing, children, and terminal session, partly carried over from the Bridge, and the process contract suite
docs/adr/               architecture decision records
brand/                  the shared Nautilus brand and the Lookout icon
.agents/skills/         the shared engineering skills; .claude/skills/ links to them
```

## Commands

Every command takes `--json`, which may stand anywhere. Errors go to standard error as text, or to standard output as `{"error": {"code", "message", "details"}}` with `--json`, and exit with their category's exit code. [Errors](#errors) lists the error codes. `lookout describe --json` lists every command, option, output field, and error code.

### `lookout check [<id>] [--json]`

Reads every repository that Charts lists, across all catalogs, and runs the readiness checks of each repository's profile. A repository with a remote is read through a temporary shallow clone of its default branch; one without a remote through the default-branch ref of its usable local checkout; one with neither is `not checked`.

The profiles, the checks, why each one matters, the status rules, and the startup guidance count are in [the readiness checks](readiness.md#checks).

The text output is one row per repository, then the totals:

```text
Repository ID | Status | Profile | Passed | Guidance tokens | readme | contributing | guidance | glossary | verify-command | guidance-ceiling | links | adr | skills | guidance-index | guidance-budget
alpha | ready | code | 8/11 | 2400/3000 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | ✓
gamma | fully ready | config | 8/8 | 900/1500 | ✓ | ✓ | ✓ | – | – | ✓ | ✓ | – | ✓ | ✓ | ✓
Totals: fully ready 1, ready 1, not ready 0, check failed 0, not checked 0
```

A check that does not apply in the row's profile is marked `–`; a repository that was not read shows `–` for its tokens. When `NO_COLOR` is set, even to an empty value, the marks are `yes` and `no`. With `--json`, `check` prints only the report:

```json
{"checked_at": "2026-11-28T12:00:00.000Z", "totals": {"fully_ready": 0, "ready": 1, "not_ready": 0, "check_failed": 0, "not_checked": 0}, "repositories": [{"id": "alpha", "status": "ready", "profile": "code", "passed": 8, "total": 11, "checks": [{"name": "readme", "kind": "required", "passed": true}], "guidance_tokens": 2400, "checked_at": "2026-11-28T12:00:00.000Z"}]}
```

The `checks` list holds every check that applies in the row's profile, and `total` counts them; the example shortens it. `guidance_tokens` is null when the repository was not read. Every row has its own `checked_at`; a full check gives every row the report's `checked_at`. A report saved by Lookout 1.x counts as no report. `check` saves the report as `readiness.json` in `$XDG_STATE_HOME/nautilus-lookout/`, or in `~/.local/state/nautilus-lookout/` when `XDG_STATE_HOME` is not set, and replaces the previous report. When Charts is missing or its version is outside `^0.1`, `check` prints the reason and exits with code 4. A completed check exits with code 0 for any repository status.

With `<id>`, `check` re-checks only that repository, with the same checks and reading rules. It reads the saved report, replaces that repository's row with a new `checked_at`, recomputes the totals, and saves the report the same way; the other rows and the report's `checked_at`, the time of the last full check, stay as they were. A repository that Charts lists but the report lacks is added at the end. It prints the heading and that row as text, or with `--json` only the row object. When Charts lists no repository with the ID, it exits with code 2 and `unknown-repository`. When no report is saved yet, or the saved report has an earlier form, it exits with code 2 and `no-report`, with the hint ``No readiness report yet; run `lookout check` first.``, and writes no report file.

### `lookout suggest <id> [--json]`

Re-checks one repository and prints what it lacks, with what helps fix it. It reads the repository's default branch fresh, with the same reading rules as `check`. In a temporary clone, it fetches only the tree and the files it reads; when the host refuses `--filter=blob:none`, it falls back to a full shallow clone. It runs the checks of the repository's profile and gathers the facts in the same read. When a report is saved, it replaces that repository's row and its `checked_at`, as `check <id>` does. Without a saved report, it still prints the suggestion, creates no file, and adds the note ``No saved report; run `lookout check` to save one.``. With `--json`, the note goes to standard error.

The text output has a status block, the failed checks, and the facts:

```text
Repository: alpha
Status: not ready, 8/11 passed
Profile: code

Missing:
- guidance (required, path AGENTS.md and CLAUDE.md)
  Add a non-empty AGENTS.md, and make CLAUDE.md a symbolic link to it or import it with @AGENTS.md.
  · CLAUDE.md is missing
- verify-command (required, path AGENTS.md)
  Name the command that verifies work, such as `npm test`, in backticks in AGENTS.md.
  · found: npm run test, npm run build, make all, make install, npx nx
- skills (recommended, path .agents/skills/ or .claude/skills/)
  Add an agent skill: a SKILL.md with name and description frontmatter in .agents/skills/<name>/.
  · found no SKILL.md with name and description

Facts:
Guidance: README.md, CONTRIBUTING.md, AGENTS.md; ADR files: 1; docs: docs/structure.md
Guidance tokens: 2400 of 3000 budget, 6000 ceiling; root 2100, imports 0, nested 0, skills 300
Scripts: package.json: test, build; Makefile: all, install
Languages: TypeScript 12, Markdown 6
Charts: system platform; tags api, typescript; depends on beta
Description: The alpha service
```

The failed checks are listed required ones first, each with its kind, the path or folder it looks at, the fix hint that `lookout view` shows, and, after `·`, what the check found, such as broken links, the commands the repository offers, or the tokens against the limit. A ready repository lists its failed recommended checks. When every applicable check passes, the list is replaced by `Nothing to suggest.`. With `--json`, it prints one object:

```json
{"id": "alpha", "status": "not ready", "profile": "code", "passed": 8, "total": 11, "guidance_tokens": 2400, "checked_at": "2026-11-28T12:00:00.000Z", "missing": [{"check": "guidance", "kind": "required", "path": "AGENTS.md and CLAUDE.md", "hint": "Add a non-empty AGENTS.md, and make CLAUDE.md a symbolic link to it or import it with @AGENTS.md.", "details": ["CLAUDE.md is missing"]}], "facts": {"guidance": {"files": ["README.md"], "adr_files": 1, "docs": ["docs/structure.md"]}, "scripts": {"package.json": ["test"]}, "languages": {"top": [{"language": "TypeScript", "files": 12}], "partial": false}, "profile": "code", "tokens": {"root": 2100, "imports": 0, "nested": 0, "skills": 300, "total": 2400, "budget": 3000, "ceiling": 6000}, "charts": {"description": "The alpha service", "system": "platform", "tags": ["api"], "depends-on": ["beta"]}}, "report_updated": true}
```

The facts are:

- `guidance`: which of `README.md`, `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`, `GLOSSARY.md`, and `GLOSSARY-MAP.md` exist at the root and are not empty, the number of files in `docs/adr/`, and the Markdown files directly under `docs/`.
- `scripts`: the script names from a root `package.json`, the target names from a root `Makefile`, and the recipe names from a root `justfile`, keyed by file. A missing source is left out. The Lookout parses names only; it lists no script body and runs no file from the repository.
- `languages`: the top five languages by file count, from a fixed map of file extensions. Files in `node_modules/`, `vendor/`, `dist/`, `build/`, and `.git/` and files without an extension are not counted. The tree is listed up to 100,000 paths; a longer tree is cut there and marked `partial`.
- `profile`: the profile from the Charts tags.
- `tokens`: the startup guidance tokens split into `root`, `imports`, `nested`, and `skills`, with their `total` and the profile's `budget` and `ceiling` ([startup guidance](readiness.md#startup-guidance)).
- `charts`: `description`, `system`, `tags`, and `depends-on` from `charts show <id> --json`; a missing field is `null`.

When Charts lists no repository with the ID, `suggest` exits with code 2 and `unknown-repository`. When the repository cannot be read, it prints the `check failed` or `not checked` status with its reason, and no failed checks or facts. It still updates the row and exits with code 0. When Charts is missing or its version is outside `^0.1`, it fails as `check` does.

### `lookout show [--json]`

Prints the saved report without checking, in the same text or JSON form as `check`. With no saved report, or one of an earlier form, it prints ``No readiness report yet; run `lookout check`.``, or `{"report":null}` with `--json`, and exits with code 0. Other modules read the report only through `lookout show --json`.

### `lookout view [--json]`

Shows the saved report in the terminal. It needs an interactive terminal on standard input and output; without one, it prints `lookout view needs an interactive terminal`, or the `no-terminal` error with `--json`, and exits with code 3. It loads Ink only after that check.

The first row is the title, `Lookout · agent readiness`, and the last row is the status bar. From 100 columns, the screen shows the overview across the full width, and below it the repository list on the left and the selected repository's detail on the right. The left column is a third of the width and at least 44 columns. Below 100 columns, it shows the overview and the list, and `Enter` opens the selected repository's detail as a full screen.

The overview always covers the whole report. It shows, from top to bottom:

- while a check runs, `Checking agent readiness…`, followed by `showing the last result.` when a report is saved; after a failed check, `Readiness check failed:` and the child's last error line;
- a pill per status with its count, in the order `fully ready`, `ready`, `not ready`, `check failed`, and `not checked`; a status that the filter shows is marked with `✓`;
- `checked <age> ago · <checked_at>`, with the age as `<1m`, minutes, hours, or days;
- a stacked bar of the checked repositories: `fully ready` in the success colour, `ready` in info, and `not ready` in danger;
- `Required:` and `Recommended:` lines that name each check with a short label, under its kind in the `code` profile, and how many checked repositories whose profile applies it pass it, such as `README 20/20`.

On a short screen, the overview drops its `Required:` and `Recommended:` lines first, so the list keeps at least eight rows. Without a saved report, the overview says that no result is stored and names `s`, and the list and detail are empty.

The list heading reads `Repositories (<total>)`, or `Repositories (<shown> of <total>)` while a filter is active, followed by the text filter. The list has two sections. `Checked` holds the checked repositories, sorted `not ready`, `ready`, then `fully ready`, and by ID within a status. `Not checked or failed` holds `check failed` and then `not checked` repositories. Each row starts with a status icon: `●` fully ready, `◐` ready, `○` not ready, `⚠` check failed, and `–` not checked. A checked repository's row then shows its ID and the marks of its required checks, a gap, and the marks of its recommended checks, such as `●●●●●● ○○○●●`. An ID that does not fit is shortened with `…`, and the list scrolls to keep the selected row in view.

For a checked repository, the detail shows its status pill, its own age when it was re-checked after the report, `Profile <profile> · Guidance <tokens>/<budget> tokens (ceiling <ceiling>)`, `Required <passed>/<total> · Recommended <passed>/<total>`, and its checks with `✓` or `✗`. Under each failed check, an indented, dim fix hint says what to add, such as `Add a non-empty README.md at the repository root.`. The checks that do not apply in its profile follow under `Not in profile <profile>`, each marked `–`. For a `check failed` or `not checked` repository, the detail shows the status pill and the report's reason.

The status bar shows `checking…` while a check runs, the keys, and a pill per active filter, such as `[status: not ready]` and `[id: look]`. It lists `f fix` only when a supported `bridge` was found. While a fix run is active, it shows `opening specify session…`. After it, the notice takes the whole status bar: `specify session opened in <space>`, with the space from the child's JSON, for about 5 seconds, or `bridge specify failed:` and the child's first error line until the next key. When the view finds a `bridge` that it does not support, a notice takes the whole status bar in the same way, until the next key: `fix key off: bridge version <found> is outside supported range >=0.1.0 <1.0.0`, or `fix key off: bridge version could not be read; supported range is >=0.1.0 <1.0.0`.

| Keys | Where | Action |
| --- | --- | --- |
| `↑`/`↓`, `k`/`j`, `PgUp`/`PgDn`, `g`, `G` | List | Move the selection, across both sections |
| `Enter` | List, below 100 columns | Open the selected repository's detail as a full screen |
| `↑`/`↓`, `k`/`j`, `PgUp`/`PgDn`, `g`, `G` | Full-screen detail | Scroll the detail |
| `Esc`, `q` | Full-screen detail | Return to the list with the same selection |
| `1` to `5` | List | Toggle showing `fully ready`, `ready`, `not ready`, `check failed`, or `not checked` |
| `0` | List | Clear the status filter |
| `/` | List | Type a text filter: a case-insensitive part of the repository ID; `Enter` keeps it, `Esc` clears it |
| `s` | List, detail | Start `lookout check --json` as a child |
| `c` | List, detail | Re-check the selected repository with `lookout check <id> --json` as a child |
| `f` | List, detail | The fix key: on a checked repository that fails a check, required or recommended, run `bridge specify <id> --readiness --json` as a child to open a specify session; only with a supported `bridge` |
| `Esc` | List | Clear the text filter, then the status filter, then quit |
| `q`, Ctrl-C | List | Quit |

The selection keeps its repository ID across refreshes, new reports, and filters; when the ID is gone, the first shown row is selected. Only one check runs at a time: `s` and `c` do nothing while one runs. When the child ends, the view reads the saved report again. The view reads the saved report every 2 seconds. A fix run runs apart from the check, so `f` never waits for `s` or `c`, and only one fix run runs at a time. `f` does nothing on `check failed` and `not checked` rows, on `fully ready` rows, and while a fix run is active. On `q`, Ctrl-C, SIGTERM, or SIGHUP, it sends SIGTERM to a running check child and a running fix child, waits for both to stop, and restores the terminal: it leaves the alternate screen, shows the cursor, and turns raw mode off. The view itself writes no files except its records in the Lookout log; only the check child writes the report.

The view looks up `bridge` once when it starts, after its first draw: through `NAUTILUS_BRIDGE`, which names a Bridge checkout whose `bin/bridge.js` it runs with Node, or else `bridge` on `PATH`. It reads `bridge --version --json` and uses the Bridge only within `>=0.1.0 <1.0.0`: every 0.x release from v0.1.0, which brought `bridge specify --readiness` after the version restart. When `bridge` is missing or its version is outside the range, the view works as before, without the fix key. For a found `bridge` whose version is outside the range or cannot be read, the status bar also says so until the next key; a missing one, also when `NAUTILUS_BRIDGE` names a folder without `bin/bridge.js`, gives no notice ([rule II](../CONSTITUTION.md#ii-the-lookout-needs-charts-and-reaches-other-modules-only-through-their-commands), [ADR 0008](adr/0008-the-lookout-reaches-other-modules-only-through-their-commands.md)). The Bridge's default harness applies.

The view uses its own fixed palette based on gruvbox dark ([ADR 0004](adr/0004-the-view-uses-its-own-palette.md)). It writes 24-bit colours when `COLORTERM` is `truecolor` or `24bit`, the 256 colours when `TERM` contains `256color`, and the 16 ANSI colours otherwise. With `NO_COLOR`, pills show their label in brackets, such as `[ready 7]`; the selected row starts with `>`; the stacked bar uses `█`, `▓`, and `░`; and the view writes no escape sequences for colours or styles.

### `lookout log [--date <YYYY-MM-DD>] [--json]`

Prints the Lookout log of today, or with `--date` of a kept earlier UTC day, one line per record: `<Timestamp> <repository ID or "lookout"> <event label> <Body>`, where the label is the event name without `lookout.`.

```text
2026-12-04T10:00:00Z alpha repository.checked alpha is ready
2026-12-04T10:00:02Z lookout check.completed Checked 1 repositories
```

With `--json`, it prints the stored lines unchanged. A line that is not a record prints as `<unreadable line N>`, on standard error with `--json`, and the rest still prints. With no state folder or no file for today, it prints nothing and exits with code 0. A `--date` that is not a valid date, or names a day without a file, an unknown option, or `--date` without a value is a `usage` error. `lookout log` needs no Charts, Git, or Bridge, and writes no record or file itself.

#### The log

The Lookout writes each event as one JSON object on its own line to `lookout-YYYY-MM-DD.jsonl` in the state folder, with the file date from the record's UTC date, so the state folder holds `readiness.json` and up to 14 log files. The format is the OpenTelemetry logs data model, as the Bridge's watcher log uses it ([ADR 0006](adr/0006-the-lookout-log-follows-the-opentelemetry-logs-data-model.md)):

```json
{"Timestamp":"2026-12-04T10:00:00Z","SeverityText":"INFO","SeverityNumber":9,"Body":"alpha is ready","Attributes":{"event.name":"lookout.repository.checked","lookout.command":"check","process.pid":4242,"repository.id":"alpha","status":"ready","profile":"code","passed":8,"total":11,"duration_ms":1840}}
```

A record has exactly the keys `Timestamp` (UTC, to the second), `SeverityText` and `SeverityNumber` (`INFO` 9, `WARN` 13, `ERROR` 17, fixed per event name), `Body`, and `Attributes`. `Attributes` always holds `event.name`, `lookout.command` (`check`, `suggest`, or `view`), and `process.pid`, and `repository.id` for an event about one repository. Each event is one append, so several processes, such as the view and its check child, write to one file without mixing records.

| Event | Severity | When | Attributes (optional in brackets) |
| --- | --- | --- | --- |
| `lookout.repository.checked` | INFO | A read ended `fully ready`, `ready`, `not ready`, or `not checked` | `repository.id`, `status`, `profile`, `passed`, `total`, `duration_ms` [`reason`, `truncated`] |
| `lookout.repository.check_failed` | WARN | A read ended `check failed` | `repository.id`, `profile`, `reason`, `duration_ms` [`truncated`] |
| `lookout.check.completed` | INFO | `check` or `check <id>` saved the report | `repository.count`, `duration_ms` [`repository.id` for a re-check, `totals.fully_ready`, `totals.ready`, `totals.not_ready`, `totals.check_failed`, `totals.not_checked` for a full check] |
| `lookout.check.failed` | ERROR | `check` ended with an error | `error.code`, `duration_ms` [`repository.id`]; the message is the `Body` |
| `lookout.suggest.completed` | INFO | `suggest` printed its suggestions | `repository.id`, `report_updated`, `duration_ms` |
| `lookout.suggest.failed` | ERROR | `suggest` ended with an error | `error.code`, `duration_ms` [`repository.id`] |
| `lookout.view.check.failed` | ERROR | The view's check child failed | `process.command_args`, `stderr` [`exit.code`, `signal`, `truncated`] |
| `lookout.view.fix.failed` | ERROR | The view's fix run failed | `repository.id`, `stderr` [`exit.code`, `signal`, `truncated`] |
| `lookout.view.fix.opened` | INFO | The view's fix run opened a specify session | `repository.id`, `space` |

`duration_ms` is the time of one repository's read, or of the whole run. Usage errors are logged by no command, and `show`, `describe`, `--version`, and the view's own start, keys, and polls log nothing. A child stopped because the view closed is not logged, and the view's notices do not change. A check child that fails leaves its own `lookout.check.failed` and the view's `lookout.view.check.failed`.

A logged text, such as `reason` or `stderr`, keeps its last 16 KiB with `truncated: true` when it is longer, and user information in a URL (`scheme://user:secret@host`) is replaced by `***`. Before its first record in a process, the Lookout deletes `lookout-YYYY-MM-DD.jsonl` files older than the last 14 UTC days, today included, and no other file; `lookout log` deletes nothing. Logging never changes a command's output, exit code, or saved report, and a log file that cannot be created, appended, or cleaned up is skipped without a message. `lookout describe --json` lists every event under the `log` command's `events`. For the [version rules](../CONTRIBUTING.md#versions), an event or an attribute counts as an output field, and renaming one removes it.

### `lookout describe [--json]`

Prints the module, its error codes, and its commands, with their options, output fields, and error codes, from the one command table in `src/adapters/cli.ts`.

### `lookout --version [--json]`

Prints `lookout <version>`, or `{"module": "lookout", "version": "<version>"}` with `--json`. The version comes from `package.json`.

## Errors

Errors follow the [command-line contract](./conventions.md#errors-and-exit-codes), which sets the error object and the categories with their exit codes. With `--json`, the error goes to standard output as `{"error": {"code", "message", "details"}}`; without it, the message goes to standard error. Each code's category sets its exit code; before 2.2.0, every error exited with code 1. Callers branch on the code, not on the exit code.

| Code | Category | Exit code | When |
| --- | --- | --- | --- |
| `usage` | `usage` | 1 | The command, an argument, or an option is invalid, such as an unknown command or option, a missing `<id>`, or `--json` given twice. |
| `external` | `external` | 4 | Charts is missing, or Charts, Git, or the state folder failed, such as an unreadable saved report. An error code from Charts that the Lookout does not know also becomes `external`, and so does an unexpected error, such as one that ends `lookout view`. |
| `module-version-unsupported` | `external` | 4 | The version of Charts is outside `^0.1`; `check` and `suggest` stop before they read a repository. |
| `unsupported-runtime` | `external` | 4 | Node is older than the version that `package.json` requires, 26 or later; `bin/lookout.js` checks it before it loads the TypeScript files. |
| `unknown-repository` | `not-found` | 2 | Charts lists no repository with the ID given to `check <id>` or `suggest <id>`. |
| `no-report` | `not-found` | 2 | `check <id>` finds no saved report, or one of an earlier form; run `lookout check` first. |
| `no-terminal` | `refused` | 3 | `lookout view` has no interactive terminal on standard input and output. |

## Environment

| Variable | Effect |
| --- | --- |
| `NAUTILUS_CHARTS` | Runs `bin/charts.js` from this Charts checkout with Node instead of `charts` on `PATH`. |
| `NAUTILUS_BRIDGE` | Runs `bin/bridge.js` from this Bridge checkout with Node instead of `bridge` on `PATH`, for the fix key of `lookout view`. |
| `XDG_STATE_HOME` | The base of the state folder; the default is `~/.local/state`. |
| `NO_COLOR` | Prints `yes` and `no` instead of `✓` and `✗`, and turns off the colours and styles of `lookout view`. |
| `COLORTERM`, `TERM` | The colour depth of `lookout view`: 24-bit, 256, or 16 colours. |
