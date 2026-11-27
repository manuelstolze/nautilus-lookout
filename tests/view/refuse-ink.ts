// Loaded with --import: fails any import of Ink or React, so a test can show
// that a command runs without loading them.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "ink" || specifier === "react") throw new Error(`loaded ${specifier}`);
    return nextResolve(specifier, context);
  },
});
