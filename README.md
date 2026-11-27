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

The Lookout checks whether the repositories in Charts are ready for agents to work in. For each repository, it looks for the agreed files and guidance, such as a README, contribution guide, and agent instructions, and gives it a status: `ready`, `partly ready`, `not ready`, `check failed`, or `not checked`. It saves the latest report, which other modules read with `lookout show --json`.

## Service map

```mermaid
flowchart LR
    Lookout[nautilus-lookout]
    Charts[(nautilus-charts)]
    Repositories[(repositories)]
    Readers[other modules and mods]

    Lookout -->|lists repositories| Charts
    Lookout -.->|reads, never writes| Repositories
    Readers -.->|lookout show --json| Lookout
```

The Lookout needs Charts for the list of repositories and reaches it only through the `charts` command. It reads each repository through a temporary shallow clone, or through the default-branch ref of a local checkout, and changes nothing there. Until a later Bridge change removes it, `bridge readiness` in the Bridge gives the same results.

`lookout view` is the Lookout's own terminal view of the saved report, with the look of the Bridge viewer's readiness screen. It shows the totals, a list of repositories with their marks, and the selected repository's checks with fix hints. Press `1` to `5` to show only some statuses, `/` to filter by ID, `s` to check every repository, and `c` to re-check the selected one. [docs/structure.md](docs/structure.md#lookout-view---json) describes the screen and its keys.

`lookout suggest <id>` helps fix one repository. It reads the repository's default branch fresh, replaces its row in the saved report, and prints every failed check, required ones first, with the missing path and its fix hint. Beside them, it prints facts that help draft the fix: the guidance files the repository already has, its script, Makefile target, and justfile recipe names, its top five languages, and its description, system, tags, and dependencies from Charts. It writes nothing to the repository and runs none of its files; with `--json`, the Bridge can use the result to draft a change. Without a saved report, it still prints the suggestions and notes that no report was updated.

## Commands

| Command | Does |
| --- | --- |
| `lookout check [--json]` | Checks every repository in Charts, prints the report, and saves it |
| `lookout check <id> [--json]` | Re-checks one repository and replaces only its row in the saved report |
| `lookout suggest <id> [--json]` | Re-checks one repository, updates its row, and prints each failed check with its fix hint and the repository's facts |
| `lookout show [--json]` | Prints the saved report without checking |
| `lookout view` | Shows the saved report in the terminal, with filters, a full check on `s`, and a re-check on `c` |
| `lookout describe --json` | Lists every command, option, output field, and error code |
| `lookout --version [--json]` | Prints the module name and version |

[docs/readiness.md](docs/readiness.md) describes the checks, how repositories are read, and the report. [docs/structure.md](docs/structure.md) describes the layout and every command's output.

## Setup

The Lookout needs Node 26 or later, Git, and `charts` 3.x on `PATH`; `lookout view` needs an interactive terminal. From the repository root:

```bash
npm ci
mkdir -p "$HOME/.local/bin"
ln -sfn "$PWD/bin/lookout.js" "$HOME/.local/bin/lookout"
lookout --version
```

Add `~/.local/bin` to `PATH` in your shell profile if it is not there yet. To use a Charts checkout instead of `charts` on `PATH`, set `NAUTILUS_CHARTS` to its path.

## Documents

- [CONSTITUTION.md](CONSTITUTION.md): the mandatory rules.
- [CONTRIBUTING.md](CONTRIBUTING.md): conventions, tooling, and checks.
- [GLOSSARY.md](GLOSSARY.md): the terms.
- [docs/structure.md](docs/structure.md): the layout and commands.
- [docs/readiness.md](docs/readiness.md): the checks and the report.
- [docs/adr/](docs/adr/README.md): the architecture decisions.
- [docs/constitution-history.md](docs/constitution-history.md): earlier versions of the constitution.
