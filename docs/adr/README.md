# Architecture decision records

This folder holds the Lookout's architecture decision records (ADRs). An ADR records that a decision was made and why. [CONSTITUTION.md](../../CONSTITUTION.md) holds the mandatory rules; a rule that comes from an ADR names it.

## When to write one

Write an ADR only when a decision is hard to reverse, would surprise a reader without context, and was a real trade-off between alternatives. Skip it when any of the three is missing.

## Format and numbering

Follow [the ADR format](../../.agents/skills/engineering/domain-modeling/ADR-FORMAT.md). Name the file `NNNN-<slug>.md`, with the next free four-digit number.

## Changing a decision

Do not rewrite an accepted ADR. Record a changed decision in a new ADR that names the one it replaces. In the same change, set the old ADR's `status:` to `superseded by ADR NNNN`, or to `partly superseded by ADR NNNN` when the new ADR replaces only part of it, and update its status in [Records](#records). The status is metadata, so it may change in an accepted ADR. Fixing typos and broken links is allowed.

When a changed decision affects a constitution rule, change the rule through the `update-constitution` skill and update its ADR reference in the same change.

## Records

Each ADR with its status, as its frontmatter holds it:

- [ADR 0001: Agent readiness is its own workflow module](0001-agent-readiness-is-its-own-workflow-module.md) (accepted)
- [ADR 0002: The Lookout reads repositories through temporary shallow clones or the local default-branch ref](0002-read-repositories-through-temporary-shallow-clones.md) (accepted)
- [ADR 0003: The view draws with Ink and React, without JSX](0003-the-view-draws-with-ink-and-react-without-jsx.md) (accepted)
- [ADR 0004: The view uses its own palette](0004-the-view-uses-its-own-palette.md) (accepted)
- [ADR 0005: Checks read the repository tree through one view](0005-checks-read-the-repository-tree-through-one-view.md) (accepted)
- [ADR 0006: The Lookout log follows the OpenTelemetry logs data model](0006-the-lookout-log-follows-the-opentelemetry-logs-data-model.md) (accepted)
- [ADR 0007: Module documentation is self-contained](0007-module-documentation-is-self-contained.md) (accepted)
- [ADR 0008: The Lookout reaches other modules only through their commands](0008-the-lookout-reaches-other-modules-only-through-their-commands.md) (accepted)
- [ADR 0009: Lint with type-aware Oxlint](0009-lint-with-type-aware-oxlint.md) (accepted)
