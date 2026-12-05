---
status: accepted
---

# Lint with type-aware Oxlint

The type check catches type errors, but it does not catch a promise that is never awaited, a promise passed where a plain callback is expected, or a `switch` over a union that misses a case. In the Lookout each of these fails quietly: a check child or a log write that is never awaited can end after the command reports, and a missed case can show the wrong label in `lookout view`. These faults need a linter that reads the types.

The Lookout lints with Oxlint and its type-aware checker: `oxlint --type-aware .` with `oxlint-tsgolint`, configured in `.oxlintrc.json`. It runs first in `npm run check`, before the type check and the tests. `typescript/no-floating-promises`, `typescript/no-misused-promises`, and `typescript/switch-exhaustiveness-check` are errors; the test functions of `node:test`, such as `test` and `describe`, are known-safe calls for `no-floating-promises`, since the test runner awaits them. A `max-lines` warning at 500 lines marks a file in `src` or `scripts` that has grown too long to read in one sitting; the lint runs without `--deny-warnings`, so the warning never fails `npm run check`. Every Nautilus module uses the same configuration, so the same code gets the same findings in every module.

## Considered options

- **ESLint with typescript-eslint.** Rejected: it brings a large tree of development dependencies and a plugin configuration for the same type-aware rules, where Oxlint needs two packages and one file.
- **The type check alone, with stricter compiler options.** Rejected: no compiler option reports an un-awaited promise or a misused one.
- **Biome, or another linter for the Lookout alone.** Rejected: every Nautilus module lints with the same tool and settings, so a finding means the same in each module and one configuration serves them all.

## Consequences

- `oxlint` and `oxlint-tsgolint` are development dependencies, kept in `package-lock.json`.
- A new finding fails `npm run check`; fix it, or mark an intended un-awaited promise with `void`.
- A file over 500 lines in `src` or `scripts` shows a warning, a hint to split it, and the check still passes.
