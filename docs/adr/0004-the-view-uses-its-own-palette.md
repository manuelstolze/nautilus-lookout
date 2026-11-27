---
status: accepted
---

# The view uses its own palette

`lookout view` draws with one fixed palette based on gruvbox dark, defined in `src/view/ui/palette.ts`, and separates its areas with background fills instead of box borders: filled strips for the title row and the status bar, surface shades for the overview, the list, and the detail, pills for statuses, and a filled selected row. The palette is the Lookout's own copy of the Bridge viewer's palette, with the same colours, so the view looks like the Bridge's readiness screen it replaces. The 16 ANSI colours alone could not draw surfaces: on a gruvbox dark terminal, ANSI black is the background, so every surface shade collapses into it.

The Bridge made this decision first for its viewer. The Lookout keeps its own copy instead of reading the Bridge's, because it reaches other modules only through their commands ([constitution rule II](../../CONSTITUTION.md#ii-the-lookout-needs-charts-and-reaches-other-modules-only-through-their-commands)), and the Bridge removes its readiness screen in a later change.

The view picks its colour depth from the environment once at start: 24-bit when `COLORTERM` is `truecolor` or `24bit`, the 256 colours when `TERM` contains `256color`, and the 16 ANSI colours otherwise. Each palette colour maps to the nearest colour of that depth: the exact value, the nearest of the 6×6×6 cube and the grey ramp, or a fixed table of the 16 colours. `NO_COLOR`, even when empty, turns all colours and text styles off; pills become words in brackets and fills become spaces.

## Considered options

- **The 16 ANSI colours and the terminal's theme.** Rejected: surfaces cannot be drawn on a theme whose black is its background, and the view would not look like the screen it replaces.
- **A light and a dark palette with detection.** Rejected for now: detecting the terminal background is unreliable across terminals and multiplexers.
- **A palette shared with the Bridge.** Rejected: the Lookout would read another module's code, and the copies would have to change together.

## Consequences

- The view does not follow the terminal's theme. A light terminal shows the dark palette.
- In terminals with only 16 colours, surface shades may collapse into the same colour. Pills, the selected row, and the accent still read.
- Every surface and strip pads to its full width, so no terminal background shows between fills.
- Until the Bridge removes its readiness screen, the two palettes can drift; a change to one is not copied to the other.
