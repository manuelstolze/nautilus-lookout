# Constitution history

This file holds the Sync Impact Reports of [CONSTITUTION.md](../CONSTITUTION.md), newest first. The constitution keeps only its newest report at its top. The `update-constitution` skill moves the previous report here when it adds a new one; the first version is recorded here from the start.

Each open follow-up ends with `(open)`, or with `(closed: <change or document>)` naming what closed it. A report with no follow-up has no marker. A later change that resolves an open follow-up marks it closed.

```text
1.0.0 (2026-11-28)
- Version: none → 1.0.0
- Changed rules: added rules I to IV for the new Lookout module (NLK-0001).
  I. The Lookout checks repositories and writes nothing to them.
  II. The Lookout needs Charts and reaches other modules only through their commands.
  III. The Lookout alone defines and writes its report.
  IV. The Lookout stays within its responsibilities.
- Affected guidance: README.md, CONTRIBUTING.md, GLOSSARY.md, docs/structure.md, and docs/adr/.
- Open follow-up: the Bridge's constitution (rule IV) and ADR 0019 still give agent
  readiness to the Bridge; the later Bridge change amends them. (open)
```
