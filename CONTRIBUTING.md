# Contributing to nautilus-lookout

nautilus-lookout checks the agent readiness of the repositories in Charts. Read [the README](./README.md), [the constitution](./CONSTITUTION.md), [the shared conventions](./docs/conventions.md), and [the structure](./docs/structure.md) before contributing. The constitution's rules are mandatory; this guide holds the Lookout's own conventions.

## Scope and change discipline

- Keep changes small, focused, and easy to review.
- Read the relevant instructions, skills, templates, and documents before changing them.
- Update documentation when a change affects how the module is used.
- Check changes with commands or examples suited to the files changed.
- Do not commit credentials, secrets, personal settings, or machine-specific paths.

## Shared conventions

The skill layout and the command-line contract follow [the shared conventions](./docs/conventions.md), as [rule V](./CONSTITUTION.md#v-every-change-follows-the-shared-conventions) of the constitution requires. `docs/conventions.md` is a copy from the Bridge: change it in [nautilus-bridge](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/conventions.md) first, then copy it here unchanged in the Lookout's own change. All other rules are in this guide, aligned with the Bridge's branch, commit, version, tooling, repository-file, and check rules.

## Tooling

The Lookout uses the [shared Nautilus toolchain](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/overview.md#toolchain). All tooling is TypeScript that Node runs directly: `tsconfig.json` sets `erasableSyntaxOnly`, so the type check (`tsc --noEmit`) rejects, for example, enums and parameter properties, and tests use `node:test`. Add a runtime dependency only when the standard library is not enough, and commit `package-lock.json` with it. The Lookout's only runtime dependencies are Ink and React at exact versions, for `lookout view` ([ADR 0003](./docs/adr/0003-the-view-draws-with-ink-and-react-without-jsx.md)). `bin/lookout.js` is the `lookout` command; it checks Node before it loads the Lookout, and the [README](./README.md#setup) shows how to link it into `~/.local/bin`.

Keep production code under `src/`, the entry point in `scripts/`, and tests under `tests/`.

## Repository files

Every Nautilus module has these files at its root.

| File | Holds |
| --- | --- |
| `README.md` | Getting started with the module and its own setup |
| `CONTRIBUTING.md` | The module's contributing rules, with the same sections for tooling (`Tooling`) and the documentation map (`Documentation`) |
| `AGENTS.md` | The entry point for any agent working in the repository |
| `CLAUDE.md` | A symbolic link to `AGENTS.md` |
| `CONSTITUTION.md` | The module's mandatory rules, including the rule that binds every change to `docs/conventions.md` |
| `GLOSSARY.md` | The module's terms |
| `docs/conventions.md` | The [shared conventions](./docs/conventions.md), copied unchanged from the Bridge |
| `LICENSE` | The MIT license |
| `SECURITY.md` | The security policy, copied unchanged from Charts |
| `CODE_OF_CONDUCT.md` | The code of conduct, copied unchanged from Charts |

## Versions

The Lookout version describes its commands and their contract: its commands, options, `--json` fields, the report's form, and error codes ([docs/structure.md](./docs/structure.md#commands)). Check it with `lookout --version`, which `lookout describe --json` also reports; use the `major.minor.patch` format.

- **Major:** a command, option, output field, or error code is removed or changes its meaning.
- **Minor:** a command, option, output field, or error code is added.
- **Patch:** a change callers cannot see, such as a fix or a documentation change.

Set the version in the merge request. The bump is its own commit, which changes only `package.json` and `package-lock.json`:

1. Edit `version` in `package.json`.
2. Run `npm install --package-lock-only` so that `package-lock.json` carries the same version.
3. Commit with `🔧 chore(<scope>): bump version to <x.y.z>`, with the scope from [Commit messages](#commit-messages).

After the merge, the [`tag-version` workflow](./.github/workflows/tag-version.yml) tags `v<version>` on `main`; do not tag by hand.

## Branches and merge requests

Use a branch for changes that will be shared for review, in this format ([Bridge ADR 0016](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/adr/0016-commits-and-branches-use-the-ticket-as-their-scope.md)):

```text
<type>/<scope>_<short-description>
```

The type is one from the [type table](#commit-messages). The short description is lowercase and hyphen-separated.

For a recorded change, the scope is required. Choose it in this order:

1. The ticket ID, when one is set.
2. Otherwise, `<ticket-key>-0`, when Charts provides a ticket key.
3. Otherwise, the Logbook change ID.

For an unrecorded change or work outside a change, use the ticket named by the change owner, else `<ticket-key>-0` when Charts provides a ticket key, else `<repository-key>-0` when Charts provides a repository key. If none exists, use `<type>/<short-description>` without a scope.

```text
feat/D6Y-1234_add-security-check
fix/D6Y-0_clone-timeout
docs/NLK-0006_explain-not-checked
```

When using a shared remote, open a merge request (a GitHub pull request) before merging. Keep it focused, explain why the change is needed, and list the checks you ran and any known limitations.

## Commit messages

Use this commit header:

```text
<emoji> <type>(<scope>): <imperative subject>
```

Any emoji is allowed, but use exactly one, and the type must be one from this table. The emoji in the table is the usual choice for its type.

| Emoji | Type | Use for |
| --- | --- | --- |
| ✨ | `feat` | A new feature |
| 🐛 | `fix` | A bug fix |
| ✏️ | `fix` | A typo or wording fix in content |
| 📝 | `docs` | Documentation-only changes |
| 💄 | `style` | Formatting changes without logic changes |
| ♻️ | `refactor` | Code restructuring without a feature or fix |
| ⚡️ | `perf` | Performance improvements |
| ✅ | `test` | Adding or updating tests |
| 🏗️ | `build` | Build-system or dependency changes |
| 👷 | `ci` | Automated check or release workflow changes |
| 🔧 | `chore` | Maintenance and tooling changes |
| ⏪️ | `revert` | Reverting an earlier change |
| 🔒️ | `security` | Security fixes |
| 🚀 | `deploy` | Deployment-related changes |

The scope is the branch scope. For a recorded change, it is the change's scope from [Branches and merge requests](#branches-and-merge-requests); when that scope differs from the change ID, keep the change ID in a `Change:` trailer. Outside a recorded change, follow the branch order: the ticket, then `<ticket-key>-0`, then `<repository-key>-0`. Never use the module name, such as `lookout`, as the scope. If none exists, leave the scope out: `<emoji> <type>: <subject>`.

```text
✨ feat(NLK-0009): add the lookout log command
🐛 fix(D6Y-0): report a missing Charts
```

Keep each commit focused. Keep the header at 72 characters or fewer, including the emoji and scope, and body lines at 72 characters or fewer. Use a command in the subject, such as `add` or `fix`, and do not end it with a period. Explain why in the body when the subject does not make it clear. A commit made without delegation needs no `Task:` trailer; a delegated commit for a Logbook task ends with one `Task: <task-id>` trailer per task it touches.

These rules cover commits in this repository. The Lookout makes no commits in the repositories it checks ([rule I](./CONSTITUTION.md#i-the-lookout-checks-repositories-and-writes-nothing-to-them)). A version bump is its own commit, `🔧 chore(<scope>): bump version to <x.y.z>`, as [Versions](#versions) sets out.

## Readiness checks

The checks, the statuses, and how repositories are read are in [docs/readiness.md](./docs/readiness.md). The readiness code in `src/readiness/` came from the Bridge. Since Bridge 3.0.0 removed `bridge readiness` ([Bridge ADR 0035](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/adr/0035-agent-readiness-moves-to-the-lookout.md)), the Lookout alone maintains it.

The Lookout writes nothing to the repositories it checks ([rule I](./CONSTITUTION.md#i-the-lookout-checks-repositories-and-writes-nothing-to-them)), and it reaches Charts only through the `charts` command ([rule II](./CONSTITUTION.md#ii-the-lookout-needs-charts-and-reaches-other-modules-only-through-their-commands)). Tests use a fake Charts checkout through `NAUTILUS_CHARTS` and fake Git runners, so they need neither network access nor a real catalog.

## Skills

Skills follow the [shared skill layout](./docs/conventions.md#skill-layout), which also holds the command that copies the engineering skills from the Bridge. The Lookout has not adopted `newspaper-code-structure` yet, so it copies the engineering skills without it.

`grill-me` and `grill-with-docs` are shortcuts for the owner: `grill-me` calls `grilling`, and `grill-with-docs` calls `grilling` with `domain-modeling`. Agents cannot invoke them.

## Documentation

Each fact has one home. Other documents link to the home instead of copying it. Rules live in [CONSTITUTION.md](./CONSTITUTION.md), and the reasons for decisions in the [ADRs](./docs/adr/).

| Document | Purpose and audience | Home of |
| --- | --- | --- |
| [README.md](./README.md) | Getting started with the Lookout, for a new user | What the Lookout does, its setup, and how to run its commands |
| [docs/conventions.md](./docs/conventions.md) | Shared conventions that every Nautilus module relies on, copied unchanged from the Bridge | The skill layout and the command-line contract |
| [docs/structure.md](./docs/structure.md) | The Lookout's design, for contributors | The layout, the commands with their options and output, the Lookout's own error codes, and the commands to run |
| [docs/readiness.md](./docs/readiness.md) | The readiness checks, for contributors | The checks, the statuses, and how repositories are read |
| [docs/adr/README.md](./docs/adr/README.md) | Architecture decisions, for contributors | When to write an ADR and the list of records |
| [docs/constitution-history.md](./docs/constitution-history.md) | The constitution's history, for contributors | Earlier Sync Impact Reports and whether their follow-ups are open or closed |
| [GLOSSARY.md](./GLOSSARY.md) | Terms, for everyone | Definitions |
| [CONSTITUTION.md](./CONSTITUTION.md) | Mandatory rules, for everyone | The Lookout's rules, its version, and the newest Sync Impact Report |
| [AGENTS.md](./AGENTS.md) | Entry point, for any agent working in this repository; `CLAUDE.md` links to it | The Nautilus command reference |
| CONTRIBUTING.md | Lookout-specific conventions, for contributors | Change discipline, tooling, repository files, versions, branches and merge requests, commit messages, readiness checks, skill notes, checks and testing, the merge request checklist, and this map |

## Validation

Install dependencies with `npm ci`. Every Nautilus module has a `typecheck` script (`tsc --noEmit`), a `test` script (`node --test "tests/**/*.test.ts"`), and a `check` script that runs, and stops at the first failure:

1. Any lint steps, such as ESLint or a link check.
2. The type check.
3. The tests, with the glob `tests/**/*.test.ts`.
4. The module's own command check, when it has one, such as `logbook check`.

No test asserts a fixed version of the module. Tests read the expected version from `package.json`, so a version bump needs no test change.

In the Lookout, `npm run check` runs the type check, the tests, and `lookout describe --json` as its own command check. Before review, run:

```bash
npm run check
git diff --check
```

For skill, template, or documentation changes, check links and examples and exercise the changed instructions when practical. Record the checks and results when requesting review. Explain any unrelated failures.

## Merge request checklist

Before requesting review, confirm that:

- [ ] The change is limited to the required files.
- [ ] Relevant instructions and documentation are up to date.
- [ ] Checks suited to the change have been run, or missing checks are explained.
- [ ] `npm run check` passes.
- [ ] No credentials, personal settings, or machine-specific paths are included.
- [ ] The merge request lists checks, results, and known limitations.
