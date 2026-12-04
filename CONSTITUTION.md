<!--
Sync Impact Report

1.3.0 (2026-12-04)
- Version: 1.2.0 → 1.3.0
- Changed rules (NLK-0011, approved by the change owner on 2026-12-04):
  VI. added. The Lookout's documentation never mentions another Nautilus
  module's documentation and restates what it needs (ADR 0007).
  V. drops that a change to docs/conventions.md starts with the Bridge
  and is copied as it is; the Lookout owns its copy, and a change may
  start in any module and follows in every other module (ADR 0007).
  II. cites the Lookout's ADR 0001 and ADR 0008 instead of another
  module's ADRs; the rule's meaning is unchanged.
  IV. says "The Bridge starts changes." instead of naming where changes
  start; the rule's meaning is unchanged.
- Affected guidance: docs/constitution-history.md, docs/adr/,
  docs/conventions.md, CONTRIBUTING.md, GLOSSARY.md, README.md,
  docs/structure.md, docs/readiness.md, and package.json.
- Open follow-up: none.
-->

# nautilus-lookout Constitution

Version 1.3.0

These are the mandatory rules for the Lookout. They bind every change to this repository and every agent that works in it. Other guidance in this repository links to these rules instead of repeating them. Other conventions, such as branch names, commit messages, and checks, are in [CONTRIBUTING.md](CONTRIBUTING.md). The shared skill layout and command-line contract are in the shared conventions that [rule V](#v-every-change-follows-the-shared-conventions) binds every change to.

## Rules

### I. The Lookout checks repositories and writes nothing to them

The Lookout checks the agent readiness of the repositories that Charts lists. It never writes to a checked repository or to its local checkout. It does not fetch into a checkout or check out a branch there. It reads a repository with a remote through a temporary shallow clone, which it removes after the read, and a repository without one through the default-branch ref of its local checkout ([ADR 0002](docs/adr/0002-read-repositories-through-temporary-shallow-clones.md)).

### II. The Lookout needs Charts and reaches other modules only through their commands

The Lookout is a workflow module: it needs Charts, and it cannot check anything without it ([ADR 0001](docs/adr/0001-agent-readiness-is-its-own-workflow-module.md), [ADR 0008](docs/adr/0008-the-lookout-reaches-other-modules-only-through-their-commands.md)). It reaches Charts, and any other module, only through that module's command, with text in and out and `--json`. It reads no other module's files. It checks a module's version before it relies on it. The Lookout works without the Bridge: when `bridge` is missing or its version is unsupported, `lookout view` hides the fix key ([ADR 0008](docs/adr/0008-the-lookout-reaches-other-modules-only-through-their-commands.md)).

### III. The Lookout alone defines and writes its report

The readiness report belongs to the Lookout. Only the Lookout defines its form and writes it, as `readiness.json` in its own state folder, `nautilus-lookout/`. It neither reads nor writes another module's state folder. Other modules, and tools such as the herdr-app-config mods, read the report only through `lookout show --json`, never through the file.

### IV. The Lookout stays within its responsibilities

The Lookout is responsible for:

- Checking the agent readiness of repositories in Charts.
- Saving the latest readiness report and printing it.

The Lookout is not responsible for:

- Fixing repositories. Fixes go through the Bridge.
- Storing catalog data. The list of systems and repositories belongs in `nautilus-charts`.
- Starting changes. The Bridge starts changes.

On the change owner's key press in `lookout view`, it may ask the Bridge to open a specify session (`bridge specify <repo> --readiness`); the Bridge and the change owner create and approve the change.

Work that belongs to another module goes to that module.

### V. Every change follows the shared conventions

Every change to this repository follows the [shared Nautilus conventions](docs/conventions.md): the skill layout and the command-line contract. The Lookout owns its copy of `docs/conventions.md`. A change that departs from the conventions changes that document first; such a change may start in any module, and the same change follows in every other module's copy, in that module's own change ([ADR 0007](docs/adr/0007-module-documentation-is-self-contained.md)). The conventions' content stays in that document; this rule holds only the obligation.

### VI. The Lookout's documentation is self-contained

The Lookout's documentation never mentions another Nautilus module's documentation: no link to it, no file path into another module, source and state paths included, no plain-text citation of another module's ADR by its number, and no pointer to another module's README, glossary, skills, or other documents. The Lookout restates in its own words what it needs. It may name another module, its commands, and its skills, and it may link to a repository's root. Existing ADRs and constitution history entries stay as written, and Logbook change documents are not covered ([ADR 0007](docs/adr/0007-module-documentation-is-self-contained.md)).

## Governance

- This file is the only source of the Lookout's mandatory rules. Other documents and skills link to a rule instead of copying it.
- A rule that comes from an architecture decision names its ADR. The ADR keeps the reasons and the rejected options.
- Change these rules only through the `update-constitution` skill and with the module owner's explicit approval. That skill sets the version and adds a Sync Impact Report at the top of this file.
