import { join } from "node:path";
import type { Environment } from "./types.ts";

/** The Lookout's own state folder; it never reads or writes the Bridge's. */
export function stateDirectory(environment: Environment, homeDirectory: string): string {
  const base = environment.XDG_STATE_HOME?.trim() || join(homeDirectory, ".local", "state");
  return join(base, "nautilus-lookout");
}
