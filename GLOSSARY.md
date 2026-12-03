# Nautilus Lookout

The Lookout checks whether the repositories in Charts are ready for agents to work in.

## Language

**Lookout**:
The Nautilus module, with the command `lookout`, that checks the agent readiness of the repositories that Charts lists and keeps the latest readiness report. It writes nothing to the repositories it checks.
_Avoid_: readiness station, readiness tool

**Agent readiness**:
A status that shows whether a repository has the agreed files and guidance an agent needs to work there.
_Avoid_: AI readiness, AI ready, repository health

**Readiness check**:
A check of one part of a repository's agent readiness, such as a non-empty `README.md`. It is either required or recommended. Unlike a prerequisite, it does not block a change.
_Avoid_: prerequisite, requirement, rule

**Required check**:
A readiness check that decides a repository's status: `README.md`, `CONTRIBUTING.md`, and `AGENTS.md` or `CLAUDE.md`.
_Avoid_: mandatory check

**Recommended check**:
A readiness check that counts toward the passed checks but does not change the status: a glossary, a file in `docs/adr/`, and `CONSTITUTION.md`.
_Avoid_: optional check, bonus check

**Ready**:
The status of a repository that the Lookout read and that passes every required check.
_Avoid_: green, healthy

**Partly ready**:
The status of a repository that the Lookout read and that passes some, but not all, required checks.
_Avoid_: partial, yellow

**Not ready**:
The status of a repository that the Lookout read and that passes no required check.
_Avoid_: failed, red

**Check failed**:
The status of a repository that the Lookout tried but could not read, for example because the clone failed or asked for a password. The report gives the reason.
_Avoid_: error, broken

**Not checked**:
The status of a repository that the Lookout did not try to read, because Charts gives it neither a remote nor a usable local checkout with a default branch. The report gives the reason.
_Avoid_: skipped, unknown

**Readiness report**:
The result of the latest `lookout check`: when it ran, the totals per status, and each repository's status, passed checks, reason, and the time its row was checked. A re-check replaces one row. The Lookout saves it as `readiness.json` in its own state folder, and others read it only through `lookout show --json`.
_Avoid_: readiness result, readiness file, scan

**Re-check**:
A check of one repository with `lookout check <id>`, or `c` in the readiness view, that replaces only that repository's row and its time in the saved readiness report. The report's own time stays the time of the last full check. It needs a saved report.
_Avoid_: single check, refresh, partial check

**Suggestion**:
A failed readiness check with its fix hint and the repository facts that help fix it. `lookout suggest <id>` prints one for each failed check of a repository, after a fresh read that replaces its row in the saved readiness report. It writes nothing to the repository.
_Avoid_: fix, recommendation, skeleton

**Readiness view**:
The terminal screen of `lookout view`: an overview of the saved readiness report, a list of its repositories, and the selected repository's detail with fix hints. It reads the report every 2 seconds, starts a full check or a re-check as a child, and writes no files itself.
_Avoid_: dashboard, readiness screen, TUI

**Fix key**:
The key in the Lookout view that asks the Bridge to open a specify session for the selected repository.
_Avoid_: fix button, auto-fix

**Fix hint**:
The one-line instruction that says what to add for a failed readiness check, shown by `lookout suggest` and `lookout view`.
_Avoid_: fix, remedy

**Repository facts**:
What `lookout suggest` reports about a repository to help draft a fix: its guidance files, script names, top languages, and Charts context.
_Avoid_: metadata, profile

**State folder**:
The Lookout's own folder for its saved report, `nautilus-lookout/` under `$XDG_STATE_HOME` or `~/.local/state`.
_Avoid_: cache, data folder

**Temporary shallow clone**:
A clone of only a repository's default branch tip, made for one read and removed after it.
_Avoid_: checkout, mirror

**Default-branch ref**:
Git's stored name for the default branch in a local checkout, which the Lookout reads without checking it out.
_Avoid_: local branch, HEAD

**Charts**:
The Nautilus module, with the command `charts`, that lists systems, repositories, and externals. The Lookout gets its repositories from it.
_Avoid_: catalog tool, registry

**Workflow module**:
A Nautilus module that calls other modules through their commands: the Bridge, the Lookout, and Sonar. The [Bridge glossary](https://github.com/manuelstolze/nautilus-bridge/blob/main/GLOSSARY.md) holds the stack-wide definition.
_Avoid_: orchestrator

**Module owner**:
The person who approves changes to a Nautilus module's constitution.
_Avoid_: repository owner (the Charts field), owner
