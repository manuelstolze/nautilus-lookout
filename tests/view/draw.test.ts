// Ported from the Bridge's readiness-viewer.test.ts: the keys, layout,
// and colour of the readiness screen, drawn by the Lookout's view, without
// the tab assertions. The tests after them cover the title row, the status
// bar, the filters, and the row age.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ReadinessScreen, geometry, readinessView } from "../../src/view/draw.ts";
import {
  fixFailedNotice,
  fixOpenedNotice,
  handleKey,
  initialState,
  readinessRows,
  type ViewState,
} from "../../src/view/model.ts";
import { h } from "../../src/view/ui/parts.ts";
import { colorCode, setColorDepth, type Token } from "../../src/view/ui/palette.ts";
import { exampleReport, NOT_CHECKED_IDS, NOT_CHECKED_REASON, statusReport } from "./readiness-fixture.ts";
import { renderLines, styledChars, stylesAt } from "./ui/render-lines.ts";

// The view with the change owner's example report.
function readinessState(overrides: Partial<ViewState> = {}): ViewState {
  return initialState({ report: exampleReport(), width: 160, height: 40, color: false, ...overrides });
}

function draw(current: ViewState): string[] {
  return renderLines(h(ReadinessScreen, { state: current }), current.width, current.height);
}

function plain(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, "");
}

function press(current: ViewState, ...keys: string[]): ViewState {
  return keys.reduce((next, key) => handleKey(next, key, geometry(next)).state, current);
}

// The text of the list and of the detail of the split layout below their
// headings, without the detail's padding and trailing spaces.
function columns(lines: string[], left: number): { list: string[]; detail: string[] } {
  const rows = lines.map(plain);
  const top = rows.findIndex((line) => line.includes("Repositories ("));
  const body = rows.slice(top + 1, -1);
  return {
    list: body.map((line) => Array.from(line).slice(0, left).join("").trimEnd()),
    detail: body.map((line) =>
      Array.from(line)
        .slice(left + 1)
        .join("")
        .trimEnd(),
    ),
  };
}

// The left column at 160 columns, a third of the width.
const LEFT_160 = 53;

describe("the readiness screen, ported from the Bridge", () => {
  test("j moves from the last checked row into the second section, and g and G reach the ends", () => {
    const start = readinessState({ selected: "nautilus-charts" });
    assert.equal(press(start, "j").selected, NOT_CHECKED_IDS[0]);
    assert.equal(press(start, "j", "k").selected, "nautilus-charts");
    assert.equal(press(start, "down").selected, NOT_CHECKED_IDS[0]);
    assert.equal(press(start, "G").selected, NOT_CHECKED_IDS.at(-1));
    assert.equal(press(start, "G", "j").selected, NOT_CHECKED_IDS.at(-1));
    assert.equal(press(start, "g").selected, "backstage-templates");
    assert.equal(press(start, "g", "up").selected, "backstage-templates");
    const first = readinessState();
    assert.equal(press(first, "j").selected, "bambu-filament-import", "no stored ID starts at the first row");
  });

  test("PgUp and PgDn move the selection by the visible list height", () => {
    const current = readinessState({ width: 80, height: 24 });
    const view = readinessView(current);
    const page = view.list.height - 1;
    const rows = readinessRows(current.report);
    assert.equal(press(current, "pagedown").selected, rows[page].repository.id);
    assert.equal(press(current, "pagedown", "pageup").selected, rows[0].repository.id);
    assert.equal(press(current, "pagedown", "pagedown", "pagedown").selected, rows.at(-1)?.repository.id);
  });

  test("the overview shows the status counts, the report time, and the per-check counts", () => {
    const checkedAt = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const lines = draw(readinessState({ report: exampleReport(checkedAt) })).map(plain);
    const overview = lines
      .slice(
        1,
        lines.findIndex((line) => line.includes("Repositories (")),
      )
      .join("\n");
    assert.match(lines[1], /^ Agent readiness/);
    const badges = ["[fully ready 2]", "[ready 7]", "[not ready 11]", "[check failed 0]", "[not checked 7]"].map(
      (badge) => overview.indexOf(badge),
    );
    assert.ok(
      badges.every((index) => index >= 0),
      overview,
    );
    assert.deepEqual(
      badges,
      [...badges].sort((left, right) => left - right),
    );
    assert.match(overview, new RegExp(`checked 3h ago · ${checkedAt.replace(/[.]/g, "\\.")}`));
    assert.match(
      overview,
      /Required: README 20\/20 · CONTRIBUTING 13\/20 · AGENTS\/CLAUDE 12\/20 · GLOSSARY 20\/20 · verify 20\/20 · ceiling 20\/20/,
    );
    assert.match(overview, /Recommended: links 6\/20 · ADRs 5\/20 · skills 6\/20 · index 20\/20 · budget 20\/20/);
    assert.doesNotMatch(overview, /CONSTITUTION|partly/);
    assert.match(overview, /█+▓+░+/);
  });

  test("the overview shows a running or failed check, and names s without a report", () => {
    const checking = draw(readinessState({ check: { status: "checking" } })).map(plain);
    assert.match(checking.join("\n"), /Checking agent readiness… showing the last result\./);
    assert.match(checking.at(-1) ?? "", /^checking… · /);
    const failed = draw(readinessState({ check: { status: "error", reason: "last error line" } }))
      .map(plain)
      .join("\n");
    assert.match(failed, /Readiness check failed: last error line/);
    const empty = draw(readinessState({ report: undefined })).map(plain);
    assert.match(empty.join("\n"), /No readiness result is stored\.[\s\S]*Press s to start a check\./);
    const { list, detail } = columns(empty, LEFT_160);
    assert.ok(
      list.every((line) => line === ""),
      list.join("\n"),
    );
    assert.ok(
      detail.every((line) => line === ""),
      detail.join("\n"),
    );
    const emptyChecking = draw(readinessState({ report: undefined, check: { status: "checking" } }))
      .map(plain)
      .join("\n");
    assert.match(emptyChecking, /Checking agent readiness…/);
    assert.doesNotMatch(emptyChecking, /Press s/);
  });

  test("on a short screen the overview drops its per-check lines first", () => {
    const lines = draw(readinessState({ height: 16 }))
      .map(plain)
      .join("\n");
    assert.match(lines, /\[fully ready 2\] \[ready 7\]/);
    assert.doesNotMatch(lines, /Required:|Recommended:/);
    assert.match(lines, /Repositories \(27\)/);
  });

  test("the list has two sections, and rows in the second have no marks", () => {
    const { list } = columns(draw(readinessState({ height: 60 })), LEFT_160);
    assert.equal(list[0], " Checked");
    assert.match(list[1], /^> ○ backstage-templates +●●○●●● ○○○●●$/);
    const herdr = list.findIndex((line) => line.includes("herdr-config"));
    const lastNotReady = list.map((line) => line.includes("○ ")).lastIndexOf(true);
    assert.ok(herdr > lastNotReady);
    assert.match(list[herdr], /^  ◐ herdr-config +●●●●●● ○○○●●$/);
    assert.match(list.find((line) => line.includes("nautilus-bridge")) ?? "", /^  ● nautilus-bridge +●●●●●● ●●●●●$/);
    const other = list.indexOf(" Not checked or failed");
    assert.ok(other > herdr);
    const notChecked = list.slice(other + 1, other + 8);
    assert.deepEqual(
      notChecked,
      NOT_CHECKED_IDS.map((id) => `  – ${id}`),
    );
  });

  test("a long ID is shortened with an ellipsis, and the list scrolls to the selection", () => {
    const report = exampleReport();
    report.repositories[5] = { ...report.repositories[5], id: "a-very-long-repository-identifier-of-forty" };
    const { list } = columns(draw(readinessState({ report })), LEFT_160);
    const long = list.find((line) => line.includes("a-very-long"));
    assert.ok(long);
    assert.match(long, /a-very-long-repository-identifier…/);
    assert.doesNotMatch(long, /forty/);
    assert.match(long, /●●○●●● ○○○●●$/);

    const short = readinessState({ height: 24 });
    const top = columns(draw(short), LEFT_160).list.join("\n");
    assert.match(top, /backstage-templates/);
    assert.doesNotMatch(top, /wiki-export/);
    const bottom = columns(draw(press(short, "G")), LEFT_160).list.join("\n");
    assert.match(bottom, /> – wiki-export/);
    assert.doesNotMatch(bottom, /backstage-templates/);
  });

  test("the detail shows a checked repository's counts, checks, and fix hints", () => {
    const lines = draw(readinessState({ selected: "herdr-config" }));
    assert.match(
      plain(lines.find((line) => plain(line).includes("Repositories (")) ?? "").slice(LEFT_160),
      /^ herdr-config +$/,
    );
    const { detail } = columns(lines, LEFT_160);
    assert.equal(detail[0], "[ready]");
    assert.equal(detail[1], "Profile code · Guidance 1200/3000 tokens (ceiling 6000)");
    assert.equal(detail[2], "Required 6/6 · Recommended 2/5");
    const recommended = detail.indexOf("Recommended");
    assert.ok(detail.indexOf("Required") < recommended);
    const failed = detail.map((line, index) => ({ line, index })).filter(({ line }) => line.startsWith("✗ "));
    assert.deepEqual(
      failed.map(({ line }) => line),
      ["✗ links", "✗ adr", "✗ skills"],
    );
    assert.ok(
      failed.every(({ index }) => index > recommended && detail[index + 1]?.startsWith("    ")),
      detail.join("\n"),
    );
    const required = detail.indexOf("Required");
    assert.deepEqual(detail.slice(required + 1, required + 4), ["✓ readme", "✓ contributing", "✓ guidance"]);
    assert.ok(!detail.some((line) => line.startsWith("Not in profile")), "a code row applies every check");
  });

  test("the detail of a config row shows its profile, tokens against its budget, and the checks outside it as –", () => {
    const report = exampleReport();
    const herdr = report.repositories.find((repository) => repository.id === "herdr-config");
    assert.ok(herdr);
    Object.assign(herdr, {
      profile: "config",
      guidance_tokens: 2_000,
      checks: herdr.checks.filter((check) => !["glossary", "verify-command", "adr"].includes(check.name)),
    });
    const { detail } = columns(draw(readinessState({ report, selected: "herdr-config" })), LEFT_160);
    assert.equal(detail[1], "Profile config · Guidance 2000/1500 tokens (ceiling 3000)");
    const outside = detail.indexOf("Not in profile config");
    assert.ok(outside > 0, detail.join("\n"));
    assert.deepEqual(detail.slice(outside + 1, outside + 4), ["– glossary", "– verify-command", "– adr"]);
  });

  test("the detail shows the reason of a repository that was not checked", () => {
    const { detail } = columns(draw(readinessState({ selected: NOT_CHECKED_IDS[0] })), LEFT_160);
    assert.equal(detail[0], "[not checked]");
    assert.ok(detail.includes(NOT_CHECKED_REASON), detail.join("\n"));
    assert.ok(!detail.some((line) => line.startsWith("Required")), detail.join("\n"));
  });

  test("below 100 columns the list opens a full detail screen that scrolls and returns", () => {
    const list = readinessState({ width: 80, height: 24, selected: "herdr-config" });
    const listLines = draw(list).map(plain);
    assert.ok(!listLines.some((line) => line.includes("╮╭")), listLines.join("\n"));
    assert.ok(!listLines.some((line) => line.includes("Required 6/6")));
    assert.match(listLines.join("\n"), /> ◐ herdr-config/);

    const opened = press(list, "enter");
    assert.equal(opened.detail, true);
    const detail = draw(opened).map(plain);
    assert.equal(detail[1].trimEnd(), " herdr-config");
    assert.match(detail.join("\n"), /Required 6\/6 · Recommended 2\/5/);
    assert.doesNotMatch(detail.join("\n"), /Agent readiness|Repositories/);

    for (const key of ["escape", "q"]) {
      const back = press(opened, key);
      assert.equal(back.detail, false, key);
      assert.equal(back.selected, "herdr-config", key);
    }

    const short = press(readinessState({ width: 80, height: 10 }), "enter");
    const before = draw(short).map(plain);
    const scrolled = press(short, "j");
    assert.equal(scrolled.detailScroll, 1);
    assert.notDeepEqual(draw(scrolled).map(plain), before);
    assert.equal(press(scrolled, "g").detailScroll, 0);
    assert.ok(press(short, "G").detailScroll > 1);
    assert.equal(press(short, "G", "j").detailScroll, press(short, "G").detailScroll);
    assert.equal(press(readinessState(), "enter").detail, false, "Enter opens no detail in the split layout");
  });

  test("the status bar names the keys of the list and the detail", () => {
    const split = plain(draw(readinessState()).at(-1) ?? "");
    assert.match(split, /^↑↓ j\/k select · s check · c re-check · 1-5 0 status · \/ filter · q quit +$/);
    const single = plain(draw(readinessState({ width: 80, height: 24 })).at(-1) ?? "");
    assert.match(single, /^↑↓ j\/k select · Enter detail · s check · c re-check · .* · q quit/);
    const detail = readinessState({ width: 80, height: 24, detail: true });
    assert.match(plain(draw(detail).at(-1) ?? ""), /^↑↓ j\/k scroll · s check · c re-check · Esc\/q list/);
    for (const current of [readinessState(), readinessState({ width: 80, height: 24 }), detail]) {
      const checking = { ...current, check: { status: "checking" as const } };
      assert.match(plain(draw(checking).at(-1) ?? ""), /^checking… · ↑↓ j\/k/);
    }
  });

  test("the status bar lists f only when a supported bridge was found", () => {
    const bars = (fixAvailable: boolean) =>
      [
        readinessState({ fixAvailable }),
        readinessState({ fixAvailable, width: 80, height: 24 }),
        readinessState({ fixAvailable, width: 80, height: 24, detail: true }),
      ].map((current) => plain(draw(current).at(-1) ?? ""));
    for (const bar of bars(false)) assert.doesNotMatch(bar, /\bf fix\b/, bar);
    for (const bar of bars(true)) assert.match(bar, /s check · c re-check · f fix/, bar);
  });

  test("the status bar shows a running fix run, an opened session for 5 seconds, and a failure", () => {
    const now = Date.parse("2026-11-28T12:00:00.000Z");
    const bar = (overrides: Partial<ViewState>, at = now) =>
      plain(readinessView(readinessState({ fixAvailable: true, ...overrides }), new Date(at)).help);
    assert.match(bar({ fixRunning: true }), /^opening specify session… · ↑↓ j\/k/);
    const opened = { notice: fixOpenedNotice("nautilus-nautilus-charts", now) };
    assert.match(bar(opened, now + 4_999), /^specify session opened in nautilus-nautilus-charts +$/);
    assert.match(bar(opened, now + 5_000), /^↑↓ j\/k/);
    assert.match(
      bar({ notice: fixFailedNotice("Charts lists no local path") }),
      /^bridge specify failed: Charts lists no local path +$/,
    );
  });
});

// The overview, list, and detail of the split layout, and the single
// layout's list and detail screen.
function readinessScreens(color: boolean): Array<{ name: string; lines: string[] }> {
  const shared = { color, selected: "herdr-config" };
  return [
    { name: "split", lines: draw(readinessState(shared)) },
    { name: "split not checked", lines: draw(readinessState({ ...shared, selected: NOT_CHECKED_IDS[0] })) },
    { name: "single list", lines: draw(readinessState({ ...shared, width: 80, height: 24 })) },
    { name: "single detail", lines: draw(readinessState({ ...shared, width: 80, height: 24, detail: true })) },
  ];
}

describe("colour and NO_COLOR, ported from the Bridge", () => {
  test("with colour the readiness screen draws pills, palette tones, and fills without borders", () => {
    const previous = setColorDepth(24);
    try {
      for (const { name, lines } of readinessScreens(true)) {
        const output = lines.join("\n");
        assert.match(output, /\u001b\[[0-9;]*48;2;/, name);
        assert.doesNotMatch(lines.map(plain).join("\n"), /[╭╮╰╯│─]/, name);
      }
      const bg = (token: Token) => colorCode(token, "bg", 24);
      const fg = (token: Token) => colorCode(token, "fg", 24);
      const split = draw(readinessState({ color: true, selected: "herdr-config" }));
      const line = (text: string) => split.find((candidate) => plain(candidate).includes(text)) ?? "";
      assert.ok(
        stylesAt(line(" fully ready 2 "), " fully ready 2 ")?.has(bg("success")),
        "the fully ready pill is filled in success",
      );
      assert.ok(stylesAt(line(" ready 7 "), " ready 7 ")?.has(bg("info")), "the ready pill is filled in info");
      assert.ok(stylesAt(line(" not ready 11 "), " not ready 11 ")?.has(bg("danger")));
      assert.ok(stylesAt(line("Agent readiness"), "Agent readiness")?.has(bg("surface1")), "the overview is a surface");
      const bar = split.find((candidate) => /^ █+ *$/.test(plain(candidate))) ?? "";
      const tones = new Set(
        styledChars(bar)
          .filter(({ char }) => char === "█")
          .map(({ styles }) => [fg("success"), fg("info"), fg("danger")].find((code) => styles.has(code))),
      );
      assert.deepEqual(
        [...tones],
        [fg("success"), fg("info"), fg("danger")],
        "the bar uses the success, info, and danger tones",
      );
      const selected = split.find((candidate) => plain(candidate).startsWith("▌ ◐ herdr-config")) ?? "";
      assert.ok(stylesAt(selected, "◐")?.has(fg("info")), "a ready row's icon is info");
      assert.ok(stylesAt(selected, "herdr-config")?.has(bg("surface2")), "the selected row is filled");
      assert.ok(stylesAt(selected, "▌")?.has(fg("accent")));
      const passed = styledChars(selected)
        .filter(({ char }) => char === "●")
        .slice(1);
      assert.ok(
        passed.every(({ styles }) => styles.has(fg("success"))),
        "passed checks are success",
      );
      const failed = line("✗ links");
      assert.ok(stylesAt(failed, "✗")?.has(fg("danger")), "failed checks are danger");
      assert.ok(stylesAt(line("✓ readme"), "✓")?.has(fg("success")));
      const listRow = line("backstage-templates");
      assert.ok(stylesAt(listRow, "backstage-templates")?.has(bg("surface0")));
      assert.ok(stylesAt(failed, "links")?.has(bg("base")), "the list and the detail sit on different surfaces");
      assert.ok(stylesAt(split[0], "Lookout")?.has(bg("accent")), "the title is a block in the accent colour");
    } finally {
      setColorDepth(previous);
    }
  });

  test("with NO_COLOR the readiness screen writes no escapes and keeps its shapes", () => {
    for (const { name, lines } of readinessScreens(false)) {
      assert.doesNotMatch(lines.join("\n"), /\u001b/, name);
    }
    const [split, notChecked, single, detail] = readinessScreens(false).map(({ lines }) => lines);
    for (const lines of [split, single]) {
      const text = lines.join("\n");
      for (const badge of ["[fully ready 2]", "[ready 7]", "[not ready 11]", "[check failed 0]", "[not checked 7]"]) {
        assert.ok(text.includes(badge), badge);
      }
      const selected = lines.filter((line) => line.startsWith("> "));
      assert.equal(selected.length, 1, text);
      assert.match(selected[0], /^> ◐ herdr-config +●●●●●● ○○○●●/);
      assert.match(text, /○ [a-z-]+ +●[●○]{5} [●○]{5}/);
    }
    assert.match(split.join("\n"), /● nautilus-bridge +●{6} ●{5}/);
    assert.match(split.join("\n"), /– archive-legacy/);
    assert.match(split.join("\n"), /█+▓+░+/);
    assert.match(split.join("\n"), /\[ready\]/);
    assert.match(notChecked.join("\n"), /\[not checked\]/);
    assert.match(
      detail.join("\n"),
      /\[ready\][\s\S]*Profile code · Guidance 1200\/3000 tokens[\s\S]*✓ readme[\s\S]*✗ skills/,
    );
  });
});

describe("the Lookout's title row, status bar, filters, and row age", () => {
  test("the first row is the title, the last the status bar, and there is no tab bar", () => {
    for (const current of [
      readinessState(),
      readinessState({ width: 80, height: 24 }),
      readinessState({ width: 80, height: 24, detail: true }),
    ]) {
      const lines = draw(current).map(plain);
      assert.equal(lines[0].trimEnd(), "Lookout · agent readiness");
      assert.match(lines.at(-1) ?? "", /q quit|Esc\/q list/);
      const text = lines.join("\n");
      for (const tab of ["Changes", "l Log", "r Readiness", "watcher"]) assert.ok(!text.includes(tab), tab);
    }
  });

  test("pressing l or r changes nothing on the screen", () => {
    for (const current of [readinessState(), readinessState({ width: 80, height: 24, detail: true })]) {
      for (const key of ["l", "r"]) {
        const result = handleKey(current, key, geometry(current));
        assert.equal(result.effect, undefined, key);
        assert.deepEqual(draw(result.state), draw(current), key);
      }
    }
  });

  test("3 marks its overview pill, keeps the counts, and the status bar shows the filter", () => {
    const filtered = press(readinessState({ report: statusReport() }), "3");
    const lines = draw(filtered).map(plain);
    const text = lines.join("\n");
    assert.match(text, /\[fully ready 2\] \[ready 2\] \[✓ not ready 2\] \[check failed 2\] \[not checked 2\]/);
    assert.match(text, /Repositories \(2 of 10\)/);
    const { list } = columns(draw(filtered), LEFT_160);
    assert.deepEqual(
      list.filter((line) => /[●◐○⚠–] /.test(line)).map((line) => line.replace(/ +[●○]{6} [●○]{5}$/, "")),
      ["> ○ gamma", "  ○ outlook-sync"],
    );
    assert.match(lines.at(-1) ?? "", /Esc clear · q quit +\[status: not ready\]$/);
    const restored = draw(press(filtered, "0")).map(plain).join("\n");
    assert.match(restored, /\[fully ready 2\] \[ready 2\] \[not ready 2\]/);
    assert.match(restored, /Repositories \(10\)/);
  });

  test("the text filter shows in the heading while typed, and in the status bar once kept", () => {
    const typing = press(readinessState({ report: statusReport() }), "/", "L", "O", "o", "k");
    const typed = draw(typing).map(plain);
    assert.match(typed.join("\n"), /Repositories \(4 of 10\) \/LOok▌/);
    assert.match(typed.at(-1) ?? "", /^type an ID · Backspace delete · Enter keep · Esc clear +\[id: LOok\]$/);
    const both = draw(press(typing, "enter", "2")).map(plain);
    assert.match(both.join("\n"), /Repositories \(2 of 10\) \/LOok/);
    assert.match(both.join("\n"), /nautilus-lookout/);
    assert.match(both.at(-1) ?? "", /\[status: ready\] \[id: LOok\]$/);
  });

  test("the detail shows a row's own age only when it was re-checked after the report", () => {
    const report = statusReport("2026-11-27T12:00:00.000Z");
    const now = Date.now();
    const rechecked = new Date(now - 5 * 60_000).toISOString();
    report.repositories = report.repositories.map((repository) =>
      repository.id === "gamma" ? { ...repository, checked_at: rechecked } : repository,
    );
    const gamma = columns(draw(readinessState({ report, selected: "gamma" })), LEFT_160).detail;
    assert.equal(gamma[0], "[not ready]");
    assert.match(gamma[1], new RegExp(`^checked [45]m ago · ${rechecked.replace(/[.]/g, "\\.")}$`));
    const alpha = columns(draw(readinessState({ report, selected: "alpha" })), LEFT_160).detail;
    assert.ok(!alpha.some((line) => line.startsWith("checked ")), alpha.join("\n"));
  });
});
