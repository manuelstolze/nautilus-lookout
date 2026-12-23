<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/nautilus/lockup-dark.svg">
    <img src="brand/nautilus/lockup.svg" alt="Nautilus" height="120">
  </picture>
</p>

<hr/>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/lockup-dark.svg">
    <img src="brand/lockup.svg" alt="Nautilus lookout" height="80">
  </picture>
</p>

The Lookout checks whether the repositories in Charts are ready for agents to work in. For each repository, it picks a profile from the repository's Charts tags, checks the agreed files and what the guidance contains, such as a README, contribution guide, agent instructions, a command to verify work, and agent skills, estimates how many tokens agents load at startup, and gives it a status: `fully ready`, `ready`, `not ready`, `check failed`, or `not checked`. A failed required check always makes a repository `not ready`. It saves the latest report, which other modules read with `lookout show --json`.

## Service map

```mermaid
flowchart LR
    Lookout[nautilus-lookout]
    Charts[(nautilus-charts)]
    Repositories[(repositories)]
    Readers[other modules and mods]
    Bridge[nautilus-bridge]

    Lookout -->|lists repositories| Charts
    Lookout -.->|fix key: bridge specify, optional| Bridge
    Lookout -.->|reads, never writes| Repositories
    Readers -.->|lookout show --json| Lookout
```

The Lookout needs Charts for the list of repositories and reaches it only through the `charts` command. It reads each repository through a temporary shallow clone, or through the default-branch ref of a local checkout, and changes nothing there. Bridge 3.0.0 removed its own copy of the check, `bridge readiness`, so the Lookout alone checks agent readiness ([ADR 0001](docs/adr/0001-agent-readiness-is-its-own-workflow-module.md)).

`lookout view` is the Lookout's own terminal view of the saved report. It shows the totals, a list of repositories with their marks, and the selected repository's checks with fix hints. Press `1` to `5` to show only some statuses, `/` to filter by ID, `s` to check every repository, and `c` to re-check the selected one. On a checked repository that fails a check, the fix key `f` runs `bridge specify <id> --readiness --json`, which opens an agent session that drafts a change to make the repository agent-ready, and the status bar names the space where it opened. The Lookout finds `bridge` on `PATH`, or through `NAUTILUS_BRIDGE`, and uses it only in the range `>=0.1.0 <1.0.0`; without it, the view hides the key, and when an installed `bridge` is not supported, the status bar says why ([ADR 0008](docs/adr/0008-the-lookout-reaches-other-modules-only-through-their-commands.md)). [docs/structure.md](docs/structure.md#lookout-view---json) describes the screen and its keys.

`lookout log` prints the Lookout's own log of its runs, kept 14 days in the state folder: how long each read took, the full reason of a `check failed` read, and the whole standard error of a failed child of the view. It is a diagnosis tool, not a history of reports ([ADR 0006](docs/adr/0006-the-lookout-log-follows-the-opentelemetry-logs-data-model.md)).

`lookout suggest <id>` helps fix one repository. It reads the repository's default branch fresh, replaces its row in the saved report, and prints every failed check, required ones first, with the path it looks at, its fix hint, and what it found, such as broken links or the commands the repository offers. Beside them, it prints facts that help draft the fix: the profile, the startup guidance tokens split into root, imports, nested, and skills, the guidance files the repository already has, its script, Makefile target, and justfile recipe names, its top five languages, and its description, system, tags, and dependencies from Charts. It writes nothing to the repository and runs none of its files; with `--json`, the Bridge can use the result to draft a change. Without a saved report, it still prints the suggestions and notes that no report was updated.

## Commands

| Command | Does |
| --- | --- |
| `lookout check [--json]` | Checks every repository in Charts, prints the report, and saves it |
| `lookout check <id> [--json]` | Re-checks one repository and replaces only its row in the saved report |
| `lookout suggest <id> [--json]` | Re-checks one repository, updates its row, and prints each failed check with its fix hint and the repository's facts |
| `lookout show [--json]` | Prints the saved report without checking |
| `lookout log [--date <YYYY-MM-DD>] [--json]` | Prints the Lookout log of today or of a kept earlier day: the runs, each repository's read with its timing, and the full reason of a failure |
| `lookout view` | Shows the saved report in the terminal, with filters, a full check on `s`, a re-check on `c`, and a specify session through the Bridge on `f` |
| `lookout describe --json` | Lists every command, option, output field, and error code |
| `lookout --version [--json]` | Prints the module name and version |

[docs/readiness.md](docs/readiness.md) describes the profiles, the checks, the statuses, the startup guidance count, how repositories are read, and the report. [docs/structure.md](docs/structure.md) describes the layout and every command's output.

## Install

The Lookout installs with Homebrew from the Nautilus tap. Add the tap and run `brew trust` as the [tap repository](https://github.com/manuelstolze/homebrew-nautilus) describes, then install:

```bash
brew install manuelstolze/nautilus/nautilus-lookout
lookout --version
```

Update with `brew upgrade nautilus-lookout`, and remove with `brew uninstall nautilus-lookout`.

If you linked a checkout as `~/.local/bin/lookout` earlier, remove that link before or after installing with Homebrew, so that it does not take the place of the installed command.

The Lookout needs Git and `charts` in the range `^0.1` on `PATH`; `lookout view` needs an interactive terminal. To use a Charts checkout instead of `charts` on `PATH`, set `NAUTILUS_CHARTS` to its path. The fix key of `lookout view` needs `bridge` in the range `>=0.1.0 <1.0.0`, on `PATH` or through `NAUTILUS_BRIDGE` set to a Bridge checkout; the Lookout works without it.

## Development setup

To work on the Lookout, you need Node 26 or later and Git:

```bash
git clone git@github.com:manuelstolze/nautilus-lookout.git
cd nautilus-lookout
npm ci
npm run check
node bin/lookout.js --version
```

Run the checkout with `node bin/lookout.js`, or, for a caller that supports the `NAUTILUS_LOOKOUT` override, set it to the checkout's path. Do not link it as a `lookout` command; the installed command comes from Homebrew.

## Documents

- [CONSTITUTION.md](CONSTITUTION.md): the mandatory rules.
- [CONTRIBUTING.md](CONTRIBUTING.md): conventions, tooling, and checks.
- [GLOSSARY.md](GLOSSARY.md): the terms.
- [docs/structure.md](docs/structure.md): the layout and commands.
- [docs/readiness.md](docs/readiness.md): the profiles, the checks, the statuses, the startup guidance count, and the report.
- [docs/adr/](docs/adr/README.md): the architecture decisions.
- [docs/constitution-history.md](docs/constitution-history.md): earlier versions of the constitution.
