// Draws the readiness view: the title row, the overview across the full
// width, the repository list below it, the selected repository's detail on
// the right from 100 columns, and the status bar. Below 100 columns, Enter
// shows the detail alone. The screen's text is built first as surfaces of
// lines, which the keys measure too; the Ink elements then draw those
// surfaces. Ported from the readiness parts of the Bridge viewer's view.ts
// and ui/screens/.

import React from "react";
import { Box } from "ink";
import { CHECK_NAMES, GUIDANCE_LIMITS } from "../readiness/profiles.ts";
import type { CheckKind, ReadinessReport, ReadinessRepository, ReadinessStatus } from "../readiness/readiness-file.ts";
import {
  activeNotice,
  CHECKED_STATUSES,
  checkPassCounts,
  detailOpen,
  filtersActive,
  fixHint,
  isChecked,
  kindCounts,
  layoutFor,
  listTitle,
  OTHER_SECTION_TITLE,
  rowAge,
  readinessAge,
  screenArea,
  selectedId,
  selectedRepository,
  splitLeft,
  STATUS_ORDER,
  visibleRows,
  type Geometry,
  type ViewState,
} from "./model.ts";
import { paint, type Style, type Token, type Tone } from "./ui/palette.ts";
import {
  fillLine,
  h,
  headingText,
  Line,
  pillText,
  selectedRowText,
  stackedBarText,
  statusBarText,
  Surface,
  titleText,
  wrapItems,
  wrapPlain,
} from "./ui/parts.ts";
import { fitText, visibleWidth } from "./ui/text.ts";

export const VIEW_TITLE = "Lookout · agent readiness";

const STATUS_TONE: Record<ReadinessStatus, Tone> = {
  "fully ready": "success",
  ready: "info",
  "not ready": "danger",
  "check failed": "danger",
  "not checked": "neutral",
};

const STATUS_ICON: Record<ReadinessStatus, { icon: string; styles: Style[] }> = {
  "fully ready": { icon: "●", styles: ["success"] },
  ready: { icon: "◐", styles: ["info"] },
  "not ready": { icon: "○", styles: ["danger"] },
  "check failed": { icon: "⚠", styles: ["danger"] },
  "not checked": { icon: "–", styles: ["subtext"] },
};

const TOTAL_KEY: Record<ReadinessStatus, keyof ReadinessReport["totals"]> = {
  "fully ready": "fully_ready",
  ready: "ready",
  "not ready": "not_ready",
  "check failed": "check_failed",
  "not checked": "not_checked",
};

// The mark on the overview pill of a status that the filter shows.
export const FILTER_MARK = "✓ ";

// The list keeps this many content rows before the overview drops its
// per-check lines.
const LIST_MIN_CONTENT = 8;

// A text as one line, without control characters or runs of white space.
function oneLine(text: string): string {
  return text
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function statusLines(state: ViewState, width: number): string[] {
  const checking = state.check.status === "checking";
  const lines = checking
    ? [state.report ? "Checking agent readiness… showing the last result." : "Checking agent readiness…"]
    : state.check.status === "error"
      ? [`Readiness check failed: ${oneLine(state.check.reason)}`]
      : [];
  return lines.flatMap((line) => wrapPlain(line, width));
}

// The overview: the running or failed check, a pill per status with the
// filtered statuses marked, the report's age, a stacked bar of the checked
// statuses, and how many checked repositories pass each check. It always
// covers the whole report. Without perCheck the last part is left out.
function overviewLines(state: ViewState, width: number, perCheck: boolean, now: Date): string[] {
  const report = state.report;
  const status = statusLines(state, width);
  if (!report) {
    if (state.check.status === "checking") return status;
    return [
      ...wrapPlain("No readiness result is stored.", width),
      ...status,
      ...wrapPlain("Press s to start a check.", width),
    ];
  }
  const pills = STATUS_ORDER.map((value) => {
    const mark = state.statusFilter.includes(value) ? FILTER_MARK : "";
    return pillText(`${mark}${value} ${report.totals[TOTAL_KEY[value]]}`, STATUS_TONE[value], state.color);
  });
  const checked = CHECKED_STATUSES.map((value) => ({
    count: report.totals[TOTAL_KEY[value]],
    tone: STATUS_TONE[value],
  }));
  const lines = [
    ...status,
    ...wrapItems("", pills, width, " "),
    ...wrapPlain(`checked ${readinessAge(report.checked_at, now)} ago · ${report.checked_at}`, width),
  ];
  if (checked.some(({ count }) => count > 0)) lines.push(stackedBarText(checked, width, state.color));
  if (perCheck) {
    const counts = checkPassCounts(report);
    for (const [kind, prefix] of [
      ["required", "Required: "],
      ["recommended", "Recommended: "],
    ] as const) {
      const items = counts
        .filter((count) => count.kind === kind)
        .map((count) => `${count.label} ${count.passed}/${count.total}`);
      if (items.length > 0) lines.push(...wrapItems(prefix, items, width));
    }
  }
  return lines;
}

function checkMark(passed: boolean, kind: CheckKind, color: boolean): string {
  if (passed) return paint("●", ["success"], color);
  return paint("○", kind === "required" ? ["danger"] : ["subtext"], color);
}

// One list row: the status icon, the ID shortened to fit, and for a
// checked repository the required marks, a gap, and the recommended marks.
function rowText(repository: ReadinessRepository, width: number, color: boolean): string {
  const { icon, styles } = STATUS_ICON[repository.status];
  const marks = isChecked(repository)
    ? `${repository.checks
        .filter((check) => check.kind === "required")
        .map((check) => checkMark(check.passed, check.kind, color))
        .join("")} ${repository.checks
        .filter((check) => check.kind === "recommended")
        .map((check) => checkMark(check.passed, check.kind, color))
        .join("")}`
    : "";
  const marksWidth = marks ? visibleWidth(marks) + 1 : 0;
  const idWidth = Math.max(1, width - 2 - marksWidth);
  const id = marks ? fitText(repository.id, idWidth) : fitText(repository.id, idWidth).trimEnd();
  return `${paint(icon, styles, color)} ${id}${marks ? ` ${marks}` : ""}`;
}

// A section heading as a strip on the darker surface.
function sectionText(text: string, width: number, color: boolean): string {
  return fillLine(` ${paint(text, ["subtext", "bold"], color)}`, width, "base", color);
}

type DisplayLine = { text: string; id?: string; section?: boolean };

// The list's lines of the given width: a strip per section and one row per
// shown repository, scrolled so the selected row stays in view.
function listLines(state: ViewState, width: number, height: number): string[] {
  const rows = visibleRows(state);
  if (rows.length === 0) return [];
  const selected = selectedId(state);
  // The row keeps the width it had in the Bridge before its screen lost its
  // borders, so its text is the same.
  const rowWidth = Math.max(0, width - 4);
  const body: DisplayLine[] = [];
  let current: string | undefined;
  for (const row of rows) {
    if (row.section !== current) {
      if (current !== undefined) body.push({ text: "" });
      body.push({ text: row.section === "checked" ? "Checked" : OTHER_SECTION_TITLE, section: true });
      current = row.section;
    }
    body.push({ text: rowText(row.repository, rowWidth, state.color), id: row.repository.id });
  }
  const selectedAt = body.findIndex((line) => line.id === selected);
  const start =
    height > 0 && body.length > height && selectedAt >= 0
      ? Math.max(0, Math.min(selectedAt - Math.floor(height / 2), body.length - height))
      : 0;
  return body.slice(start, start + Math.max(0, height)).map((line) => {
    if (line.section) return sectionText(line.text, width, state.color);
    return line.id === undefined ? line.text : selectedRowText(line.text, width, line.id === selected, state.color);
  });
}

// The selected repository's detail: its pill, its own age when it was
// re-checked after the report, its profile and guidance tokens against the
// budget, and its checks with a fix hint under each failed one, or the
// reason it was not checked.
export function detailLines(
  repository: ReadinessRepository | undefined,
  report: ReadinessReport | undefined,
  width: number,
  color: boolean,
  now = new Date(),
): string[] {
  if (!repository) return [];
  const lines = [pillText(repository.status, STATUS_TONE[repository.status], color)];
  const age = report ? rowAge(repository, report, now) : undefined;
  if (age !== undefined) lines.push(...wrapPlain(`checked ${age} ago · ${repository.checked_at}`, width));
  lines.push(...wrapItems("", [`Profile ${repository.profile}`, guidanceText(repository)], width));
  if (!isChecked(repository)) {
    lines.push("", ...wrapPlain(oneLine(repository.reason ?? "The report gives no reason."), width));
    return lines;
  }
  const counts = kindCounts(repository);
  lines.push(
    ...wrapItems(
      "",
      [
        `Required ${counts.required.passed}/${counts.required.total}`,
        `Recommended ${counts.recommended.passed}/${counts.recommended.total}`,
      ],
      width,
    ),
  );
  for (const [kind, heading] of [
    ["required", "Required"],
    ["recommended", "Recommended"],
  ] as const) {
    lines.push("", paint(heading, ["bold"], color));
    for (const check of repository.checks.filter((item) => item.kind === kind)) {
      const mark = check.passed ? paint("✓", ["success"], color) : paint("✗", ["danger"], color);
      lines.push(...wrapItems(`${mark} `, [check.name], width));
      const hint = check.passed ? undefined : fixHint(check.name);
      if (hint)
        lines.push(...wrapPlain(hint, Math.max(1, width - 4)).map((line) => paint(`    ${line}`, ["subtext"], color)));
    }
  }
  const applied = new Set<string>(repository.checks.map((check) => check.name));
  const absent = CHECK_NAMES.filter((name) => !applied.has(name));
  if (absent.length > 0) {
    lines.push("", paint(`Not in profile ${repository.profile}`, ["bold"], color));
    for (const name of absent) lines.push(...wrapItems(`${paint("–", ["subtext"], color)} `, [name], width));
  }
  return lines;
}

// The guidance tokens against the profile's budget and ceiling, such as
// `Guidance 2400/3000 tokens (ceiling 6000)`.
export function guidanceText(repository: Pick<ReadinessRepository, "profile" | "guidance_tokens">): string {
  const { budget, ceiling } = GUIDANCE_LIMITS[repository.profile];
  if (repository.guidance_tokens === null) return `Guidance –/${budget} tokens`;
  return `Guidance ${repository.guidance_tokens}/${budget} tokens (ceiling ${ceiling})`;
}

// A filled area of the screen: its lines, size, tone, and the columns of
// padding on each side. Lines that fill themselves use no padding.
export type SurfaceView = { lines: string[]; width: number; height: number; tone: Token; padding: number };

// The screen's surfaces, side by side in a row or stacked in a column.
export type LayoutView =
  SurfaceView | { direction: "row" | "column"; width: number; height: number; children: LayoutView[] };

// The readiness view: the overview above the list, with the detail beside
// the list from 100 columns; or, below 100 columns, the detail alone once
// Enter opened it. An area that is not shown has no size.
export type ReadinessView = {
  detailOpen: boolean;
  overview: SurfaceView;
  list: SurfaceView;
  detail: SurfaceView;
  body: LayoutView;
  help: string;
};

// The keys of the list and the detail; FIX_HELP follows the check keys only
// when the fix key works.
const CHECK_HELP = "s check · c re-check";
const FIX_HELP = " · f fix";
const listHelp = (single: boolean, fix: string) =>
  `↑↓ j/k select · ${single ? "Enter detail · " : ""}${CHECK_HELP}${fix} · 1-5 0 status · / filter`;
const detailHelp = (fix: string) => `↑↓ j/k scroll · ${CHECK_HELP}${fix}`;
const EDITING_HELP = "type an ID · Backspace delete · Enter keep";

const NO_SURFACE: SurfaceView = { lines: [], width: 0, height: 0, tone: "base", padding: 0 };

// The status bar: the check state, the running fix run, and the keys on the
// left, the action that leaves, and a pill per active filter at the right
// end. A fix run's notice takes the whole bar while it shows, so a narrow
// screen still shows the space or the reason.
function statusBar(state: ViewState, keys: string, action: string, now: Date): string {
  const checking = state.check.status === "checking" ? "checking… · " : "";
  const notice = state.fixRunning ? undefined : activeNotice(state, now.getTime());
  if (notice) {
    const text = fitText(`${checking}${oneLine(notice.text)}`, state.width).trimEnd();
    return fillLine(paint(text, [notice.tone], state.color), state.width, "surface1", state.color);
  }
  const left = `${checking}${state.fixRunning ? "opening specify session… · " : ""}${keys}`;
  const pills = [
    ...(state.statusFilter.length > 0
      ? [pillText(`status: ${state.statusFilter.join(", ")}`, "info", state.color)]
      : []),
    ...(state.textFilter ? [pillText(`id: ${state.textFilter}`, "info", state.color)] : []),
  ];
  return statusBarText({ keys: left, action, pills, width: state.width, color: state.color });
}

export function readinessView(state: ViewState, now = new Date()): ReadinessView {
  const { width, height: area } = screenArea(state);
  const fix = state.fixAvailable ? FIX_HELP : "";
  const inner = Math.max(1, width - 2);
  const repository = selectedRepository(state);
  if (detailOpen(state)) {
    const lines = detailLines(repository, state.report, inner, state.color, now);
    const contentHeight = Math.max(0, area - 1);
    const start = Math.min(state.detailScroll, Math.max(0, lines.length - contentHeight));
    const heading = headingText(repository?.id ?? "Repository", "only", state.color);
    const detail: SurfaceView = {
      lines: [heading, ...lines.slice(start, start + contentHeight)],
      width,
      height: area,
      tone: "base",
      padding: 1,
    };
    return {
      detailOpen: true,
      overview: NO_SURFACE,
      list: NO_SURFACE,
      detail,
      body: detail,
      help: statusBar(state, detailHelp(fix), "Esc/q list", now),
    };
  }
  const split = layoutFor(state.width) === "split";
  let overview = overviewLines(state, inner, true, now);
  if (area - (overview.length + 1) < LIST_MIN_CONTENT + 1) overview = overviewLines(state, inner, false, now);
  const overviewHeight = Math.min(area, overview.length + 1);
  const rest = Math.max(0, area - overviewHeight);
  const left = split ? splitLeft(state.width) : width;
  const overviewSurface: SurfaceView = {
    lines: [headingText("Agent readiness", "only", state.color), ...overview],
    width,
    height: overviewHeight,
    tone: "surface1",
    padding: 1,
  };
  const listHeading = fillLine(
    ` ${headingText(listTitle(state), split ? "focused" : "only", state.color)}`,
    left,
    "surface0",
    state.color,
  );
  const list: SurfaceView = {
    lines: [listHeading, ...listLines(state, left, Math.max(0, rest - 1))],
    width: left,
    height: rest,
    tone: "surface0",
    padding: 0,
  };
  const detail: SurfaceView = split
    ? {
        lines: [
          headingText(repository?.id ?? "Repository", "unfocused", state.color),
          ...detailLines(repository, state.report, Math.max(1, width - left - 2), state.color, now),
        ],
        width: width - left,
        height: rest,
        tone: "base",
        padding: 1,
      }
    : NO_SURFACE;
  const help = state.textEditing
    ? statusBar(state, EDITING_HELP, "Esc clear", now)
    : statusBar(state, listHelp(!split, fix), filtersActive(state) ? "Esc clear · q quit" : "q quit", now);
  return {
    detailOpen: false,
    overview: overviewSurface,
    list,
    detail,
    body: {
      direction: "column",
      width,
      height: area,
      children: [overviewSurface, { direction: "row", width, height: rest, children: split ? [list, detail] : [list] }],
    },
    help,
  };
}

// What the keys need from the screen: the rows the list shows at once below
// its heading, and how far the full-screen detail scrolls.
export function geometry(state: ViewState, now = new Date()): Geometry {
  const { width, height } = screenArea(state);
  const lines = detailLines(selectedRepository(state), state.report, Math.max(1, width - 2), state.color, now);
  const listView = readinessView({ ...state, detail: false }, now).list;
  return {
    listPage: Math.max(1, listView.height - 1),
    detailMaxScroll: Math.max(0, lines.length - Math.max(0, height - 1)),
  };
}

export function Layout({ view, color }: { view: LayoutView; color: boolean }): React.ReactElement {
  if ("lines" in view) return h(Surface, { ...view, color });
  return h(
    Box,
    { flexDirection: view.direction, width: Math.max(0, view.width), height: Math.max(0, view.height), flexShrink: 0 },
    ...view.children.map((child, index) => h(Layout, { key: index, view: child, color })),
  );
}

// The whole screen: the title row, the surfaces, and the status bar.
export function ReadinessScreen({ state, now }: { state: ViewState; now?: Date }): React.ReactElement {
  const view = readinessView(state, now);
  return h(
    Box,
    { flexDirection: "column", width: Math.max(0, state.width), height: Math.max(1, state.height), overflow: "hidden" },
    h(Line, { text: titleText(VIEW_TITLE, state.width, state.color), width: state.width }),
    h(Layout, { view: view.body, color: state.color }),
    h(Line, { text: view.help, width: state.width }),
  );
}

type BoundaryProps = { onError: (error: unknown) => void; children?: React.ReactNode };

// Catches an error thrown while the screen is drawn, so the view can stop
// its check child and restore the terminal before it reports the error.
class DrawErrorBoundary extends React.Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    this.props.onError(error);
  }

  override render(): React.ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export type ViewAppProps = { state: ViewState; onError: (error: unknown) => void };

export function ViewApp({ state, onError }: ViewAppProps): React.ReactElement {
  return h(DrawErrorBoundary, { onError }, h(ReadinessScreen, { state }));
}
