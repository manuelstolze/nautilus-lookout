# Structure

This document describes how nautilus-lookout is laid out and what its commands do. The mandatory rules are in [CONSTITUTION.md](../CONSTITUTION.md), and the terms in [GLOSSARY.md](../GLOSSARY.md).

## Layout

```text
bin/lookout.js          the `lookout` command: checks the Node version, then loads scripts/lookout.ts
scripts/lookout.ts      the composition root: reads package.json, wires the process runner, environment, and home folder
scripts/tag-version.mjs tags main with v<version> from package.json; run by .github/workflows/tag-version.yml
src/adapters/cli.ts     the command line: the command table, dispatch, show, view, describe, and --version
src/readiness/          the readiness check, which came from the Bridge
  readiness.ts          `check` and `check <id>`: finds and version-checks Charts, reads, checks, saves, and prints the report or the row
  suggest.ts            `suggest <id>`: re-checks one repository through the `check <id>` path, updates its row, and prints the failed checks with hints and facts
  checks.ts             the six readiness checks and the status rules
  hints.ts              the fix hint of each check, the one table that `suggest` and `lookout view` share
  facts.ts              the repository facts for `suggest`: guidance files, script names, languages, and the Charts context
  readers.ts            temporary shallow clones and local default-branch refs (ADR 0002), and the RepoView they pass on
  repo-view.ts          RepoView: the default branch's tree paths, capped at 100,000, and reads of single small files
  readiness-file.ts     the report's form, and reading and writing readiness.json
  charts.ts             the Charts commands: catalog list, find, and show
  modules.ts            finding `charts` and `bridge` on PATH or through NAUTILUS_CHARTS and NAUTILUS_BRIDGE, and running them with --json
  versions.ts           the supported ranges, Charts ^3.0 and Bridge ^3.1, and the version check
  state.ts              the state folder, nautilus-lookout/
  errors.ts             the error codes; every error exits with code 1
  json.ts               JSON helpers: reading a JSON object and parsing a module's --json output
  types.ts              the shared types: the environment, command results, the runner, and module locations
src/view/               `lookout view`, ported from the former Bridge readiness screen
  app.ts                the terminal session: the terminal check, the 2-second poll, the keys, the check and fix children, and the shutdown
  model.ts              the pure state: rows, labels, fix hints from hints.ts, filters, selection, row age, layout choice, and keys
  draw.ts               the screen's surfaces and status bar, and the Ink elements that draw them
  check.ts              runs `lookout check [<id>] --json` as one child at a time
  fix.ts                runs `bridge specify <id> --readiness --json` for the fix key, apart from the check child
  ui/palette.ts         the view's fixed palette and its colour depths (ADR 0004)
  ui/style.ts           the text of the shared parts: pills, strips, the selected row, the stacked bar, and the status bar
  ui/parts.ts           the shared parts drawn with Ink (ADR 0003)
  ui/text.ts            text helpers: widths in code points, cutting with `…`, and padding
tests/                  node:test tests
  adapters/             command tests through the CLI, with a fake Charts checkout
  readiness/            tests of the checks, readers, facts, modules, and report file, partly carried over from the Bridge
  view/                 tests of the view's model, drawing, children, and terminal session, partly carried over from the Bridge
docs/adr/               architecture decision records
brand/                  the shared Nautilus brand and the Lookout icon
.agents/skills/         the shared engineering skills; .claude/skills/ links to them
```

## Commands

Every command takes `--json`, which may stand anywhere. Errors go to standard error as text, or to standard output as `{"error": {"code", "message", "details"}}` with `--json`, and exit with code 1. [Errors](#errors) lists the error codes. `lookout describe --json` lists every command, option, output field, and error code.

### `lookout check [<id>] [--json]`

Reads every repository that Charts lists, across all catalogs, and runs the six readiness checks. A repository with a remote is read through a temporary shallow clone of its default branch; one without a remote through the default-branch ref of its usable local checkout; one with neither is `not checked`.

The six checks, why each one matters, and the status rules are in [the readiness checks](readiness.md#checks).

The text output is one row per repository, then the totals:

```text
Repository ID | Status | Passed | README.md | CONTRIBUTING.md | AGENTS.md or CLAUDE.md | GLOSSARY.md or GLOSSARY-MAP.md | docs/adr/ contains a file | CONSTITUTION.md
alpha | ready | 3/6 | ✓ | ✓ | ✓ | ✗ | ✗ | ✗
Totals: ready 1, partly ready 0, not ready 0, check failed 0, not checked 0
```

When `NO_COLOR` is set, even to an empty value, the marks are `yes` and `no`. With `--json`, `check` prints only the report:

```json
{"checked_at": "2026-11-28T12:00:00.000Z", "totals": {"ready": 1, "partly_ready": 0, "not_ready": 0, "check_failed": 0, "not_checked": 0}, "repositories": [{"id": "alpha", "status": "ready", "passed": 3, "total": 6, "checks": [{"name": "README.md", "kind": "required", "passed": true}], "checked_at": "2026-11-28T12:00:00.000Z"}]}
```

The `checks` list always holds all six checks; the example shortens it. Every row has its own `checked_at`; a full check gives every row the report's `checked_at`. A report saved by Lookout 1.0.0 has no row `checked_at`, and the Lookout reads its rows with the report's. `check` saves the report as `readiness.json` in `$XDG_STATE_HOME/nautilus-lookout/`, or in `~/.local/state/nautilus-lookout/` when `XDG_STATE_HOME` is not set, and replaces the previous report. When Charts is missing or its version is outside `^3.0`, `check` prints the reason and exits with code 1. A completed check exits with code 0 for any repository status.

With `<id>`, `check` re-checks only that repository, with the same checks and reading rules. It reads the saved report, replaces that repository's row with a new `checked_at`, recomputes the totals, and saves the report the same way; the other rows and the report's `checked_at`, the time of the last full check, stay as they were. A repository that Charts lists but the report lacks is added at the end. It prints the heading and that row as text, or with `--json` only the row object. When Charts lists no repository with the ID, it exits with code 1 and `unknown-repository`. When no report is saved yet, it exits with code 1 and `no-report`, with the hint ``No readiness report yet; run `lookout check` first.``, and writes no file.

### `lookout suggest <id> [--json]`

Re-checks one repository and prints what it lacks, with what helps fix it. It reads the repository's default branch fresh, with the same reading rules as `check`. In a temporary clone, it fetches only the tree and the files it reads; when the host refuses `--filter=blob:none`, it falls back to a full shallow clone. It runs the six checks and gathers the facts in the same read. When a report is saved, it replaces that repository's row and its `checked_at`, as `check <id>` does. Without a saved report, it still prints the suggestion, creates no file, and adds the note ``No saved report; run `lookout check` to save one.``. With `--json`, the note goes to standard error.

The text output has a status block, the failed checks, and the facts:

```text
Repository: alpha
Status: partly ready, 4/6 passed

Missing:
- AGENTS.md or CLAUDE.md (required, path AGENTS.md or CLAUDE.md)
  Add a non-empty AGENTS.md or CLAUDE.md at the repository root.
- GLOSSARY.md or GLOSSARY-MAP.md (recommended, path GLOSSARY.md or GLOSSARY-MAP.md)
  Add a non-empty GLOSSARY.md or GLOSSARY-MAP.md at the repository root.

Facts:
Guidance: README.md, CONTRIBUTING.md, CONSTITUTION.md; ADR files: 1; docs: docs/structure.md
Scripts: package.json: test, build; Makefile: all, install
Languages: TypeScript 12, Markdown 6
Charts: system platform; tags api, typescript; depends on beta
Description: The alpha service
```

The failed checks are listed required ones first, each with its kind, the path or folder it looks for, and the fix hint that `lookout view` shows. A ready repository lists its failed recommended checks. When all six checks pass, the list is replaced by `Nothing to suggest.`. With `--json`, it prints one object:

```json
{"id": "alpha", "status": "partly ready", "passed": 4, "total": 6, "checked_at": "2026-11-28T12:00:00.000Z", "missing": [{"check": "AGENTS.md or CLAUDE.md", "kind": "required", "path": "AGENTS.md or CLAUDE.md", "hint": "Add a non-empty AGENTS.md or CLAUDE.md at the repository root."}], "facts": {"guidance": {"files": ["README.md"], "adr_files": 1, "docs": ["docs/structure.md"]}, "scripts": {"package.json": ["test"]}, "languages": {"top": [{"language": "TypeScript", "files": 12}], "partial": false}, "charts": {"description": "The alpha service", "system": "platform", "tags": ["api"], "depends-on": ["beta"]}}, "report_updated": true}
```

The facts are:

- `guidance`: which of `README.md`, `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`, `GLOSSARY.md`, `GLOSSARY-MAP.md`, and `CONSTITUTION.md` exist at the root and are not empty, the number of files in `docs/adr/`, and the Markdown files directly under `docs/`.
- `scripts`: the script names from a root `package.json`, the target names from a root `Makefile`, and the recipe names from a root `justfile`, keyed by file. A missing source is left out. The Lookout parses names only; it lists no script body and runs no file from the repository.
- `languages`: the top five languages by file count, from a fixed map of file extensions. Files in `node_modules/`, `vendor/`, `dist/`, `build/`, and `.git/` and files without an extension are not counted. The tree is listed up to 100,000 paths; a longer tree is cut there and marked `partial`.
- `charts`: `description`, `system`, `tags`, and `depends-on` from `charts show <id> --json`; a missing field is `null`.

When Charts lists no repository with the ID, `suggest` exits with code 1 and `unknown-repository`. When the repository cannot be read, it prints the `check failed` or `not checked` status with its reason, and no failed checks or facts. It still updates the row and exits with code 0. When Charts is missing or its version is outside `^3.0`, it fails as `check` does.

### `lookout show [--json]`

Prints the saved report without checking, in the same text or JSON form as `check`. With no saved report, it prints ``No readiness report yet; run `lookout check`.``, or `{"report":null}` with `--json`, and exits with code 0. Other modules read the report only through `lookout show --json`.

### `lookout view [--json]`

Shows the saved report in the terminal. It needs an interactive terminal on standard input and output; without one, it prints `lookout view needs an interactive terminal`, or the `no-terminal` error with `--json`, and exits with code 1. It loads Ink only after that check.

The first row is the title, `Lookout · agent readiness`, and the last row is the status bar. From 100 columns, the screen shows the overview across the full width, and below it the repository list on the left and the selected repository's detail on the right. The left column is a third of the width and at least 44 columns. Below 100 columns, it shows the overview and the list, and `Enter` opens the selected repository's detail as a full screen.

The overview always covers the whole report. It shows, from top to bottom:

- while a check runs, `Checking agent readiness…`, followed by `showing the last result.` when a report is saved; after a failed check, `Readiness check failed:` and the child's last error line;
- a pill per status with its count, in the order `ready`, `partly ready`, `not ready`, `check failed`, and `not checked`; a status that the filter shows is marked with `✓`;
- `checked <age> ago · <checked_at>`, with the age as `<1m`, minutes, hours, or days;
- a stacked bar of the checked repositories: `ready` in the success colour, `partly ready` in warning, and `not ready` in danger;
- `Required:` and `Recommended:` lines that name each check with a short label and how many checked repositories pass it, such as `README 20/20`.

On a short screen, the overview drops its `Required:` and `Recommended:` lines first, so the list keeps at least eight rows. Without a saved report, the overview says that no result is stored and names `s`, and the list and detail are empty.

The list heading reads `Repositories (<total>)`, or `Repositories (<shown> of <total>)` while a filter is active, followed by the text filter. The list has two sections. `Checked` holds the checked repositories, sorted `not ready`, `partly ready`, then `ready`, and by ID within a status. `Not checked or failed` holds `check failed` and then `not checked` repositories. Each row starts with a status icon: `●` ready, `◐` partly ready, `○` not ready, `⚠` check failed, and `–` not checked. A checked repository's row then shows its ID and the three required marks, a gap, and the three recommended marks, such as `●●● ○○○`. An ID that does not fit is shortened with `…`, and the list scrolls to keep the selected row in view.

For a checked repository, the detail shows its status pill, its own age when it was re-checked after the report, `Required <passed>/3 · Recommended <passed>/3`, and its checks with `✓` or `✗`. Under each failed check, an indented, dim fix hint says what to add, such as `Add a non-empty README.md at the repository root.`. For a `check failed` or `not checked` repository, the detail shows the status pill and the report's reason.

The status bar shows `checking…` while a check runs, the keys, and a pill per active filter, such as `[status: not ready]` and `[id: look]`. It lists `f fix` only when a supported `bridge` was found. While a fix run is active, it shows `opening specify session…`. After it, the notice takes the whole status bar: `specify session opened in <space>`, with the space from the child's JSON, for about 5 seconds, or `bridge specify failed:` and the child's first error line until the next key.

| Keys | Where | Action |
| --- | --- | --- |
| `↑`/`↓`, `k`/`j`, `PgUp`/`PgDn`, `g`, `G` | List | Move the selection, across both sections |
| `Enter` | List, below 100 columns | Open the selected repository's detail as a full screen |
| `↑`/`↓`, `k`/`j`, `PgUp`/`PgDn`, `g`, `G` | Full-screen detail | Scroll the detail |
| `Esc`, `q` | Full-screen detail | Return to the list with the same selection |
| `1` to `5` | List | Toggle showing `ready`, `partly ready`, `not ready`, `check failed`, or `not checked` |
| `0` | List | Clear the status filter |
| `/` | List | Type a text filter: a case-insensitive part of the repository ID; `Enter` keeps it, `Esc` clears it |
| `s` | List, detail | Start `lookout check --json` as a child |
| `c` | List, detail | Re-check the selected repository with `lookout check <id> --json` as a child |
| `f` | List, detail | The fix key: on a checked repository that fails a check, required or recommended, run `bridge specify <id> --readiness --json` as a child to open a specify session; only with a supported `bridge` |
| `Esc` | List | Clear the text filter, then the status filter, then quit |
| `q`, Ctrl-C | List | Quit |

The selection keeps its repository ID across refreshes, new reports, and filters; when the ID is gone, the first shown row is selected. Only one check runs at a time: `s` and `c` do nothing while one runs. When the child ends, the view reads the saved report again. The view reads the saved report every 2 seconds. A fix run runs apart from the check, so `f` never waits for `s` or `c`, and only one fix run runs at a time. `f` does nothing on `check failed` and `not checked` rows, on rows that pass all six checks, and while a fix run is active. On `q`, Ctrl-C, SIGTERM, or SIGHUP, it sends SIGTERM to a running check child and a running fix child, waits for both to stop, and restores the terminal: it leaves the alternate screen, shows the cursor, and turns raw mode off. The view itself writes no files; only the check child writes the report.

The view looks up `bridge` once when it starts, after its first draw: through `NAUTILUS_BRIDGE`, which names a Bridge checkout whose `bin/bridge.js` it runs with Node, or else `bridge` on `PATH`. It reads `bridge --version --json` and uses the Bridge only within `^3.1`, the first Bridge with `bridge specify --readiness`. When `bridge` is missing or its version is outside the range, the view works as before, without the fix key ([rule II](../CONSTITUTION.md#ii-the-lookout-needs-charts-and-reaches-other-modules-only-through-their-commands), [nautilus-bridge ADR 0036](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/adr/0036-the-bridge-and-the-lookout-call-each-other-through-their-commands.md)). The Bridge's default harness applies.

The view uses its own fixed palette based on gruvbox dark ([ADR 0004](adr/0004-the-view-uses-its-own-palette.md)). It writes 24-bit colours when `COLORTERM` is `truecolor` or `24bit`, the 256 colours when `TERM` contains `256color`, and the 16 ANSI colours otherwise. With `NO_COLOR`, pills show their label in brackets, such as `[ready 9]`; the selected row starts with `>`; the stacked bar uses `█`, `▓`, and `░`; and the view writes no escape sequences for colours or styles.

### `lookout describe [--json]`

Prints the module, its error codes, and its commands, with their options, output fields, and error codes, from the one command table in `src/adapters/cli.ts`.

### `lookout --version [--json]`

Prints `lookout <version>`, or `{"module": "lookout", "version": "<version>"}` with `--json`. The version comes from `package.json`.

## Errors

Every error exits with code 1. With `--json`, the error goes to standard output as `{"error": {"code", "message", "details"}}`; without it, the message goes to standard error.

| Code | Exit code | When |
| --- | --- | --- |
| `usage` | 1 | The command, an argument, or an option is invalid, such as an unknown command or option, a missing `<id>`, or `--json` given twice. |
| `external` | 1 | Charts is missing, or Charts, Git, or the state folder failed, such as an unreadable saved report. An error code from Charts that the Lookout does not know also becomes `external`. |
| `module-version-unsupported` | 1 | The version of Charts is outside `^3.0`; `check` and `suggest` stop before they read a repository. |
| `unsupported-runtime` | 1 | Node is older than the version that `package.json` requires, 26 or later; `bin/lookout.js` checks it before it loads the TypeScript files. |
| `unknown-repository` | 1 | Charts lists no repository with the ID given to `check <id>` or `suggest <id>`. |
| `no-report` | 1 | `check <id>` finds no saved report; run `lookout check` first. |
| `no-terminal` | 1 | `lookout view` has no interactive terminal on standard input and output. |

## Environment

| Variable | Effect |
| --- | --- |
| `NAUTILUS_CHARTS` | Runs `bin/charts.js` from this Charts checkout with Node instead of `charts` on `PATH`. |
| `NAUTILUS_BRIDGE` | Runs `bin/bridge.js` from this Bridge checkout with Node instead of `bridge` on `PATH`, for the fix key of `lookout view`. |
| `XDG_STATE_HOME` | The base of the state folder; the default is `~/.local/state`. |
| `NO_COLOR` | Prints `yes` and `no` instead of `✓` and `✗`, and turns off the colours and styles of `lookout view`. |
| `COLORTERM`, `TERM` | The colour depth of `lookout view`: 24-bit, 256, or 16 colours. |
