# Contributing to nautilus-lookout

nautilus-lookout checks the agent readiness of the repositories in Charts. Read [the README](./README.md), [the constitution](./CONSTITUTION.md), and [the structure](./docs/structure.md) before contributing. The constitution's rules are mandatory; this guide holds the conventions.

## Scope and change discipline

- Keep changes small, focused, and easy to review.
- Read the relevant instructions, skills, templates, and documents before changing them.
- Update documentation when a change affects how the module is used.
- Check changes with commands or examples suited to the files changed.
- Do not commit credentials, secrets, personal settings, or machine-specific paths.

## Branches and merge requests

Use a branch for changes that will be shared for review. Use this branch format:

```text
<type>/<optional-issue-number>-<short-description>
```

Use a lowercase, hyphen-separated description. Omit the issue number when there is no issue.

Examples:

```text
feat/add-security-check
fix/9-clone-timeout
docs/explain-not-checked
```

When using a shared remote, open a merge request (a GitHub pull request) before merging. Keep it focused and explain why the change is needed. List the checks you ran and any known limitations.

## Commit messages

Use an emoji-prefixed conventional commit header:

```text
<emoji> <type>(<scope>): <imperative subject>
```

Examples:

```text
✨ feat(lookout): add a check for SECURITY.md
✏️ fix(docs): typo in readiness
📝 docs(adr): record the check configuration
```

Use this type and emoji mapping:

| Emoji | Type | Use for |
| --- | --- | --- |
| ✨ | `feat` | A new feature |
| 🐛 | `fix` | A bug fix |
| 📝 | `docs` | Documentation-only changes |
| ✏️ | `fix` | A typo or wording fix in content, used instead of 🐛 |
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

Include exactly one matching emoji and type. Use `lookout` as the scope, or a narrower one such as `readiness` or `docs`; a change from the Logbook uses its change ID, such as `NLK-0001`. Keep each commit focused. Keep the header at 72 characters or fewer, including the emoji and scope. Keep body lines at 72 characters or fewer. Use a command in the subject, such as `add` or `fix`, and do not end it with a period. Explain why the change is needed in the body when the subject does not make it clear. A commit for a Logbook task ends with one `Task: <task-id>` trailer per task it touches.

## Readiness checks

The checks, the statuses, and how repositories are read are in [docs/readiness.md](./docs/readiness.md). The readiness code in `src/readiness/` came from the Bridge. Since Bridge 3.0.0 removed `bridge readiness` ([Bridge ADR 0035](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/adr/0035-agent-readiness-moves-to-the-lookout.md)), the Lookout alone maintains it.

The Lookout writes nothing to the repositories it checks ([rule I](./CONSTITUTION.md#i-the-lookout-checks-repositories-and-writes-nothing-to-them)), and it reaches Charts only through the `charts` command ([rule II](./CONSTITUTION.md#ii-the-lookout-needs-charts-and-reaches-other-modules-only-through-their-commands)). Tests use a fake Charts checkout through `NAUTILUS_CHARTS` and fake Git runners, so they need neither network access nor a real catalog.

## Skills

Skills live in `.agents/skills/`. Claude Code uses the tracked relative links in
`.claude/skills/`. To add a link for a new skill, run this from the repository root:

```bash
ln -s ../../.agents/skills/<path> .claude/skills/<name>
```

On Windows, enable symlinks before cloning. Turn on Developer Mode and run
`git config --global core.symlinks true`. Otherwise, Git checks each link out as a
text file.

The engineering skills in `.agents/skills/engineering/` are copies from nautilus-bridge. Change them in the Bridge first, then copy the folder unchanged from the Lookout root:

```bash
rsync -a --delete --exclude newspaper-code-structure "$NAUTILUS_HOME/nautilus-bridge/.agents/skills/engineering/" .agents/skills/engineering/
```

The command leaves out `newspaper-code-structure`, because the Lookout has not adopted it yet; each module adopts it in its own change.

`grill-me` and `grill-with-docs` are shortcuts for the owner: `grill-me` calls `grilling`, and `grill-with-docs` calls `grilling` with `domain-modeling`. Agents cannot invoke them.

## Tooling

The tooling is written in TypeScript. It needs Node 26 or later, which runs the TypeScript files directly by stripping their types. Use only syntax that Node can strip: `tsconfig.json` sets `erasableSyntaxOnly`, so the type check rejects, for example, enums and parameter properties. The Node, TypeScript, and `@types/node` versions follow the [shared Nautilus toolchain](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/overview.md#toolchain). Install dependencies once with:

```bash
npm ci
```

`bin/lookout.js` is the `lookout` command. It is plain JavaScript, so it can check the Node version before it loads the TypeScript files; the [README](./README.md#setup) shows how to link it into `~/.local/bin`.

Keep production code under `src/`, the entry point in `scripts/`, and tests under `tests/`. Use `node:test` for tests. The Lookout's only runtime dependencies are Ink and React at exact versions, for `lookout view` ([ADR 0003](./docs/adr/0003-the-view-draws-with-ink-and-react-without-jsx.md)); add another only when the standard library is not enough, and commit `package-lock.json` with it.

## Versions

The Lookout has a semantic version in `package.json`, which `lookout --version` and `lookout describe --json` report. The version is the version of the Lookout's contract: its commands, options, `--json` fields, the report's form, and error codes ([docs/structure.md](./docs/structure.md#commands)).

- **Major:** a command, option, `--json` field, or error code is removed or changes its meaning.
- **Minor:** a command, option, `--json` field, or error code is added.
- **Patch:** a change that callers cannot see, such as a fix or a documentation change.

A change that changes the contract sets the new version in `package.json` in its merge request. After the merge, the [`tag-version` workflow](./.github/workflows/tag-version.yml) tags `main` with `v<version>`; do not tag by hand.

## Validation

Run checks that match the files you changed. From the repository root, check for whitespace errors with:

```bash
git diff --check
```

Run the type check, the tests, and `lookout describe --json` with:

```bash
npm run check
```

For documentation changes, check links and examples. Record the checks and results when requesting review. Explain any unrelated failures.

## Merge request checklist

Before requesting review, confirm that:

- [ ] The change is limited to the required files.
- [ ] Relevant instructions and documentation are up to date.
- [ ] Checks suited to the change have been run, or missing checks are explained.
- [ ] `npm run check` passes.
- [ ] No credentials, personal settings, or machine-specific paths are included.
- [ ] The merge request lists checks, results, and known limitations.
