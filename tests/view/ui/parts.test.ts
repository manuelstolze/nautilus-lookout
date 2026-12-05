import assert from "node:assert/strict";
import { after, before } from "node:test";
import test from "node:test";
import {
  barCells,
  h,
  Line,
  Pill,
  SelectedRow,
  StackedBar,
  StatusBar,
  Strip,
  Surface,
  titleText,
} from "../../../src/view/ui/parts.ts";
import { colorCode, setColorDepth, type Token } from "../../../src/view/ui/palette.ts";
import { renderLines, styledChars, stylesAt } from "./render-lines.ts";

const ANY_ESCAPE = /\u001b/;

let previousDepth: ReturnType<typeof setColorDepth>;
before(() => {
  previousDepth = setColorDepth(24);
});
after(() => {
  setColorDepth(previousDepth);
});

function plain(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, "");
}

const fg = (token: Token) => colorCode(token, "fg", 24);
const bg = (token: Token) => colorCode(token, "bg", 24);

// Every part, once with and once without colour, as screen lines.
function everyPart(color: boolean): string[] {
  const statusBar = { keys: "j/k move", action: "q quit", pills: [], width: 40, color };
  return [
    ...renderLines(h(Surface, { lines: ["a line"], width: 20, height: 2, tone: "surface0", color }), 20, 2),
    ...renderLines(h(Strip, { left: "left", right: "right", width: 20, tone: "surface1", color }), 20, 1),
    ...renderLines(h(Pill, { label: "queued", tone: "info", color }), 20, 1),
    ...renderLines(h(Line, { text: titleText("Lookout · agent readiness", 40, color), width: 40 }), 40, 1),
    ...renderLines(
      h(StackedBar, {
        parts: [
          { count: 3, tone: "success" },
          { count: 0, tone: "warning" },
          { count: 1, tone: "danger" },
        ],
        width: 12,
        color,
      }),
      12,
      1,
    ),
    ...renderLines(h(SelectedRow, { text: "a row", width: 12, selected: true, color }), 12, 1),
    ...renderLines(h(StatusBar, statusBar), 40, 1),
  ];
}

test("a surface and a strip fill every cell of their width with their tone", () => {
  const surface = renderLines(
    h(Surface, {
      lines: ["short", "\u001b[1mbold\u001b[0m text"],
      width: 16,
      height: 3,
      tone: "surface1",
      color: true,
    }),
    16,
    3,
  );
  assert.deepEqual(surface.map(plain), [" short          ", " bold text      ", "                "]);
  for (const line of surface) {
    const chars = styledChars(line);
    assert.equal(chars.length, 16);
    assert.ok(
      chars.every(({ styles }) => styles.has(bg("surface1"))),
      line,
    );
  }
  assert.ok(stylesAt(surface[1], "bold")?.has(1));
  assert.ok(!stylesAt(surface[1], "text")?.has(1), "a style inside ends before the fill goes on");

  const [strip] = renderLines(
    h(Strip, { left: "2026-11-24", right: "on", width: 30, tone: "base", color: true }),
    30,
    1,
  );
  assert.equal(plain(strip), `2026-11-24${" ".repeat(18)}on`);
  assert.ok(
    styledChars(strip).every(({ styles }) => styles.has(bg("base"))),
    strip,
  );
  const [cut] = renderLines(
    h(Strip, { left: "a long left text", right: "right", width: 12, tone: "base", color: false }),
    12,
    1,
  );
  assert.equal(cut, "a lon… right");
});

test("pills are filled in their tone with colour and in brackets without", () => {
  for (const tone of ["accent", "success", "warning", "danger", "info", "neutral"] as const) {
    const [line] = renderLines(h(Pill, { label: tone, tone, color: true }), 20, 1);
    assert.equal(plain(line).trimEnd(), ` ${tone}`);
    const styles = stylesAt(line, tone);
    assert.ok(styles?.has(bg(tone)) && styles.has(1), `${tone}: ${line}`);
    const [noColor] = renderLines(h(Pill, { label: tone, tone, color: false }), 20, 1);
    assert.equal(noColor.trimEnd(), `[${tone}]`);
  }
});

test("the title row is a filled strip with the title in the accent colour, and plain without colour", () => {
  const [colored] = renderLines(h(Line, { text: titleText("Lookout · agent readiness", 40, true), width: 40 }), 40, 1);
  assert.equal(plain(colored).trimEnd(), " Lookout · agent readiness");
  assert.ok(stylesAt(colored, "Lookout")?.has(bg("accent")));
  assert.ok(styledChars(colored).every(({ styles }) => styles.has(bg("base")) || styles.has(bg("accent"))));
  const [noColor] = renderLines(h(Line, { text: titleText("Lookout · agent readiness", 40, false), width: 40 }), 40, 1);
  assert.equal(noColor.trimEnd(), "Lookout · agent readiness");
});

test("a stacked bar gives every non-zero part a cell and leaves zero parts out", () => {
  assert.deepEqual(barCells([3, 0, 1], 12), [9, 0, 3]);
  assert.deepEqual(barCells([100, 1], 10), [9, 1], "a small part still gets one cell");
  assert.deepEqual(barCells([0, 0], 5), [0, 0]);
  assert.deepEqual(barCells([2, 5, 1], 1), [0, 1, 0], "one column goes to the largest part");
  assert.deepEqual(barCells([1, 1, 1], 2), [1, 1, 0]);
  for (const counts of [
    [3, 0, 1],
    [7, 2, 9, 1],
    [1, 1, 1, 1],
  ]) {
    assert.equal(
      barCells(counts, 17).reduce((sum, cells) => sum + cells, 0),
      17,
      counts.join(","),
    );
  }

  const parts = [
    { count: 3, tone: "success" as const },
    { count: 0, tone: "warning" as const },
    { count: 1, tone: "danger" as const },
  ];
  const [noColor] = renderLines(h(StackedBar, { parts, width: 12, color: false }), 12, 1);
  assert.equal(noColor, `${"█".repeat(9)}${"░".repeat(3)}`);
  const [colored] = renderLines(h(StackedBar, { parts, width: 12, color: true }), 12, 1);
  assert.equal(plain(colored), "█".repeat(12));
  const tones = styledChars(colored).map(({ styles }) => [...styles][0]);
  assert.deepEqual(tones, [...Array(9).fill(fg("success")), ...Array(3).fill(fg("danger"))]);
  const [one] = renderLines(h(StackedBar, { parts, width: 1, color: false }), 1, 1);
  assert.equal(one, "█");
  const [none] = renderLines(h(StackedBar, { parts: [{ count: 0, tone: "success" }], width: 4, color: false }), 4, 1);
  assert.equal(none, "    ");
});

test("a selected row is filled with an accent bar with colour and has a pointer without", () => {
  const [colored] = renderLines(
    h(SelectedRow, { text: "a \u001b[32mgreen\u001b[0m row", width: 16, selected: true, color: true }),
    16,
    1,
  );
  assert.equal(plain(colored), "▌ a green row   ");
  assert.ok(stylesAt(colored, "▌")?.has(fg("accent")));
  assert.ok(
    styledChars(colored).every(({ styles }) => styles.has(bg("surface2"))),
    "the fill lasts after the styled part and fills the row",
  );
  const [other] = renderLines(h(SelectedRow, { text: "a row", width: 16, selected: false, color: true }), 16, 1);
  assert.equal(other.trimEnd(), "  a row");
  assert.doesNotMatch(other, ANY_ESCAPE);
  const [pointer] = renderLines(h(SelectedRow, { text: "a row", width: 16, selected: true, color: false }), 16, 1);
  assert.equal(pointer.trimEnd(), "> a row");
  const [unselected] = renderLines(h(SelectedRow, { text: "a row", width: 16, selected: false, color: false }), 16, 1);
  assert.equal(unselected.trimEnd(), "  a row");
});

test("the status bar keeps the action and the pills and cuts the keys first", () => {
  const props = { keys: "↑↓ j/k move · s check", action: "q quit", pills: ["[ready]"], color: false };
  const bar = (width: number) => renderLines(h(StatusBar, { ...props, width }), width, 1)[0];
  assert.equal(bar(60), `↑↓ j/k move · s check · q quit${" ".repeat(23)}[ready]`);
  assert.equal(bar(30).trimEnd(), "↑↓ j/k move … · q quit [ready]");
  assert.equal(bar(16).trimEnd(), "q quit   [ready]");
  assert.equal(bar(10).trimEnd(), "[ready]");
  assert.equal(
    renderLines(h(StatusBar, { ...props, pills: [], width: 40 }), 40, 1)[0].trimEnd(),
    "↑↓ j/k move · s check · q quit",
  );
  const [colored] = renderLines(h(StatusBar, { ...props, pills: [" ready "], color: true, width: 60 }), 60, 1);
  assert.ok(stylesAt(colored, "j/k")?.has(bg("surface1")));
  assert.ok(styledChars(colored).every(({ styles }) => styles.has(bg("surface1"))));
});

test("parts write palette colours with colour and no escape without", () => {
  const colored = everyPart(true).join("\n");
  assert.match(colored, /\u001b\[[0-9;]*48;2;/);
  assert.doesNotMatch(everyPart(false).join("\n"), ANY_ESCAPE);
});
