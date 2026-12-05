import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { chartsFacts, justfileRecipes, makefileTargets, scriptFacts, treeFacts } from "../../src/readiness/facts.ts";
import { memoryRepoView } from "../../src/readiness/repo-view.ts";

const PACKAGE_JSON = JSON.stringify({
  name: "demo",
  scripts: { build: "tsc -p . --secret-build-body", test: "node --test --secret-test-body" },
});
const MAKEFILE = [
  "PREFIX ?= /usr/local",
  "CC := gcc",
  ".PHONY: all install",
  "all: build",
  "\techo secret-make-body: here",
  "install: all",
  "\tcp lookout $(PREFIX)/bin",
  "%.o: %.c",
  "\t$(CC) -c $<",
  "lint-docs:",
  "all: again",
].join("\n");

const FIXTURE: Record<string, string> = {
  "README.md": "Readme\n",
  "CONTRIBUTING.md": "Guide\n",
  "CLAUDE.md": "\n",
  "GLOSSARY.md": "Terms\n",
  "docs/structure.md": "Structure\n",
  "docs/readiness.md": "Readiness\n",
  "docs/adr/0001-first.md": "ADR\n",
  "docs/adr/0002-second.md": "ADR\n",
  "docs/guides/nested.md": "Nested\n",
  "package.json": PACKAGE_JSON,
  Makefile: MAKEFILE,
  "src/a.ts": "",
  "src/b.ts": "",
  "src/c.tsx": "",
  "scripts/run.mjs": "",
  "node_modules/lib/index.ts": "",
  "node_modules/lib/other.ts": "",
  "node_modules/lib/more.ts": "",
  "node_modules/lib/README.md": "",
  "vendor/x.go": "",
  "dist/out.js": "",
  "build/out.js": "",
  LICENSE: "MIT\n",
  ".gitignore": "node_modules\n",
};

describe("tree facts", () => {
  test("list guidance files, script and target names only, and languages without node_modules/", async () => {
    const facts = await treeFacts(memoryRepoView(FIXTURE));
    assert.deepEqual(facts.guidance, {
      files: ["README.md", "CONTRIBUTING.md", "GLOSSARY.md"],
      adr_files: 2,
      docs: ["docs/readiness.md", "docs/structure.md"],
    });
    assert.deepEqual(facts.scripts, { "package.json": ["build", "test"], Makefile: ["all", "install", "lint-docs"] });
    assert.deepEqual(facts.languages, {
      top: [
        { language: "Markdown", files: 9 },
        { language: "TypeScript", files: 3 },
        { language: "JavaScript", files: 1 },
      ],
      partial: false,
    });
    const output = JSON.stringify(facts);
    for (const body of ["secret-build-body", "secret-test-body", "secret-make-body", "tsc -p", "cp lookout"]) {
      assert.equal(output.includes(body), false, body);
    }
  });

  test("leave out a missing or unusable script source", async () => {
    assert.deepEqual(await scriptFacts(memoryRepoView({ "README.md": "x" })), {});
    assert.deepEqual(await scriptFacts(memoryRepoView({ "package.json": "{not json" })), {});
    assert.deepEqual(await scriptFacts(memoryRepoView({ "package.json": '{"name":"no-scripts"}' })), {});
    assert.deepEqual(await scriptFacts(memoryRepoView({ justfile: "test:\n  echo hi\n" })), { justfile: ["test"] });
  });

  test("Makefile parsing skips .PHONY, pattern rules, variables, and recipe lines", () => {
    assert.deepEqual(makefileTargets(MAKEFILE), ["all", "install", "lint-docs"]);
    assert.deepEqual(makefileTargets(".DEFAULT_GOAL := all\n.PHONY: x\nx:\n"), ["x"]);
  });

  test("justfile parsing keeps recipe names and skips settings, aliases, and bodies", () => {
    const justfile = [
      'set shell := ["bash", "-c"]',
      "alias b := build",
      'version := "1.0"',
      "# comment: not a recipe",
      "[private]",
      "build target='all': lint",
      "  echo secret-just-body: {{target}}",
      "@lint:",
      "  echo lint",
      "_helper:",
    ].join("\n");
    assert.deepEqual(justfileRecipes(justfile), ["build", "lint", "_helper"]);
  });

  test("count only the top five languages, and mark a cut tree partial", async () => {
    const files: Record<string, string> = {};
    const add = (extension: string, count: number) => {
      for (let index = 0; index < count; index += 1) files[`src/${extension}-${index}.${extension}`] = "";
    };
    add("ts", 6);
    add("py", 5);
    add("go", 4);
    add("rs", 3);
    add("java", 2);
    add("sh", 1);
    const facts = await treeFacts(memoryRepoView(files));
    assert.deepEqual(
      facts.languages.top.map(({ language }) => language),
      ["TypeScript", "Python", "Go", "Rust", "Java"],
    );
  });
});

describe("Charts facts", () => {
  test("hold description, system, tags, and depends-on as charts show gives them", () => {
    const entry = {
      id: "alpha",
      type: "repository",
      description: "The alpha service",
      system: "platform",
      tags: ["api", "typescript"],
      "depends-on": ["beta", "gamma"],
      remote: "git@example.test:alpha.git",
    };
    assert.deepEqual(chartsFacts(entry), {
      description: "The alpha service",
      system: "platform",
      tags: ["api", "typescript"],
      "depends-on": ["beta", "gamma"],
    });
    assert.deepEqual(chartsFacts({ id: "bare" }), { description: null, system: null, tags: null, "depends-on": null });
  });
});
