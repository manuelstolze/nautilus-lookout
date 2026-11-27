#!/usr/bin/env node
// Tags `HEAD` with `v<version>` from package.json and pushes the tag to
// `origin`, unless the remote already has that tag on any commit. The
// `tag-version` workflow runs it on every push to `main`. It is plain
// JavaScript with only `node:` modules, so it runs and is tested without
// GitHub. It fails only when a Git command fails.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/**
 * Runs Git in the current directory and returns its standard output.
 * @param {string[]} args
 * @returns {string}
 */
function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tag = `v${version}`;

if (typeof version !== "string" || version === "") {
  console.error("package.json has no version to tag.");
  process.exitCode = 1;
} else {
  try {
    if (git(["ls-remote", "--tags", "origin", `refs/tags/${tag}`]).trim() !== "") {
      console.log(`${tag} already exists on origin; nothing to do.`);
    } else {
      // Push HEAD straight to the tag ref: no local tag is left behind, and
      // tag settings such as tag.gpgSign cannot change or stop it.
      git(["push", "origin", `HEAD:refs/tags/${tag}`]);
      console.log(`Tagged HEAD with ${tag} and pushed it to origin.`);
    }
  } catch {
    console.error(`Tagging ${tag} failed: a Git command failed.`);
    process.exitCode = 1;
  }
}
