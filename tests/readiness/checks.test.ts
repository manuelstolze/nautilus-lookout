import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { evaluate, statusOf, type Evaluation } from "../../src/readiness/checks.ts";
import type { CheckName, Profile } from "../../src/readiness/profiles.ts";
import { memoryRepoView } from "../../src/readiness/repo-view.ts";

const AGENTS = [
  "# Agent guidance",
  "",
  "- [CONTRIBUTING.md](CONTRIBUTING.md): read before you commit or open a merge request.",
  "- [GLOSSARY.md](GLOSSARY.md): read when a term is unclear.",
  "",
  "Run `npm test` before you finish.",
  "",
].join("\n");

/** A `code` repository that passes every check. */
const FULL: Record<string, string> = {
  "README.md": "Project README\nSee [the guide](CONTRIBUTING.md) and [site](https://example.test).\n",
  "CONTRIBUTING.md": "How to contribute\n",
  "AGENTS.md": AGENTS,
  "GLOSSARY.md": "Terms\n",
  "docs/adr/0001-choice.md": "Decision\n",
  "package.json": JSON.stringify({ scripts: { test: "node --test" } }),
  ".agents/skills/review/SKILL.md": "---\nname: review\ndescription: Review a diff.\n---\n",
};
const LINKS = { "CLAUDE.md": "AGENTS.md" };

function view(files: Record<string, string | undefined>, links: Record<string, string> = LINKS) {
  const present = Object.fromEntries(
    Object.entries(files).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  return memoryRepoView(present, links);
}

async function run(
  files: Record<string, string | undefined>,
  profile: Profile = "code",
  links: Record<string, string> = LINKS,
) {
  return evaluate(view(files, links), profile);
}

function result(evaluation: Evaluation, name: CheckName): boolean | undefined {
  return evaluation.checks.find((check) => check.name === name)?.passed;
}

function details(evaluation: Evaluation, name: CheckName): string[] {
  return evaluation.checks.find((check) => check.name === name)?.details ?? [];
}

/** AGENTS.md padded with plain text to `characters` characters. */
function agentsOf(characters: number): string {
  return AGENTS + "x".repeat(characters - AGENTS.length);
}

describe("readiness status", () => {
  test("a code repository is fully ready, ready without an ADR, and not ready without CONTRIBUTING.md at 10 of 11", async () => {
    const full = await run(FULL);
    assert.deepEqual(
      full.checks.filter((check) => !check.passed).map((check) => check.name),
      [],
    );
    assert.equal(full.status, "fully ready");
    assert.equal(full.total, 11);

    const noAdr = await run({ ...FULL, "docs/adr/0001-choice.md": undefined });
    assert.equal(result(noAdr, "adr"), false);
    assert.equal(noAdr.status, "ready");

    const noContributing = await run({ ...FULL, "CONTRIBUTING.md": "  \n" });
    assert.equal(result(noContributing, "contributing"), false);
    assert.equal(noContributing.passed, 10);
    assert.equal(noContributing.status, "not ready");
  });

  test("the status rule needs every required check for ready and every check for fully ready", () => {
    assert.equal(
      statusOf([
        { kind: "required", passed: true },
        { kind: "recommended", passed: true },
      ]),
      "fully ready",
    );
    assert.equal(
      statusOf([
        { kind: "required", passed: true },
        { kind: "recommended", passed: false },
      ]),
      "ready",
    );
    assert.equal(
      statusOf([
        { kind: "required", passed: false },
        { kind: "recommended", passed: true },
      ]),
      "not ready",
    );
  });

  test("a config repository counts 8 checks, and a missing CONTRIBUTING.md keeps it ready but not fully ready", async () => {
    const config = await run({ ...FULL, "package.json": undefined, "docs/adr/0001-choice.md": undefined }, "config");
    assert.equal(config.total, 8);
    for (const name of ["glossary", "verify-command", "adr"] as const) assert.equal(result(config, name), undefined);
    assert.equal(config.status, "fully ready", JSON.stringify(config.checks));

    const noContributing = await run({ ...FULL, "CONTRIBUTING.md": "" }, "config");
    assert.equal(result(noContributing, "contributing"), false);
    assert.equal(noContributing.status, "ready");
  });

  test("an infra repository without a glossary is ready", async () => {
    const infra = await run({ ...FULL, "GLOSSARY.md": undefined }, "infra");
    assert.equal(result(infra, "glossary"), false);
    assert.equal(infra.status, "ready");
  });

  test("no check is about CONSTITUTION.md", async () => {
    const evaluation = await run({ ...FULL, "CONSTITUTION.md": "Rules\n" });
    assert.doesNotMatch(JSON.stringify(evaluation), /CONSTITUTION/);
  });
});

describe("guidance", () => {
  test("passes with a CLAUDE.md symbolic link to AGENTS.md or a CLAUDE.md that imports it", async () => {
    assert.equal(result(await run(FULL), "guidance"), true);
    assert.equal(
      result(await run({ ...FULL, "CLAUDE.md": "Claude notes\n@AGENTS.md\n" }, "code", {}), "guidance"),
      true,
    );
  });

  test("fails with AGENTS.md alone, CLAUDE.md alone, a copied CLAUDE.md, or an empty AGENTS.md", async () => {
    const alone = await run(FULL, "code", {});
    assert.equal(result(alone, "guidance"), false);
    assert.match(details(alone, "guidance").join("\n"), /CLAUDE\.md is missing/);
    assert.equal(
      result(await run({ ...FULL, "AGENTS.md": undefined, "CLAUDE.md": AGENTS }, "code", {}), "guidance"),
      false,
    );
    const copy = await run({ ...FULL, "CLAUDE.md": AGENTS }, "code", {});
    assert.equal(result(copy, "guidance"), false);
    assert.match(details(copy, "guidance").join("\n"), /symbolic link .* @AGENTS\.md/);
    assert.equal(result(await run({ ...FULL, "AGENTS.md": "" }), "guidance"), false);
  });
});

describe("verify-command", () => {
  const withCommand = (command: string, files: Record<string, string | undefined> = {}) =>
    run({
      ...FULL,
      "AGENTS.md": `${AGENTS}\nAlso run \`${command}\`.\n`.replace("`npm test`", "`npm run missing`"),
      ...files,
    });

  test("passes for a package.json script and a present wrapper", async () => {
    assert.equal(result(await run(FULL), "verify-command"), true);
    assert.equal(result(await withCommand("./gradlew test", { gradlew: "#!/bin/sh\n" }), "verify-command"), true);
    assert.equal(result(await withCommand("make check", { Makefile: "check:\n\techo ok\n" }), "verify-command"), true);
    assert.equal(result(await withCommand("just lint", { justfile: "lint:\n  echo ok\n" }), "verify-command"), true);
    assert.equal(result(await withCommand("go test ./...", { "go.mod": "module x\n" }), "verify-command"), true);
    assert.equal(
      result(await withCommand("./scripts/check.sh", { "scripts/check.sh": "#!/bin/sh\n" }), "verify-command"),
      true,
    );
  });

  test("fails for a missing target or wrapper, and lists the commands it found", async () => {
    const make = await withCommand("make check", { Makefile: "build:\n\techo ok\n" });
    assert.equal(result(make, "verify-command"), false);
    assert.match(details(make, "verify-command").join("\n"), /found: npm run test, make build/);
    assert.equal(result(await withCommand("./gradlew test"), "verify-command"), false);
  });

  test("fails for a command only in a code fence of docs/structure.md", async () => {
    const evaluation = await run({
      ...FULL,
      "AGENTS.md": AGENTS.replace("Run `npm test` before you finish.", "Read docs/structure.md."),
      "docs/structure.md": "```sh\nnpm test\n```\n",
    });
    assert.equal(result(evaluation, "verify-command"), false);
  });
});

describe("links", () => {
  test("fails on a missing relative target and ignores schemes and anchors", async () => {
    const broken = await run({ ...FULL, "README.md": "See [missing](docs/missing.md).\n" });
    assert.equal(result(broken, "links"), false);
    assert.deepEqual(details(broken, "links"), ["README.md links docs/missing.md, which does not exist"]);
    const ignored = await run({
      ...FULL,
      "README.md":
        "[web](https://example.test) [mail](mailto:a@example.test) [top](#top) [adr](docs/adr/) [self](README.md#x)\n",
    });
    assert.equal(result(ignored, "links"), true);
  });
});

describe("skills", () => {
  test("passes with one skill that has name and description, and fails when the only skill lacks a description", async () => {
    assert.equal(result(await run(FULL), "skills"), true);
    const broken = await run({ ...FULL, ".agents/skills/review/SKILL.md": "---\nname: review\n---\n" });
    assert.equal(result(broken, "skills"), false);
  });
});

describe("guidance-index", () => {
  test("passes when AGENTS.md links CONTRIBUTING.md and GLOSSARY.md, each with a hint", async () => {
    assert.equal(result(await run(FULL), "guidance-index"), true);
  });

  test("fails when a link is missing or has no hint, and asks for no glossary in config", async () => {
    const noGlossary = await run({ ...FULL, "AGENTS.md": AGENTS.replace(/^- \[GLOSSARY.*$/m, "") });
    assert.equal(result(noGlossary, "guidance-index"), false);
    assert.match(details(noGlossary, "guidance-index").join("\n"), /GLOSSARY\.md/);
    const bare = await run({
      ...FULL,
      "AGENTS.md": AGENTS.replace(": read before you commit or open a merge request.", ""),
    });
    assert.equal(result(bare, "guidance-index"), false);
    const config = await run({ ...FULL, "AGENTS.md": AGENTS.replace(/^- \[GLOSSARY.*$/m, "") }, "config");
    assert.equal(result(config, "guidance-index"), true);
  });
});

describe("guidance budget and ceiling", () => {
  test("a code repository at about 3,500 tokens fails the budget, passes the ceiling, and stays ready", async () => {
    const evaluation = await run({ ...FULL, "AGENTS.md": agentsOf(14_000) });
    assert.ok(
      evaluation.guidance.total > 3_000 && evaluation.guidance.total < 3_510,
      String(evaluation.guidance.total),
    );
    assert.equal(result(evaluation, "guidance-budget"), false);
    assert.equal(result(evaluation, "guidance-ceiling"), true);
    assert.equal(evaluation.status, "ready");
  });

  test("a code repository at about 6,500 tokens is not ready", async () => {
    const evaluation = await run({ ...FULL, "AGENTS.md": agentsOf(26_000) });
    assert.equal(result(evaluation, "guidance-ceiling"), false);
    assert.equal(evaluation.status, "not ready");
  });

  test("a config repository at about 2,000 tokens fails the budget", async () => {
    const evaluation = await run({ ...FULL, "AGENTS.md": agentsOf(8_000) }, "config");
    assert.equal(result(evaluation, "guidance-budget"), false);
    assert.equal(result(evaluation, "guidance-ceiling"), true);
  });
});
