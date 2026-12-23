import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CHECK_NAMES } from "../../src/readiness/profiles.ts";
import {
  activeNotice,
  applyRefresh,
  fixFailedNotice,
  fixOffNotice,
  fixOpenedNotice,
  CHECK_LABELS,
  checkLabel,
  checkPassCounts,
  fixHint,
  handleKey,
  initialState,
  kindCounts,
  layoutFor,
  listTitle,
  readinessRows,
  rowAge,
  selectedId,
  visibleRows,
  type Geometry,
  type ViewState,
} from "../../src/view/model.ts";
import { exampleReport, NOT_CHECKED_IDS, statusReport } from "./readiness-fixture.ts";

// Enough room for every key; draw.ts measures the real values.
const GEOMETRY: Geometry = { listPage: 5, detailMaxScroll: 10 };

function state(overrides: Partial<ViewState> = {}): ViewState {
  return initialState({ report: statusReport(), width: 160, height: 40, color: false, ...overrides });
}

function press(current: ViewState, ...keys: string[]): ViewState {
  return keys.reduce((next, key) => handleKey(next, key, GEOMETRY).state, current);
}

function shownIds(current: ViewState): string[] {
  return visibleRows(current).map(({ repository }) => repository.id);
}

describe("the readiness model, ported from the Bridge's readiness-screen tests", () => {
  test("the example report has the change owner's totals", () => {
    assert.deepEqual(exampleReport().totals, {
      fully_ready: 2,
      ready: 7,
      not_ready: 11,
      check_failed: 0,
      not_checked: 7,
    });
  });

  test("rows put checked repositories first, worst first, then those not checked or failed", () => {
    const rows = readinessRows(exampleReport());
    assert.equal(rows.length, 27);
    assert.equal(rows[0].repository.id, "backstage-templates");
    assert.equal(rows[0].repository.status, "not ready");
    const herdr = rows.findIndex((row) => row.repository.id === "herdr-config");
    const lastNotReady = rows.map((row) => row.repository.status).lastIndexOf("not ready");
    assert.ok(herdr > lastNotReady);
    const firstFully = rows.findIndex((row) => row.repository.status === "fully ready");
    assert.ok(firstFully > rows.map((row) => row.repository.status).lastIndexOf("ready"));
    const checked = rows.filter((row) => row.section === "checked").map((row) => row.repository.id);
    assert.equal(checked.length, 20);
    assert.deepEqual(
      rows.filter((row) => row.section === "other").map((row) => row.repository.id),
      NOT_CHECKED_IDS,
    );
    assert.deepEqual(
      rows.slice(20).map((row) => row.section),
      Array(7).fill("other"),
    );
  });

  test("rows order not ready before ready and fully ready, and check failed before not checked", () => {
    const report = exampleReport();
    report.repositories.push(
      { ...report.repositories[0], id: "zz-none", status: "not ready" },
      { ...report.repositories[0], id: "zz-failed", status: "check failed", reason: "offline" },
    );
    const rows = readinessRows(report).map((row) => row.repository.id);
    assert.ok(rows.indexOf("zz-none") < rows.indexOf("herdr-config"));
    assert.equal(rows[11], "zz-none");
    assert.equal(rows[21], "zz-failed");
    assert.equal(rows[22], NOT_CHECKED_IDS[0]);
    assert.deepEqual(readinessRows(undefined), []);
    assert.deepEqual(readinessRows({ ...report, repositories: [] }), []);
  });

  test("pass counts cover the checked repositories with short labels", () => {
    const counts = checkPassCounts(exampleReport());
    assert.deepEqual(
      counts.map((count) => count.name),
      [...CHECK_NAMES],
    );
    assert.deepEqual(
      counts.map((count) => count.label),
      [
        "README",
        "CONTRIBUTING",
        "AGENTS/CLAUDE",
        "GLOSSARY",
        "verify",
        "ceiling",
        "links",
        "ADRs",
        "skills",
        "index",
        "budget",
      ],
    );
    const byLabel = Object.fromEntries(counts.map((count) => [count.label, `${count.passed}/${count.total}`]));
    assert.equal(byLabel.README, "20/20");
    assert.equal(byLabel.links, "6/20");
    assert.deepEqual(
      counts.map((count) => count.kind),
      [
        "required",
        "required",
        "required",
        "required",
        "required",
        "required",
        "recommended",
        "recommended",
        "recommended",
        "recommended",
        "recommended",
      ],
    );
    assert.deepEqual(checkPassCounts(undefined), []);
  });

  test("kind counts come from each check's kind", () => {
    const herdr = exampleReport().repositories.find((repository) => repository.id === "herdr-config");
    assert.ok(herdr);
    assert.deepEqual(kindCounts(herdr), { required: { passed: 6, total: 6 }, recommended: { passed: 2, total: 5 } });
  });

  test("every known check has a label and a hint, and an unknown check has no hint", () => {
    for (const name of CHECK_NAMES) {
      assert.ok(CHECK_LABELS[name]);
      assert.ok(fixHint(name));
    }
    assert.equal(Object.hasOwn(CHECK_LABELS, "## Agent skills heading"), false);
    assert.equal(fixHint("## Agent skills heading"), undefined);
    assert.equal(fixHint("adr"), "Add at least one file to docs/adr/.");
    assert.equal(fixHint("SECURITY.md"), undefined);
    assert.equal(fixHint("CONSTITUTION.md"), undefined);
    assert.equal(checkLabel("SECURITY.md"), "SECURITY.md");
  });

  test("the layout splits from 100 columns", () => {
    assert.equal(layoutFor(99), "single");
    assert.equal(layoutFor(100), "split");
  });
});

describe("the status filter", () => {
  test("3 shows only not ready rows, the counts stay the same, and 0 restores all rows", () => {
    const all = state();
    const notReady = press(all, "3");
    assert.deepEqual(notReady.statusFilter, ["not ready"]);
    assert.deepEqual(shownIds(notReady), ["gamma", "outlook-sync"]);
    assert.deepEqual(notReady.report?.totals, all.report?.totals);
    assert.equal(listTitle(notReady), "Repositories (2 of 10)");
    const restored = press(notReady, "0");
    assert.deepEqual(restored.statusFilter, []);
    assert.deepEqual(shownIds(restored), shownIds(all));
    assert.equal(listTitle(restored), "Repositories (10)");
  });

  test("keys 1 to 5 toggle their statuses, kept in the overview's order", () => {
    assert.deepEqual(press(state(), "5", "1").statusFilter, ["fully ready", "not checked"]);
    assert.deepEqual(press(state(), "1", "1").statusFilter, []);
    assert.deepEqual(press(state(), "2", "4").statusFilter, ["ready", "check failed"]);
    assert.deepEqual(shownIds(press(state(), "4", "5")), ["delta", "LOOKING-glass", "epsilon", "zeta"]);
  });
});

describe("the text filter", () => {
  test("/look matches IDs in any case, and the heading shows <shown> of <total>", () => {
    const typed = press(state(), "/", "l", "o", "o", "k");
    assert.equal(typed.textEditing, true);
    assert.equal(typed.textFilter, "look");
    assert.deepEqual(shownIds(typed), ["outlook-sync", "Lookbook", "nautilus-lookout", "LOOKING-glass"]);
    assert.equal(listTitle(typed), "Repositories (4 of 10) /look▌");
    const kept = press(typed, "enter");
    assert.equal(kept.textEditing, false);
    assert.equal(kept.textFilter, "look");
    assert.equal(listTitle(kept), "Repositories (4 of 10) /look");
  });

  test("combining it with the status filter shows the intersection, and the counts stay the same", () => {
    const both = press(state(), "/", "l", "o", "o", "k", "enter", "2");
    assert.deepEqual(shownIds(both), ["Lookbook", "nautilus-lookout"]);
    assert.equal(listTitle(both), "Repositories (2 of 10) /look");
    assert.deepEqual(both.report?.totals, state().report?.totals);
  });

  test("keys are typed while editing, Backspace removes the last one, and Esc clears the filter", () => {
    const typed = press(state(), "/", "q", "s", "c", "1", "backspace");
    assert.equal(typed.textFilter, "qsc");
    assert.deepEqual(typed.statusFilter, []);
    const result = handleKey(typed, "escape", GEOMETRY);
    assert.equal(result.effect, undefined);
    assert.equal(result.state.textFilter, "");
    assert.equal(result.state.textEditing, false);
  });
});

describe("the selection", () => {
  test("a refresh keeps the selected ID, or selects the first row when it is gone", () => {
    const current = initialState({
      report: exampleReport(),
      width: 160,
      height: 40,
      color: false,
      selected: "herdr-config",
    });
    const reordered = exampleReport();
    const herdr = reordered.repositories.find((repository) => repository.id === "herdr-config");
    assert.ok(herdr);
    herdr.status = "not ready";
    herdr.checks[3].passed = false;
    reordered.repositories.reverse();
    assert.equal(applyRefresh(current, reordered).selected, "herdr-config");
    const removed = exampleReport();
    removed.repositories = removed.repositories.filter((repository) => repository.id !== "herdr-config");
    assert.equal(applyRefresh(current, removed).selected, "backstage-templates");
    assert.equal(applyRefresh(current, undefined).selected, null);
  });

  test("a filter that hides the selection selects the first shown row, and clearing it returns", () => {
    const current = state({ selected: "alpha" });
    const filtered = press(current, "3");
    assert.equal(selectedId(filtered), "gamma");
    assert.equal(selectedId(press(filtered, "0")), "alpha");
    assert.equal(applyRefresh(filtered, statusReport()).selected, "alpha", "a refresh keeps a hidden ID");
  });

  test("j and k move within the shown rows", () => {
    const filtered = press(state(), "3");
    assert.equal(press(filtered, "j").selected, "outlook-sync");
    assert.equal(press(filtered, "j", "j").selected, "outlook-sync");
    assert.equal(press(filtered, "G", "k").selected, "gamma");
  });
});

describe("the row age", () => {
  test("shows only on rows whose checked_at differs from the report's", () => {
    const now = new Date("2026-11-28T12:00:00.000Z");
    const report = { checked_at: "2026-11-27T12:00:00.000Z" };
    assert.equal(rowAge({ checked_at: "2026-11-27T12:00:00.000Z" }, report, now), undefined);
    assert.equal(rowAge({ checked_at: "2026-11-28T11:55:00.000Z" }, report, now), "5m");
    assert.equal(rowAge({ checked_at: "2026-11-28T09:00:00.000Z" }, report, now), "3h");
  });
});

describe("the keys", () => {
  test("q quits from the list", () => {
    assert.deepEqual(handleKey(state(), "q", GEOMETRY).effect, { type: "quit" });
    assert.deepEqual(handleKey(state(), "ctrl-c", GEOMETRY).effect, { type: "quit" });
  });

  test("Esc clears the text filter, then the status filter, then quits", () => {
    const filtered = press(state(), "1", "/", "a", "enter");
    assert.deepEqual([filtered.textFilter, filtered.statusFilter], ["a", ["fully ready"]]);
    const first = handleKey(filtered, "escape", GEOMETRY);
    assert.equal(first.effect, undefined);
    assert.deepEqual([first.state.textFilter, first.state.statusFilter], ["", ["fully ready"]]);
    const second = handleKey(first.state, "escape", GEOMETRY);
    assert.equal(second.effect, undefined);
    assert.deepEqual([second.state.textFilter, second.state.statusFilter], ["", []]);
    assert.deepEqual(handleKey(second.state, "escape", GEOMETRY).effect, { type: "quit" });
  });

  test("Enter opens the full-screen detail below 100 columns, and Esc and q leave it", () => {
    const narrow = state({ width: 80, height: 24, selected: "gamma" });
    const opened = handleKey(narrow, "enter", GEOMETRY).state;
    assert.equal(opened.detail, true);
    for (const key of ["escape", "q"]) {
      const result = handleKey(opened, key, GEOMETRY);
      assert.equal(result.effect, undefined, key);
      assert.equal(result.state.detail, false, key);
      assert.equal(result.state.selected, "gamma", key);
    }
    assert.equal(
      handleKey(state(), "enter", GEOMETRY).state.detail,
      false,
      "Enter opens no detail in the split layout",
    );
  });

  test("the detail scrolls within its geometry", () => {
    const opened = press(state({ width: 80, height: 24 }), "enter");
    assert.equal(press(opened, "j").detailScroll, 1);
    assert.equal(press(opened, "j", "g").detailScroll, 0);
    assert.equal(press(opened, "G").detailScroll, GEOMETRY.detailMaxScroll);
    assert.equal(press(opened, "G", "j").detailScroll, GEOMETRY.detailMaxScroll);
  });

  test("l and r change nothing", () => {
    for (const current of [state(), state({ width: 80, height: 24, detail: true })]) {
      for (const key of ["l", "r", "L", "R"])
        assert.deepEqual(handleKey(current, key, GEOMETRY), { state: current }, key);
    }
  });

  test("without a report the movement keys do nothing", () => {
    const empty = state({ report: undefined });
    for (const key of ["j", "k", "down", "up", "pagedown", "pageup", "g", "G", "enter", "c", "0"]) {
      assert.deepEqual(handleKey(empty, key, GEOMETRY), { state: empty }, key);
    }
  });

  test("s starts a check and c re-checks the selected row; neither starts while a check runs", () => {
    const started = handleKey(state(), "s", GEOMETRY);
    assert.deepEqual(started.effect, { type: "check" });
    assert.deepEqual(started.state.check, { status: "checking" });
    const recheck = handleKey(state({ selected: "gamma" }), "c", GEOMETRY);
    assert.deepEqual(recheck.effect, { type: "recheck", id: "gamma" });
    assert.deepEqual(recheck.state.check, { status: "checking" });
    const checking = state({ check: { status: "checking" } });
    for (const key of ["s", "c"]) assert.deepEqual(handleKey(checking, key, GEOMETRY), { state: checking }, key);
  });

  test("f opens a specify session on ready rows that fail a recommended check", () => {
    for (const id of ["Lookbook", "nautilus-lookout"]) {
      const result = handleKey(state({ fixAvailable: true, selected: id }), "f", GEOMETRY);
      assert.deepEqual(result.effect, { type: "fix", id }, id);
      assert.equal(result.state.fixRunning, true, id);
    }
  });

  test("f starts nothing on check failed, not checked, and fully ready rows, or while a fix runs", () => {
    for (const id of ["delta", "epsilon", "alpha"]) {
      const current = state({ fixAvailable: true, selected: id });
      assert.deepEqual(handleKey(current, "f", GEOMETRY), { state: current }, id);
    }
    const running = press(state({ fixAvailable: true, selected: "Lookbook" }), "f");
    assert.deepEqual(handleKey(running, "f", GEOMETRY), { state: running });
  });

  test("f starts nothing without a supported bridge, and other keys keep working while a fix runs", () => {
    const unavailable = state({ selected: "Lookbook" });
    assert.deepEqual(handleKey(unavailable, "f", GEOMETRY), { state: unavailable });
    const running = state({ fixAvailable: true, fixRunning: true, selected: "Lookbook" });
    assert.deepEqual(handleKey(running, "s", GEOMETRY).effect, { type: "check" });
    assert.equal(press(running, "j").selected, "nautilus-lookout");
  });

  test("the notice of an unsupported bridge names why the fix key is off and clears on the next key", () => {
    const off = state({ notice: fixOffNotice("version 1.0.0 is outside supported range >=0.1.0 <1.0.0") });
    assert.deepEqual(off.notice, {
      text: "fix key off: bridge version 1.0.0 is outside supported range >=0.1.0 <1.0.0",
      tone: "danger",
    });
    assert.equal(activeNotice(off, Number.MAX_SAFE_INTEGER), off.notice);
    assert.equal(press(off, "j").notice, undefined);
  });

  test("a failed fix run's notice clears on the next key, and an opened one keeps its 5 seconds", () => {
    const failed = state({ notice: fixFailedNotice("no local path") });
    assert.equal(failed.notice?.text, "bridge specify failed: no local path");
    assert.equal(press(failed, "j").notice, undefined);
    const opened = state({ notice: fixOpenedNotice("nautilus-alpha", 1_000) });
    assert.deepEqual(opened.notice, { text: "specify session opened in nautilus-alpha", tone: "info", until: 6_000 });
    assert.deepEqual(press(opened, "j").notice, opened.notice);
    assert.equal(activeNotice(opened, 5_999), opened.notice);
    assert.equal(activeNotice(opened, 6_000), undefined);
  });
});
