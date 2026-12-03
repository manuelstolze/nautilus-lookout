---
status: accepted
---

# Checks read the repository tree through one view

`lookout check`, `check <id>`, and `suggest` read every repository through the same `RepoView`, whether it comes from a temporary clone or a local default-branch ref ([ADR 0002](0002-read-repositories-through-temporary-shallow-clones.md)). The view lists the whole tree of the default branch with each path's Git file mode and reads single files on demand. It resolves a symbolic link inside the tree, in a path's folders too, and a link that leaves the repository or loops counts as missing.

Before, `check` read a fixed list of root files and `docs/adr/`, and only `suggest` saw the whole tree. The sharper checks of NLK-0007 need arbitrary paths: files that `AGENTS.md` imports, nested `AGENTS.md` files, agent skills, and the targets of relative links. The `guidance` check and the startup guidance count also need to tell a `CLAUDE.md` that is a symbolic link to `AGENTS.md` apart from a copy, which the file text alone cannot show.

One view keeps `check` and `suggest` in step: both run the same checks over the same reads. The view still writes nothing to the repository ([constitution rule I](../../CONSTITUTION.md#i-the-lookout-checks-repositories-and-writes-nothing-to-them)), and in a blob-less clone it fetches only the files it reads.

## Considered options

- **Widening the fixed root-file list.** Rejected: a fixed list cannot follow imports, nested files, or link targets.
- **Reading a link's text and guessing whether it is a link.** Rejected: a one-line `CLAUDE.md` that says `AGENTS.md` would pass as a link.
- **A second read path for `check` only.** Rejected: `check` and `suggest` would drift apart.

## Consequences

- Each repository read lists its whole tree, up to 100,000 paths, and reads more small files than before; each file is read once per repository.
- In a blob-less clone, the Lookout first fetches the blobs the checks read, the root guidance and manifests, nested `AGENTS.md` files, skill files, and symbolic links, in one request into the temporary clone. One lazy fetch per blob made a full check about twice as slow as before. A failed prefetch changes nothing, because Git still fetches each blob on demand.
- A file over 1 MiB still reads as missing; the startup guidance count takes its size instead.
- Symbolic links that point to folders, such as `.claude/skills/<name>`, resolve to the files below them.
