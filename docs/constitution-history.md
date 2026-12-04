# Constitution history

This file holds the earlier Sync Impact Reports of [CONSTITUTION.md](../CONSTITUTION.md), newest first. The constitution keeps only its newest report. The `update-constitution` skill moves the previous report here when it adds a new one.

Each open follow-up ends with `(open)`, or with `(closed: <change or document>)` naming what closed it. A report with no follow-up has no marker. A later change that resolves an open follow-up marks it closed.

```text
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

1.1.1 (2026-12-03)
- Version: 1.1.0 → 1.1.1
- Changed rules (NLK-0006, approved by the change owner on 2026-12-02):
  II. cites Bridge ADR 0002 as a link; the rule's meaning is unchanged.
  Governance. names the module owner, instead of the repository owner, as the approver of rule changes; the same person approves.
- Affected guidance: `GLOSSARY.md`.
- Open follow-up: none.

1.1.0 (2026-12-02)
- Version: 1.0.0 → 1.1.0
- Changed rules (NLK-0005, approved by the change owner on 2026-11-27):
  II. adds that the Lookout works without the Bridge and then hides the fix key.
  IV. adds that, on the change owner's key press in `lookout view`, the Lookout may ask the Bridge to open a specify session.
- Affected guidance: `GLOSSARY.md`, `README.md`, and `docs/structure.md`.
- Open follow-up: none.

1.0.0 (2026-11-28)
- Version: none → 1.0.0
- Changed rules: added rules I to IV for the new Lookout module (NLK-0001).
  I. The Lookout checks repositories and writes nothing to them.
  II. The Lookout needs Charts and reaches other modules only through their commands.
  III. The Lookout alone defines and writes its report.
  IV. The Lookout stays within its responsibilities.
- Affected guidance: README.md, CONTRIBUTING.md, GLOSSARY.md, docs/structure.md, and docs/adr/.
- Open follow-up: the Bridge's constitution (rule IV) and ADR 0019 still give agent
  readiness to the Bridge; the later Bridge change amends them. (closed: NBR-0103)
```
