---
status: accepted
---

# The Lookout reads repositories through temporary shallow clones or the local default-branch ref

The Lookout reads the default branch of each repository with a remote through a temporary shallow Git clone (`--depth 1`, `--filter=blob:none`, `--no-checkout`, `--single-branch`), with Git prompts turned off, and removes the clone after the read. When a repository in Charts has no remote, the Lookout reads the default-branch ref from its usable local checkout, without a fetch or a checkout, so the checkout stays unchanged. A repository with neither is not checked.

The Bridge made this decision first, in its ADR 0019, when agent readiness still lived there. The Lookout carries it over unchanged, so that `lookout check` gives the same results as `bridge readiness`.

The reasons are that a shallow clone reads what the remote's default branch holds now, through one Git code path for every host and without tokens; and that the local ref is the best source left when Charts knows no remote, as long as the Lookout never changes the checkout.

## Considered options

- **`gh` or `glab` APIs.** Rejected: they need separate code paths per host and their own tokens.
- **`git archive --remote`.** Rejected: GitHub does not support it.
- **Local checkouts for every repository.** Rejected: a checkout can be stale or have another branch checked out.
- **Fetching into the local checkout.** Rejected: it writes to the change owner's checkout, which [constitution rule I](../../CONSTITUTION.md#i-the-lookout-checks-repositories-and-writes-nothing-to-them) forbids.

## Consequences

- [Constitution rule I](../../CONSTITUTION.md#i-the-lookout-checks-repositories-and-writes-nothing-to-them) states the rule.
- A check of a repository with a remote needs network access and Git credentials that work without a prompt; otherwise that repository is `check failed`.
- At most four repositories are read at the same time, and each read stops after 60 seconds.
- `check` and `suggest` read the clone or the ref through one tree view ([ADR 0005](0005-checks-read-the-repository-tree-through-one-view.md)).
