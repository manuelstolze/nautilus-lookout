# AGENTS.md

This repository is the Lookout, the Nautilus module that checks the agent readiness of the repositories in Charts. Rules are in [CONSTITUTION.md](CONSTITUTION.md); conventions are in [CONTRIBUTING.md](CONTRIBUTING.md); terms are in [GLOSSARY.md](GLOSSARY.md); the layout and commands are in [docs/structure.md](docs/structure.md).

## Tools

The Nautilus modules are commands on `PATH`. Run `<tool> describe --json` for every command, option, output field, and error code, and pass `--json` when a command supports it.

| Tool | Holds | Scopes |
| --- | --- | --- |
| `lookout` | This repository's CLI: `check`, `suggest`, `show`, `view`, `describe`, `--version` | – |
| `charts` | Systems, repositories, externals, their dependencies, and local paths | Catalogs: `charts catalog list`. Pass `--catalog <name>` to every read except an exact-ID `show` or `find` |
| `gh`, `glab` | Merge requests on GitHub and GitLab | – |

Lookout code reaches Charts only through its command, and writes nothing to the repositories it checks ([rules I and II](CONSTITUTION.md#rules)).
