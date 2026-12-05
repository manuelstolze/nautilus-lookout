import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  commands,
  imports,
  linkLines,
  relativeLinks,
  resolveTarget,
  skillFrontmatter,
} from "../../src/readiness/markdown.ts";

describe("Markdown helpers", () => {
  test("find relative links and ignore schemes, pure anchors, and code", () => {
    const text = [
      "See [the docs](docs/missing.md) and [rules](./CONTRIBUTING.md#branches).",
      "Visit [site](https://example.test), write [mail](mailto:a@example.test), or jump [here](#top).",
      '![logo](brand/logo.svg "Logo")',
      "`[not a link](inline.md)` and ``- [nor this](double.md): with a `tick` ``",
      "```",
      "[not a link](fenced.md)",
      "```",
      "[ref]: docs/ref.md",
    ].join("\n");
    assert.deepEqual(relativeLinks(text), ["docs/missing.md", "./CONTRIBUTING.md", "brand/logo.svg", "docs/ref.md"]);
  });

  test("keep the text of a line without its links", () => {
    const [hinted, bare] = linkLines(
      "- [CONTRIBUTING.md](CONTRIBUTING.md): read before committing\n[GLOSSARY.md](GLOSSARY.md)",
    );
    assert.deepEqual(hinted?.targets, ["CONTRIBUTING.md"]);
    assert.match(hinted?.rest ?? "", /read before committing/);
    assert.deepEqual(bare?.targets, ["GLOSSARY.md"]);
    assert.equal(bare?.rest.trim(), "");
  });

  test("resolve a target against the folder of its file, or the root for a leading slash", () => {
    assert.equal(resolveTarget("docs/readiness.md", "../README.md"), "README.md");
    assert.equal(resolveTarget("docs/readiness.md", "adr/"), "docs/adr");
    assert.equal(resolveTarget("docs/readiness.md", "/GLOSSARY.md"), "GLOSSARY.md");
  });

  test("find @path imports outside code, but not mail addresses or packages", () => {
    const text = [
      "@AGENTS.md",
      "Also read @docs/rules.md, then @./local/notes.md.",
      "Mail me@example.test or install @types/node.",
      "`@inline.md`",
      "```",
      "@fenced.md",
      "```",
      "Home: @~/private.md",
    ].join("\n");
    assert.deepEqual(imports(text), ["AGENTS.md", "docs/rules.md", "./local/notes.md"]);
  });

  test("find commands in inline code and fenced code lines", () => {
    const text = [
      "Run `npm test` and ``make check``.",
      "```sh",
      "$ ./gradlew test",
      "# a comment",
      "go test ./...",
      "```",
    ].join("\n");
    assert.deepEqual(commands(text), ["npm test", "make check", "./gradlew test", "go test ./..."]);
  });

  test("read a skill's name and description, plain, quoted, or as a block", () => {
    assert.deepEqual(skillFrontmatter('---\nname: review\ndescription: "Review a diff."\n---\nBody'), {
      name: "review",
      description: "Review a diff.",
    });
    assert.deepEqual(
      skillFrontmatter("---\nname: plan\ndescription: >\n  Plan a change\n  in steps.\nother: x\n---\n"),
      {
        name: "plan",
        description: "Plan a change in steps.",
      },
    );
    assert.deepEqual(skillFrontmatter("---\nname: lonely\n---\n"), { name: "lonely", description: "" });
    assert.deepEqual(skillFrontmatter("no frontmatter"), { name: "", description: "" });
  });
});
