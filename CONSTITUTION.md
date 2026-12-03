<!--
Sync Impact Report

1.1.1 (2026-12-03)
- Version: 1.1.0 → 1.1.1
- Changed rules (NLK-0006, approved by the change owner on 2026-12-02):
  II. cites Bridge ADR 0002 as a link; the rule's meaning is unchanged.
  Governance. names the module owner, instead of the repository owner, as the approver of rule changes; the same person approves.
- Affected guidance: `GLOSSARY.md`.
- Open follow-up: none.
-->

# nautilus-lookout Constitution

Version 1.1.1

These are the mandatory rules for the Lookout. They bind every change to this repository and every agent that works in it. Other guidance in this repository links to these rules instead of repeating them. Conventions, such as branch names, commit messages, and checks, are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Rules

### I. The Lookout checks repositories and writes nothing to them

The Lookout checks the agent readiness of the repositories that Charts lists. It never writes to a checked repository or to its local checkout. It does not fetch into a checkout or check out a branch there. It reads a repository with a remote through a temporary shallow clone, which it removes after the read, and a repository without one through the default-branch ref of its local checkout ([ADR 0002](docs/adr/0002-read-repositories-through-temporary-shallow-clones.md)).

### II. The Lookout needs Charts and reaches other modules only through their commands

The Lookout is a workflow module: it needs Charts, and it cannot check anything without it ([ADR 0001](docs/adr/0001-agent-readiness-is-its-own-workflow-module.md), [Bridge ADR 0002](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/adr/0002-only-workflow-modules-call-other-modules.md)). It reaches Charts, and any other module, only through that module's command, with text in and out and `--json`. It reads no other module's files. It checks a module's version before it relies on it. The Lookout works without the Bridge: when `bridge` is missing or its version is unsupported, `lookout view` hides the fix key ([nautilus-bridge ADR 0036](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/adr/0036-the-bridge-and-the-lookout-call-each-other-through-their-commands.md)).

### III. The Lookout alone defines and writes its report

The readiness report belongs to the Lookout. Only the Lookout defines its form and writes it, as `readiness.json` in its own state folder, `nautilus-lookout/`. It neither reads nor writes another module's state folder. Other modules, and tools such as the herdr-app-config mods, read the report only through `lookout show --json`, never through the file.

### IV. The Lookout stays within its responsibilities

The Lookout is responsible for:

- Checking the agent readiness of repositories in Charts.
- Saving the latest readiness report and printing it.

The Lookout is not responsible for:

- Fixing repositories. Fixes go through the Bridge.
- Storing catalog data. The list of systems and repositories belongs in `nautilus-charts`.
- Starting changes. Changes start in the Bridge.

On the change owner's key press in `lookout view`, it may ask the Bridge to open a specify session (`bridge specify <repo> --readiness`); the Bridge and the change owner create and approve the change.

Work that belongs to another module goes to that module.

## Governance

- This file is the only source of the Lookout's mandatory rules. Other documents and skills link to a rule instead of copying it.
- A rule that comes from an architecture decision names its ADR. The ADR keeps the reasons and the rejected options.
- Change these rules only through the `update-constitution` skill and with the module owner's explicit approval. That skill sets the version and adds a Sync Impact Report at the top of this file.
