<!--
Sync Impact Report

1.2.0 (2026-12-04)
- Version: 1.1.1 → 1.2.0
- Changed rules: V added. Every change follows docs/conventions.md, the
  shared skill layout and command-line contract, and a change that
  departs from it changes that document first, in the Bridge
  (nautilus-bridge ADR 0039). The preamble keeps CONTRIBUTING.md for the
  other conventions, such as branch names, commit messages, and checks,
  and points to rule V for the shared conventions. No other rule
  changes. Module-owner approval came through the change owner's
  approval of the NLK-0010 specification.
- Affected guidance: docs/constitution-history.md, docs/conventions.md,
  CONTRIBUTING.md, docs/structure.md, and package.json.
- Open follow-up: none.
-->

# nautilus-lookout Constitution

Version 1.2.0

These are the mandatory rules for the Lookout. They bind every change to this repository and every agent that works in it. Other guidance in this repository links to these rules instead of repeating them. Other conventions, such as branch names, commit messages, and checks, are in [CONTRIBUTING.md](CONTRIBUTING.md). The shared skill layout and command-line contract are in the shared conventions that [rule V](#v-every-change-follows-the-shared-conventions) binds every change to.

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

### V. Every change follows the shared conventions

Every change to this repository follows the [shared Nautilus conventions](docs/conventions.md): the skill layout and the command-line contract. A change that departs from them changes `docs/conventions.md` first, in the Bridge, and the other modules copy it unchanged in their own changes ([nautilus-bridge ADR 0039](https://github.com/manuelstolze/nautilus-bridge/blob/main/docs/adr/0039-shared-conventions-are-copied-from-the-bridge.md)). The conventions' content stays in that document; this rule holds only the obligation.

## Governance

- This file is the only source of the Lookout's mandatory rules. Other documents and skills link to a rule instead of copying it.
- A rule that comes from an architecture decision names its ADR. The ADR keeps the reasons and the rejected options.
- Change these rules only through the `update-constitution` skill and with the module owner's explicit approval. That skill sets the version and adds a Sync Impact Report at the top of this file.
