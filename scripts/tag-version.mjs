#!/usr/bin/env node
// Tags `HEAD` with `v<version>` from package.json and pushes the tag to
// `origin`, unless the remote already has that tag on any commit. The
// `tag-version` workflow runs it on every push to `main`. It is plain
// JavaScript with only `node:` modules, so it runs and is tested without
// GitHub. It fails only when a Git command fails.

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

// Allow normal remote Git delays while bounding a stalled release job.
const GIT_TIMEOUT_MS = 120_000;

/**
 * Runs Git in the current directory and returns its standard output.
 * @param {string[]} args
 * @returns {string}
 */
function git(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: GIT_TIMEOUT_MS,
  });
}

/**
 * Appends the tag result for the GitHub Actions workflow when requested.
 * @param {boolean} created
 */
function writeOutput(created) {
  const outputFile = process.env.GITHUB_OUTPUT;
  if (outputFile !== undefined) {
    appendFileSync(outputFile, `created=${created}\ntag=${tag}\n`);
  }
}

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const tag = `v${version}`;

if (typeof version !== "string" || version === "") {
  console.error("package.json has no version to tag.");
  process.exitCode = 1;
} else {
  const outputEnabled = process.env.GITHUB_OUTPUT !== undefined;
  let created;
  const remoteHasTag = () => git(["ls-remote", "--tags", "origin", `refs/tags/${tag}`]).trim() !== "";

  try {
    if (remoteHasTag()) {
      console.log(`${tag} already exists on origin; nothing to do.`);
      created = false;
    } else {
      // Push HEAD straight to the tag ref: no local tag is left behind, and
      // tag settings such as tag.gpgSign cannot change or stop it.
      try {
        const result = outputEnabled
          ? git(["push", "--porcelain", "origin", `HEAD:refs/tags/${tag}`])
          : (git(["push", "origin", `HEAD:refs/tags/${tag}`]), "");
        if (outputEnabled) {
          const status = result.split("\n").find((line) => {
            const [destination] = line.split("\t")[1]?.split(" ") ?? [];
            return destination?.split(":").at(-1) === `refs/tags/${tag}`;
          });
          created = status?.startsWith("*\t") ?? false;
        } else {
          created = true;
        }
        if (created) {
          console.log(`Tagged HEAD with ${tag} and pushed it to origin.`);
        } else {
          console.log(`${tag} already exists on origin; nothing to do.`);
        }
      } catch {
        if (outputEnabled && remoteHasTag()) {
          console.log(`${tag} already exists on origin; nothing to do.`);
          created = false;
        } else {
          throw new Error("Tagging command failed.");
        }
      }
    }
  } catch {
    console.error(`Tagging ${tag} failed: a Git command failed.`);
    process.exitCode = 1;
  }

  if (created !== undefined) {
    writeOutput(created);
  }
}
