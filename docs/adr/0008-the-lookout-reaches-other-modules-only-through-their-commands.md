---
status: accepted
---

# The Lookout reaches other modules only through their commands

The Lookout is a workflow module. The Nautilus modules split into record modules, which keep only their own data and know no other module, and workflow modules, which call other modules to do their work. Only workflow modules call other modules, so that a record module works alone, and a lookup that depends on another module lives in one place instead of being repeated. The Lookout needs the list of repositories in Charts, so it is a workflow module ([ADR 0001](0001-agent-readiness-is-its-own-workflow-module.md)).

The Lookout reaches Charts, and any other module, only through that module's command on `PATH`, with text in and out and `--json`. It reads no other module's files and imports no other module's code. Each module's command is versioned: a removed or changed command, option, `--json` field, or error code is a major change, and an addition is minor. So the Lookout checks a module's version before it relies on it, and it branches on a failure's error code, never on its message. The shared command-line contract is in [the shared conventions](../conventions.md#command-line-contract).

The Bridge and the Lookout call each other in both directions, each only through the other's command and each optionally: the fix key in `lookout view` runs `bridge specify <repo> --readiness`, and the Bridge's `bridge-specify` skill runs `lookout suggest <repo> --json` for readiness requests. Without `bridge`, or with an unsupported version, the Lookout loses only the fix key.

## Considered options

- **A shared library or package that the modules import.** Rejected: it would couple the modules' releases, and a module could not be installed or tested without the others.
- **Read another module's files directly.** Rejected: the Lookout would depend on that module's folder layout, which is not part of its contract and changes without a major version.
- **The Lookout only copies a prompt for the change owner to paste into an agent.** Rejected: the change owner would start an agent by hand and retype what the Lookout already knows.

## Consequences

- `lookout suggest` and the commands the Lookout calls are contracts between modules; a breaking change in either needs a major version and a change in the caller.
- If the Bridge removes `bridge specify`, the Lookout loses only the fix key, through its version check.
