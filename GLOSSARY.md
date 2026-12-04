# Nautilus Lookout

The Lookout checks whether the repositories in Charts are ready for agents to work in.

## Language

**Lookout**:
The Nautilus module, with the command `lookout`, that checks the agent readiness of the repositories that Charts lists and keeps the latest readiness report. It writes nothing to the repositories it checks.
_Avoid_: readiness station, readiness tool

**Agent readiness**:
A status that shows whether a repository has the agreed files and guidance an agent needs to work there, and whether that guidance is sharp and small enough.
_Avoid_: AI readiness, AI ready, repository health

**Profile**:
The kind of repository the Lookout judges, `code`, `infra`, or `config`, chosen from its Charts tags; the strictest wins, and a repository without a tag is `code`. The profile decides which readiness checks apply, whether each is required or recommended, and the guidance budget and ceiling.
_Avoid_: repository type, kind, category

**Readiness check**:
A check of one part of a repository's agent readiness, such as a non-empty `README.md` or a verify command named in `AGENTS.md`. In a repository's profile it is required, recommended, or does not apply. Unlike a prerequisite, it does not block a change.
_Avoid_: prerequisite, requirement, rule

**Required check**:
A readiness check that a repository must pass to be ready in its profile, such as `readme`, `guidance`, and `guidance-ceiling`. A failed required check makes the repository not ready.
_Avoid_: mandatory check

**Recommended check**:
A readiness check that a repository must pass to be fully ready, but not to be ready, in its profile, such as `adr`, `skills`, and `guidance-budget`.
_Avoid_: optional check, bonus check

**Fully ready**:
The status of a repository that the Lookout read and that passes every readiness check that applies in its profile.
_Avoid_: complete, perfect, green

**Ready**:
The status of a repository that the Lookout read and that passes every required check of its profile but fails at least one recommended check.
_Avoid_: green, healthy, partly ready

**Not ready**:
The status of a repository that the Lookout read and that fails at least one required check of its profile, however many other checks it passes.
_Avoid_: failed, red, partly ready

**Startup guidance**:
What an agent loads when it starts in a repository, estimated in tokens as characters ÷ 4: the root `AGENTS.md` and `CLAUDE.md` with the files they import with `@path`, the largest chain of nested `AGENTS.md` files, and the name and description of every agent skill. Linked files do not count.
_Avoid_: context size, prompt size

**Guidance budget**:
The startup guidance a profile allows before the recommended `guidance-budget` check fails: 3,000 tokens for `code` and `infra`, 1,500 for `config`.
_Avoid_: token limit, soft limit

**Guidance ceiling**:
The startup guidance a profile allows before the required `guidance-ceiling` check fails, which makes the repository not ready: 6,000 tokens for `code` and `infra`, 3,000 for `config`.
_Avoid_: hard limit, maximum

**Agent skill**:
A `SKILL.md` directly in a subfolder of `.agents/skills/` or `.claude/skills/` whose frontmatter has a non-empty `name` and `description`. Agents load only its name and description at startup.
_Avoid_: plugin, command, prompt

**Check failed**:
The status of a repository that the Lookout tried but could not read, for example because the clone failed or asked for a password. The report gives the reason.
_Avoid_: error, broken

**Not checked**:
The status of a repository that the Lookout did not try to read, because Charts gives it neither a remote nor a usable local checkout with a default branch. The report gives the reason.
_Avoid_: skipped, unknown

**Readiness report**:
The result of the latest `lookout check`: when it ran, the totals per status, and each repository's status, profile, passed checks, startup guidance tokens, reason, and the time its row was checked. A report of an earlier form counts as no report. A re-check replaces one row. The Lookout saves it as `readiness.json` in its own state folder, and others read it only through `lookout show --json`.
_Avoid_: readiness result, readiness file, scan

**Re-check**:
A check of one repository with `lookout check <id>`, or `c` in the readiness view, that replaces only that repository's row and its time in the saved readiness report. The report's own time stays the time of the last full check. It needs a saved report.
_Avoid_: single check, refresh, partial check

**Suggestion**:
A failed readiness check with its fix hint and the repository facts that help fix it. `lookout suggest <id>` prints one for each failed check of a repository, after a fresh read that replaces its row in the saved readiness report. It writes nothing to the repository.
_Avoid_: fix, recommendation, skeleton

**Readiness view**:
The terminal screen of `lookout view`: an overview of the saved readiness report, a list of its repositories, and the selected repository's detail with fix hints. It reads the report every 2 seconds, starts a full check or a re-check as a child, and writes no files itself except its records in the Lookout log.
_Avoid_: dashboard, readiness screen, TUI

**Fix key**:
The key in the Lookout view that asks the Bridge to open a specify session for the selected repository.
_Avoid_: fix button, auto-fix

**Fix hint**:
The one-line instruction that says what to add for a failed readiness check, shown by `lookout suggest` and `lookout view`.
_Avoid_: fix, remedy

**Repository facts**:
What `lookout suggest` reports about a repository to help draft a fix: its guidance files, script names, top languages, profile, startup guidance tokens, and Charts context.
_Avoid_: metadata

**State folder**:
The Lookout's own folder for its saved report and its log, `nautilus-lookout/` under `$XDG_STATE_HOME` or `~/.local/state`.
_Avoid_: cache, data folder

**Lookout log**:
The record of the Lookout's own runs on one machine, one structured record per event with an event name and a severity, each about a run or one repository; one file per UTC day in the state folder, the last 14 days kept. `lookout log` prints it.
_Avoid_: debug log, history, audit log

**Log event name**:
The stable `lookout.*` name of one kind of event in the Lookout log, by which readers tell events apart, not by their wording. `lookout describe --json` lists them.
_Avoid_: event code, event type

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
A Nautilus module that calls other modules through their commands to do its work: the Bridge, the Lookout, and Sonar. A record module, such as Charts, the Logbook, or the Library, keeps only its own data and calls no other module. Only workflow modules call other modules ([ADR 0008](docs/adr/0008-the-lookout-reaches-other-modules-only-through-their-commands.md)).
_Avoid_: orchestrator

**Module owner**:
The person who approves changes to a Nautilus module's constitution.
_Avoid_: repository owner (the Charts field), owner
