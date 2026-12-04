# Agent readiness

`lookout check [--json]` checks the agent readiness of each repository listed by Charts. Agent readiness is a status and count that show whether a repository has the agreed files and guidance for agent work, and whether that guidance is sharp and small enough. The command needs Charts and Git. `lookout show [--json]` prints the saved report without checking.

## Profiles

Each repository gets exactly one profile from its Charts tags. The profile decides which checks apply and whether each is required or recommended.

| Tag | Profile |
| --- | --- |
| `infrastructure` | `infra` |
| `config` | `config` |
| any other tag, or no tag | `code` |

When a repository's tags lead to several profiles, the strictest wins, in the order `code` > `infra` > `config`. A gap in Charts therefore never makes a repository look better.

## Checks

The checks read the default branch only. Each check is a function over one read-only view of the repository's tree ([ADR 0005](adr/0005-checks-read-the-repository-tree-through-one-view.md)).

| Check | What passes | `code` | `infra` | `config` | Why |
| --- | --- | --- | --- | --- | --- |
| `readme` | `README.md` exists and is not empty | R | R | R | It says what the repository is and how to run it. |
| `contributing` | `CONTRIBUTING.md` exists and is not empty | R | R | r | It holds the branch, commit, and check conventions an agent must follow. |
| `guidance` | `AGENTS.md` exists and is not empty, and `CLAUDE.md` is a symbolic link to it or contains `@AGENTS.md` | R | R | R | Codex and most harnesses load `AGENTS.md`; Claude Code loads only `CLAUDE.md`. |
| `glossary` | `GLOSSARY.md` or `GLOSSARY-MAP.md` exists and is not empty | R | r | – | It holds the shared terms, so agents use the domain's language. |
| `verify-command` | `AGENTS.md` names, in backticks, a command that exists in the repository | R | r | – | An agent can check its own work. |
| `guidance-ceiling` | The startup guidance is within the ceiling | R | R | R | Guidance above the ceiling crowds out the work itself. |
| `links` | The relative links in `README.md`, `CONTRIBUTING.md`, and `AGENTS.md` resolve | r | r | r | A broken link sends an agent nowhere. |
| `adr` | `docs/adr/` contains at least one file | r | r | – | It records why decisions were made, so agents don't reverse them. |
| `skills` | At least one agent skill with `name` and `description` frontmatter | r | r | r | Skills give agents repeatable procedures that load only when needed. |
| `guidance-index` | `AGENTS.md` links `CONTRIBUTING.md` and the glossary, each on a line with a hint on when to read it | r | r | r | Agents read linked detail on demand instead of at startup. |
| `guidance-budget` | The startup guidance is within the budget | r | r | r | Small guidance leaves room for the task. |

R is required, r is recommended, and – means the check does not apply. A check that does not apply counts neither as passed nor in the total, so a `config` repository has 8 checks and the others 11. `guidance-index` asks for the glossary link only where `glossary` applies.

Details of the checks:

- **`guidance`:** a `CLAUDE.md` that is neither a symbolic link to `AGENTS.md` nor contains `@AGENTS.md` fails, even when it has content. A repository with only `AGENTS.md` fails too, because Claude Code never loads that file.
- **`verify-command`:** the commands are the inline code spans and the fenced code lines of `AGENTS.md` only. A command passes when it names a `package.json` script (`npm test`, `npm run lint`, `pnpm build`), a Makefile target (`make check`), a justfile recipe (`just test`), a script file in the repository (`./scripts/check.sh`, `bash scripts/check.sh`), or a known wrapper whose file or manifest exists: `./gradlew` with `gradlew`, `./mvnw` with `mvnw`, `mvn` with `pom.xml`, `go` with `go.mod`, `cargo` with `Cargo.toml`, or `npx nx` with `package.json`. The Lookout never runs a command.
- **`links`:** links with a scheme, such as `https:` or `mailto:`, and pure anchors are ignored; the anchor of a relative link is cut off. A link may point to a file or a folder.
- **`skills`:** an agent skill is a `SKILL.md` directly in a subfolder of `.agents/skills/` or `.claude/skills/`, a symbolically linked subfolder included, whose frontmatter has a non-empty `name` and `description`.
- **`guidance-index`:** the line with the link must say more than the link itself, such as ``- [CONTRIBUTING.md](CONTRIBUTING.md): read before you commit.``

Only `AGENTS.md` and `CLAUDE.md` are checked. Other harness files, such as `GEMINI.md`, `.github/copilot-instructions.md`, and `.cursor/rules`, are not checked and count toward nothing.

## Statuses

A repository that the Lookout read has exactly one of three statuses:

- `not ready` when any applicable required check fails;
- `ready` when every applicable required check passes but some applicable recommended check fails;
- `fully ready` when every applicable check passes.

A required gap always blocks `ready`, however many other checks pass. A repository is `check failed` when the Lookout cannot read it. It is `not checked` when Charts does not give the local path or default branch needed to read a local repository. These two statuses are separate from the three readiness statuses.

## Startup guidance

The startup guidance is an estimate of how many tokens an agent loads when it starts in the repository. The Lookout counts characters and divides by 4, rounded up, per file. The sum has four parts:

- **root:** the root `AGENTS.md` and `CLAUDE.md`, each file counted once after following symbolic links, so a `CLAUDE.md` that links to `AGENTS.md` adds nothing;
- **imports:** every file that they import with `@path`, recursively, each counted once; an import loop is followed once, and imports in code and from the home folder are left out;
- **nested:** the largest sum along one chain of nested `AGENTS.md` files from the root to a leaf folder, without `node_modules/`, `vendor/`, `dist/`, and `build/`;
- **skills:** the `name` and `description` of every agent skill.

Plain Markdown links do not count, because agents read linked files only when needed. A file over 1 MiB counts as its size in characters and is not parsed for imports.

| Profile | Budget | Ceiling |
| --- | --- | --- |
| `code` | 3,000 tokens | 6,000 tokens |
| `infra` | 3,000 tokens | 6,000 tokens |
| `config` | 1,500 tokens | 3,000 tokens |

Above the budget, `guidance-budget` fails, which is recommended; above the ceiling, `guidance-ceiling` fails, which is required. The estimate needs no tokenizer and is close enough for a budget, but it undercounts German and code-heavy text by about 25%.

## How the command reads repositories

The Lookout gets catalog names from `charts catalog list --json`. It runs `charts find --catalog <name> --json` once for each catalog and combines the results. It gets each repository's local path with `charts show <id> --json`. Before that, it checks that `charts --version --json` reports a version in the range `^4.0`.

For an entry with a remote, the Lookout reads the default branch through a temporary, shallow Git clone. A shallow clone has limited history. Git downloads only the file contents that the checks read, in one request after it lists the tree, and fetches any other file, such as an imported one, when a check reads it. The Lookout does not read or change the local checkout, even when Charts lists one. It removes the temporary clone after the read. The clone does not wait for a password prompt.

For an entry without a remote, the Lookout reads the default-branch ref from the local checkout when Charts reports a usable local path and a default branch. A ref is Git's stored name for a branch. It does not fetch or check out a branch. Without a usable path or default branch, the result is `not checked` with a reason.

A read error, such as a failed clone, gives `check failed` and the error reason. The command does not reuse an earlier result for that repository. [ADR 0002](adr/0002-read-repositories-through-temporary-shallow-clones.md) records why the Lookout reads repositories this way.

Limits: the Lookout reads at most four repositories at once. Each repository read has one 60-second deadline that all of its Git commands share, from the clone or the first ref read to the last file read. A read that passes the deadline stops its Git command and gives `check failed` with a Git timeout as the reason.

See also [`lookout suggest`](structure.md#lookout-suggest-id---json), which re-checks one repository and prints its fix hints and repository facts, and [`lookout view`](structure.md#lookout-view---json), which shows the saved report in the terminal.

## Output and stored result

Without `--json`, the command prints one row per repository. Each row shows the repository ID, status, profile, passed count out of the applicable checks, the guidance tokens next to the profile's budget, such as `2400/3000`, and one mark for each of the eleven checks: pass, fail, or `–` when the check does not apply. It then prints totals for all five statuses. With `NO_COLOR`, it uses `yes` and `no` marks.

With `--json`, the command prints only the report as JSON. The report has `checked_at`, totals, and one row per repository. The totals have exactly the keys `fully_ready`, `ready`, `not_ready`, `check_failed`, and `not_checked`. Each row has its ID, status, `profile`, passed count, `total` (the number of applicable checks), `checks` (the applicable checks, each with `name`, `kind`, and `passed`), `guidance_tokens`, when needed a reason, and its own `checked_at`. `guidance_tokens` is null when the repository was not read. A full check gives every row the report's `checked_at`.

`lookout check <id> [--json]` re-checks one repository with the same checks and reading rules. It replaces only that row and the row's `checked_at` in the saved report, updates the totals, keeps the report's `checked_at` as the time of the last full check, and prints the row. It fails with `unknown-repository` when Charts lists no repository with that ID, and with `no-report` when no report is saved yet.

The command saves the latest report as `readiness.json` on this machine. A saved report of an earlier form, such as one from Lookout 1.x, counts as no report: `show` and `view` say to run `lookout check`, `check <id>` fails with `no-report`, and `suggest` updates no report. One `lookout check` saves the new form. It uses `$XDG_STATE_HOME/nautilus-lookout/` when `XDG_STATE_HOME` is set. Otherwise, it uses `~/.local/state/nautilus-lookout/`. It never reads or writes the Bridge's `nautilus-bridge/` folder. Beside the report, the Lookout writes its own log of its runs there as `lookout-YYYY-MM-DD.jsonl`, which `lookout log` prints; the log holds each read's status and timing and the full reason of a `check failed` read for 14 days, while `readiness.json` keeps only the last result ([the log](structure.md#lookout-log---date-yyyy-mm-dd---json)). A completed run exits with code 0 for any repository status. If Charts is not available or its version is not supported, it prints that fact and exits with code 1.

## Showing the saved report

`lookout show` prints the saved report in the same rows and totals as `check`, and `lookout show --json` prints the same JSON report. It runs neither Charts nor Git. When no report has been saved, it prints ``No readiness report yet; run `lookout check`.``, or `{"report":null}` with `--json`, and exits with code 0. Other modules and tools read the report only this way ([constitution rule III](../CONSTITUTION.md#iii-the-lookout-alone-defines-and-writes-its-report)).
