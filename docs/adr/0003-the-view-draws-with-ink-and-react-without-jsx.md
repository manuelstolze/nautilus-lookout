---
status: accepted
---

# The view draws with Ink and React, without JSX

`lookout view` draws its screen with Ink, a terminal UI framework for Node with flexbox layout, and React, which Ink builds on. Both are runtime dependencies at exact versions, `ink` 8.0.0 and `react` 19.3.1, so an update is a deliberate change; `@types/react` is a dev dependency. They are the Lookout's first runtime dependencies. The view shows the same overview, list, and detail as the Bridge viewer's readiness screen, which already draws with Ink. Copying its parts onto the same framework keeps the look the same and lets its render tests carry over nearly unchanged. Ink gives the layout, and the Lookout keeps only its own parts: a surface, a strip, a pill, a selected row, a stacked bar, and the title and status lines.

The Bridge made this decision first for its viewer. The Lookout carries it over for its own view, because the Bridge removes its readiness screen in a later change.

The Lookout stays plain TypeScript that Node runs directly. Ink components are written with `React.createElement`, without JSX and without a build step, because Node's type stripping rejects JSX.

## Considered options

- **A hand-written screen without dependencies.** Rejected: the Lookout would measure, clip, and place every area itself, and the look would drift from the Bridge's screen it replaces.
- **Copy the Bridge's whole viewer and hide its tabs.** Rejected: it carries the changes, log, and Markdown code and their dependencies, which the view never uses.
- **JSX with a build step.** Rejected: the Lookout runs its TypeScript without a build, and one screen does not justify adding one.

## Consequences

- The Lookout has two direct runtime dependencies. Ink and React bring about 40 packages with them, among them the Yoga layout engine as WebAssembly.
- Only `lookout view` loads Ink, after its terminal check passes. `check`, `show`, `describe`, and `--version` never load it, and a view without a terminal reports it without loading the layout engine.
- Ink writes its own escape sequences: it splits combined style codes and redraws only the lines that change. Tests read styles per character instead of comparing escape sequences.
