import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { agentSkills, guidanceSize, tokens } from "../../src/readiness/guidance-size.ts";
import { memoryRepoView, READ_BYTE_LIMIT } from "../../src/readiness/repo-view.ts";

const chars = (count: number, prefix = ""): string => prefix + "x".repeat(count - prefix.length);

/** A skill file whose name and description together have `length` characters. */
function skill(name: string, length: number): string {
  return `---\nname: ${name}\ndescription: ${"d".repeat(length - name.length)}\n---\nBody that does not count.\n`;
}

describe("startup guidance size", () => {
  test("estimates tokens as characters ÷ 4, rounded up", () => {
    assert.equal(tokens(0), 0);
    assert.equal(tokens(4_000), 1_000);
    assert.equal(tokens(5), 2);
  });

  test("counts AGENTS.md once when CLAUDE.md is a symbolic link to it", async () => {
    const view = memoryRepoView({ "AGENTS.md": chars(4_000) }, { "CLAUDE.md": "AGENTS.md" });
    assert.deepEqual(await guidanceSize(view), { root: 1_000, imports: 0, nested: 0, skills: 0, total: 1_000 });
  });

  test("adds an @path import of 2,000 characters as 500, recursively and once, but not a Markdown link", async () => {
    const view = memoryRepoView({
      "AGENTS.md": chars(4_000, "Read @docs/rules.md and [the big file](docs/big.md).\n"),
      "CLAUDE.md": "@AGENTS.md\n",
      "docs/rules.md": chars(2_000, "Loop back to @../AGENTS.md and @loop.md.\n"),
      "docs/loop.md": chars(400, "Back to @rules.md\n"),
      "docs/big.md": chars(40_000),
    });
    const size = await guidanceSize(view);
    assert.equal(size.root, 1_000 + tokens("@AGENTS.md\n".length));
    assert.equal(size.imports, 500 + 100);
    assert.equal(size.total, size.root + size.imports);
  });

  test("adds only the larger chain of nested AGENTS.md files", async () => {
    const view = memoryRepoView({
      "AGENTS.md": chars(400),
      "services/a/AGENTS.md": chars(800),
      "services/b/AGENTS.md": chars(400),
      "services/b/deep/AGENTS.md": chars(800),
      "node_modules/pkg/AGENTS.md": chars(40_000),
    });
    const size = await guidanceSize(view);
    assert.equal(size.nested, 300);
    assert.equal(size.total, 100 + 300);
  });

  test("adds the name and description of every agent skill, each skill once", async () => {
    const view = memoryRepoView(
      {
        ".agents/skills/review/SKILL.md": skill("review", 150),
        ".agents/skills/engineering/plan/SKILL.md": skill("plan", 250),
        ".agents/skills/broken/SKILL.md": "---\nname: broken\n---\n",
        ".claude/skills/review/SKILL.md": skill("review", 150),
      },
      {
        ".claude/skills/plan": "../../.agents/skills/engineering/plan",
      },
    );
    const skills = await agentSkills(view);
    assert.deepEqual(skills.map((found) => found.name).sort(), ["plan", "review", "review"]);
    const size = await guidanceSize(view);
    assert.equal(size.skills, tokens(150) + tokens(250) + tokens(150));
  });

  test("two skills of 400 characters in all add 100", async () => {
    const view = memoryRepoView({
      ".agents/skills/one/SKILL.md": skill("one", 160),
      ".claude/skills/two/SKILL.md": skill("two", 240),
    });
    assert.equal((await guidanceSize(view)).skills, 100);
  });

  test("counts a file over the read cap by its size, without parsing it", async () => {
    const big = chars(READ_BYTE_LIMIT + 4, "@docs/rules.md\n");
    const view = memoryRepoView({ "AGENTS.md": big, "docs/rules.md": chars(2_000) });
    const size = await guidanceSize(view);
    assert.equal(size.root, tokens(READ_BYTE_LIMIT + 4));
    assert.equal(size.imports, 0);
  });
});
