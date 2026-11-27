---
status: accepted
---

# Agent readiness is its own workflow module

Agent readiness moves out of the Bridge into its own Nautilus module, the Lookout, with the command `lookout` and its own repository, `nautilus-lookout`. It moves now, ahead of the planned move of all modules into one repository. The Lookout is a workflow module: it needs Charts, which it calls for the list of repositories, and it never writes to the repositories it checks. Other modules and the herdr-app-config mods read its results only through `lookout … --json`. Fixes that a check suggests will go through the Bridge in later changes.

The reasons are that agent readiness does not fit the Bridge's job as the specification workflow; that it could not be installed or used without the whole Bridge; and that it is expected to grow, with configurable checks, fix suggestions, and fixes handed to the Bridge. A module of its own keeps that growth out of the Bridge, and its command gives other modules one stable way to read the results.

The first version is a pure move: `lookout check` checks the same repositories with the same six checks and gives the same results as `bridge readiness`. The Bridge keeps its copy until a later Bridge change removes it.

## Considered options

- **Keep agent readiness in the Bridge.** Rejected: it would keep growing a part that is not the specification workflow, and it could not be installed without the Bridge.
- **Move it into Charts.** Rejected: Charts must not read other modules' files, contact remotes, or take on this responsibility.
- **Wait for the move into one repository.** Rejected: the growth planned for agent readiness would land in the Bridge first and have to move later.
- **A library module with no dependencies.** Rejected: agent readiness cannot work without the list of repositories in Charts, so it is a workflow module.

## Consequences

- [Constitution rule II](../../CONSTITUTION.md#ii-the-lookout-needs-charts-and-reaches-other-modules-only-through-their-commands) and [rule IV](../../CONSTITUTION.md#iv-the-lookout-stays-within-its-responsibilities) state the boundary.
- Until the Bridge removes `bridge readiness`, a fix to the readiness checks must go to both modules.
- The Lookout keeps its own state folder, `nautilus-lookout/`, and does not migrate the Bridge's saved report.
