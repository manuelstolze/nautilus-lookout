# Structure

This document describes how nautilus-lookout is laid out and what its commands do. The mandatory rules are in [CONSTITUTION.md](../CONSTITUTION.md), and the terms in [GLOSSARY.md](../GLOSSARY.md).

## Layout

```text
bin/lookout.js          the `lookout` command: checks the Node version, then loads scripts/lookout.ts
scripts/lookout.ts      the composition root: reads package.json, wires the process runner, environment, and home folder
scripts/tag-version.mjs tags main with v<version> from package.json; run by .github/workflows/tag-version.yml
src/adapters/cli.ts     the command line: the command table, dispatch, show, describe, and --version
src/readiness/          the readiness check, copied from the Bridge
  readiness.ts          `check`: finds and version-checks Charts, reads, checks, saves, and prints the report
  checks.ts             the six readiness checks and the status rules
  readers.ts            temporary shallow clones and local default-branch refs (ADR 0002)
  readiness-file.ts     the report's form, and reading and writing readiness.json
  charts.ts             the Charts commands: catalog list, find, and show
  modules.ts            finding `charts` on PATH or through NAUTILUS_CHARTS, and running it with --json
  versions.ts           the supported Charts range, ^3.0, and the version check
  state.ts              the state folder, nautilus-lookout/
  errors.ts             the error codes; every error exits with code 1
tests/                  node:test tests; tests/readiness/ holds the tests carried over from the Bridge
docs/adr/               architecture decision records
brand/                  the shared Nautilus brand and the Lookout icon
.agents/skills/         the shared engineering skills; .claude/skills/ links to them
```

## Commands

Every command takes `--json`, which may stand anywhere. Errors go to standard error as text, or to standard output as `{"error": {"code", "message", "details"}}` with `--json`, and exit with code 1. `lookout describe --json` lists every command, option, output field, and error code.

### `lookout check [--json]`

Reads every repository that Charts lists, across all catalogs, and runs the six readiness checks. A repository with a remote is read through a temporary shallow clone of its default branch; one without a remote through the default-branch ref of its usable local checkout; one with neither is `not checked`.

| Check | Kind |
| --- | --- |
| `README.md` | required |
| `CONTRIBUTING.md` | required |
| `AGENTS.md` or `CLAUDE.md` | required |
| `GLOSSARY.md` or `GLOSSARY-MAP.md` | recommended |
| `docs/adr/` contains a file | recommended |
| `CONSTITUTION.md` | recommended |

A file passes when it is not empty on the default branch. The required checks give the status: `ready` when all pass, `partly ready` when some pass, and `not ready` when none pass. A repository that could not be read is `check failed`, and the report gives the reason.

The text output is one row per repository, then the totals:

```text
Repository ID | Status | Passed | README.md | CONTRIBUTING.md | AGENTS.md or CLAUDE.md | GLOSSARY.md or GLOSSARY-MAP.md | docs/adr/ contains a file | CONSTITUTION.md
alpha | ready | 3/6 | ✓ | ✓ | ✓ | ✗ | ✗ | ✗
Totals: ready 1, partly ready 0, not ready 0, check failed 0, not checked 0
```

When `NO_COLOR` is set, even to an empty value, the marks are `yes` and `no`. With `--json`, `check` prints only the report:

```json
{"checked_at": "2026-11-28T12:00:00.000Z", "totals": {"ready": 1, "partly_ready": 0, "not_ready": 0, "check_failed": 0, "not_checked": 0}, "repositories": [{"id": "alpha", "status": "ready", "passed": 3, "total": 6, "checks": [{"name": "README.md", "kind": "required", "passed": true}]}]}
```

The `checks` list always holds all six checks; the example shortens it. `check` saves the report as `readiness.json` in `$XDG_STATE_HOME/nautilus-lookout/`, or in `~/.local/state/nautilus-lookout/` when `XDG_STATE_HOME` is not set, and replaces the previous report. When Charts is missing or its version is outside `^3.0`, `check` prints the reason and exits with code 1. A completed check exits with code 0 for any repository status.

### `lookout show [--json]`

Prints the saved report without checking, in the same text or JSON form as `check`. With no saved report, it prints ``No readiness report yet; run `lookout check`.``, or `{"report":null}` with `--json`, and exits with code 0. Other modules read the report only through `lookout show --json`.

### `lookout describe [--json]`

Prints the module, its error codes, and its commands, with their options, output fields, and error codes, from the one command table in `src/adapters/cli.ts`.

### `lookout --version [--json]`

Prints `lookout <version>`, or `{"module": "lookout", "version": "<version>"}` with `--json`. The version comes from `package.json`.

## Environment

| Variable | Effect |
| --- | --- |
| `NAUTILUS_CHARTS` | Runs `bin/charts.js` from this Charts checkout with Node instead of `charts` on `PATH`. |
| `XDG_STATE_HOME` | The base of the state folder; the default is `~/.local/state`. |
| `NO_COLOR` | Prints `yes` and `no` instead of `✓` and `✗`. |
