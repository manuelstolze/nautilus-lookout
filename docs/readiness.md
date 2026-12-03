# Agent readiness

`lookout check [--json]` checks the agent readiness of each repository listed by Charts. Agent readiness is a status and count that show whether a repository has the agreed files and guidance for agent work. The command needs Charts and Git. `lookout show [--json]` prints the saved report without checking.

## Checks

The command checks these files at each repository's root. The `docs/adr/` check looks for at least one file in that folder.

| Check | Kind | Why |
| --- | --- | --- |
| `README.md` exists and is not empty | Required | It says what the repository is and how to run it. |
| `CONTRIBUTING.md` exists and is not empty | Required | It holds the branch, commit, and check conventions an agent must follow. |
| `AGENTS.md` or `CLAUDE.md` exists and is not empty | Required | It is the file that agent harnesses load first. |
| `GLOSSARY.md` or `GLOSSARY-MAP.md` exists and is not empty | Recommended | It holds the shared terms, so agents use the domain's language. |
| `docs/adr/` contains at least one file | Recommended | It records why decisions were made, so agents don't reverse them. |
| `CONSTITUTION.md` exists and is not empty | Recommended | It holds the mandatory rules. |

A checked repository is `ready` when all three required checks pass, `partly ready` when some but not all required checks pass, and `not ready` when no required checks pass. The three recommended checks affect the passed count but not the status. Each row shows the passed count out of six.

A repository is `check failed` when the Lookout cannot read it. It is `not checked` when Charts does not give the local path or default branch needed to read a local repository. These statuses are separate from the three readiness statuses.

## How the command reads repositories

The Lookout gets catalog names from `charts catalog list --json`. It runs `charts find --catalog <name> --json` once for each catalog and combines the results. It gets each repository's local path with `charts show <id> --json`. Before that, it checks that `charts --version --json` reports a version in the range `^3.0`.

For an entry with a remote, the Lookout reads the default branch through a temporary, shallow Git clone. A shallow clone has limited history. Git downloads only the checked file contents that it needs. The Lookout does not read or change the local checkout, even when Charts lists one. It removes the temporary clone after the read. The clone does not wait for a password prompt.

For an entry without a remote, the Lookout reads the default-branch ref from the local checkout when Charts reports a usable local path and a default branch. A ref is Git's stored name for a branch. It does not fetch or check out a branch. Without a usable path or default branch, the result is `not checked` with a reason.

A read error, such as a failed clone, gives `check failed` and the error reason. The command does not reuse an earlier result for that repository. [ADR 0002](adr/0002-read-repositories-through-temporary-shallow-clones.md) records why the Lookout reads repositories this way.

Limits: the Lookout reads at most four repositories at once. Each repository read has one 60-second deadline that all of its Git commands share, from the clone or the first ref read to the last file read. A read that passes the deadline stops its Git command and gives `check failed` with a Git timeout as the reason.

See also [`lookout suggest`](structure.md#lookout-suggest-id---json), which re-checks one repository and prints its fix hints and repository facts, and [`lookout view`](structure.md#lookout-view---json), which shows the saved report in the terminal.

## Output and stored result

Without `--json`, the command prints one row per repository. Each row shows the repository ID, status, passed count, and one pass or fail mark for each check. It then prints totals for all five statuses. With `NO_COLOR`, it uses `yes` and `no` marks.

With `--json`, the command prints only the report as JSON. The report has `checked_at`, totals, and one row per repository. Each row has its ID, status, passed count, total, checks, when needed a reason, and its own `checked_at`. A full check gives every row the report's `checked_at`. `check_failed` and `not_checked` are separate total fields.

`lookout check <id> [--json]` re-checks one repository with the same checks and reading rules. It replaces only that row and the row's `checked_at` in the saved report, updates the totals, keeps the report's `checked_at` as the time of the last full check, and prints the row. It fails with `unknown-repository` when Charts lists no repository with that ID, and with `no-report` when no report is saved yet.

The command saves the latest report as `readiness.json` on this machine. It uses `$XDG_STATE_HOME/nautilus-lookout/` when `XDG_STATE_HOME` is set. Otherwise, it uses `~/.local/state/nautilus-lookout/`. It never reads or writes the Bridge's `nautilus-bridge/` folder. A completed run exits with code 0 for any repository status. If Charts is not available or its version is not supported, it prints that fact and exits with code 1.

## Showing the saved report

`lookout show` prints the saved report in the same rows and totals as `check`, and `lookout show --json` prints the same JSON report. It runs neither Charts nor Git. When no report has been saved, it prints ``No readiness report yet; run `lookout check`.``, or `{"report":null}` with `--json`, and exits with code 0. Other modules and tools read the report only this way ([constitution rule III](../CONSTITUTION.md#iii-the-lookout-alone-defines-and-writes-its-report)).
