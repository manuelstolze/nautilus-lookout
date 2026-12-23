// The readiness view's model: the check labels and fix hints, the list's rows
// in their two sections, the status and text filters, the selection by
// repository ID, the layout choice, the row age, and the keys. Pure functions
// only, without Ink; draw.ts builds the screen from them. Ported from the
// Bridge viewer's readiness-screen.ts and the readiness parts of its view.ts.

import { CHECK_MATRIX, CHECK_NAMES } from "../readiness/profiles.ts";
import {
  type CheckKind,
  type ReadinessReport,
  type ReadinessRepository,
  type ReadinessStatus,
} from "../readiness/readiness-file.ts";

// The fix hints live in one table that `lookout suggest` shares.
export { FIX_HINTS, fixHint } from "../readiness/hints.ts";
import type { CheckName } from "../readiness/hints.ts";

// The short label of each check, for the overview's pass counts.
export const CHECK_LABELS: Readonly<Record<CheckName, string>> = {
  readme: "README",
  contributing: "CONTRIBUTING",
  guidance: "AGENTS/CLAUDE",
  glossary: "GLOSSARY",
  "verify-command": "verify",
  "guidance-ceiling": "ceiling",
  links: "links",
  adr: "ADRs",
  skills: "skills",
  "guidance-index": "index",
  "guidance-budget": "budget",
};

function known(name: string): name is CheckName {
  return Object.hasOwn(CHECK_LABELS, name);
}

// A check's short label; an unknown check keeps its name.
export function checkLabel(name: string): string {
  return known(name) ? CHECK_LABELS[name] : name;
}

// The statuses in the overview's pill order, which is also the order of the
// status filter keys 1 to 5.
export const STATUS_ORDER: readonly ReadinessStatus[] = [
  "fully ready",
  "ready",
  "not ready",
  "check failed",
  "not checked",
];

// The statuses of a checked repository, in the stacked bar's order.
export const CHECKED_STATUSES: readonly ReadinessStatus[] = ["fully ready", "ready", "not ready"];

export function isChecked(repository: Pick<ReadinessRepository, "status">): boolean {
  return CHECKED_STATUSES.includes(repository.status);
}

export type ReadinessSection = "checked" | "other";
export type ReadinessRow = { section: ReadinessSection; repository: ReadinessRepository };

export const OTHER_SECTION_TITLE = "Not checked or failed";

// The rank of each status in the list: checked repositories first, worst
// first, then those that failed or were not checked.
const LIST_RANK: Record<ReadinessStatus, number> = {
  "not ready": 0,
  ready: 1,
  "fully ready": 2,
  "check failed": 3,
  "not checked": 4,
};

// The list's rows in order, each with its section. No report gives no rows.
export function readinessRows(report: ReadinessReport | undefined): ReadinessRow[] {
  if (!report) return [];
  return [...report.repositories]
    .sort((left, right) => LIST_RANK[left.status] - LIST_RANK[right.status] || left.id.localeCompare(right.id))
    .map((repository) => ({ section: isChecked(repository) ? "checked" : "other", repository }));
}

export type CheckPassCount = { name: string; label: string; kind: CheckKind; passed: number; total: number };

// How many checked repositories pass each check, in report order. A check is
// listed with its kind in the strictest profile, `code`; the total counts the
// checked repositories whose profile applies the check.
export function checkPassCounts(report: ReadinessReport | undefined): CheckPassCount[] {
  if (!report) return [];
  const checked = report.repositories.filter(isChecked);
  const counts = new Map<string, CheckPassCount>();
  for (const name of CHECK_NAMES) {
    const kind = CHECK_MATRIX[name].code ?? "recommended";
    counts.set(name, { name, label: checkLabel(name), kind, passed: 0, total: 0 });
  }
  for (const repository of checked) {
    for (const check of repository.checks) {
      const count = counts.get(check.name);
      if (!count) continue;
      count.total += 1;
      if (check.passed) count.passed += 1;
    }
  }
  return [...counts.values()].filter((count) => count.total > 0);
}

export type KindCount = { passed: number; total: number };

// A repository's passed and total checks of each kind.
export function kindCounts(repository: Pick<ReadinessRepository, "checks">): Record<CheckKind, KindCount> {
  const result: Record<CheckKind, KindCount> = {
    required: { passed: 0, total: 0 },
    recommended: { passed: 0, total: 0 },
  };
  for (const check of repository.checks) {
    result[check.kind].total += 1;
    if (check.passed) result[check.kind].passed += 1;
  }
  return result;
}

// How long ago a time was: under a minute, minutes, hours, or days.
export function readinessAge(checkedAt: string, now = new Date()): string {
  const elapsed = Math.max(0, now.getTime() - Date.parse(checkedAt));
  if (elapsed < 60_000) return "<1m";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h`;
  return `${Math.floor(elapsed / 86_400_000)}d`;
}

// A row's own age, only when it was checked at another time than the report,
// as after `lookout check <id>`.
export function rowAge(
  repository: Pick<ReadinessRepository, "checked_at">,
  report: Pick<ReadinessReport, "checked_at">,
  now = new Date(),
): string | undefined {
  if (Date.parse(repository.checked_at) === Date.parse(report.checked_at)) return undefined;
  return readinessAge(repository.checked_at, now);
}

// The layout: the list and the detail side by side from 100 columns, and
// below that the list alone, with Enter for a full-screen detail.
export type ViewLayout = "split" | "single";
export const SPLIT_MIN_WIDTH = 100;
const LEFT_MIN_WIDTH = 44;
// The title row takes the first row of the screen.
export const TITLE_ROWS = 1;
// The status bar takes the last row.
const FOOTER_ROWS = 1;

export function layoutFor(width: number): ViewLayout {
  return width >= SPLIT_MIN_WIDTH ? "split" : "single";
}

// The width of the split layout's left column: a third of the width and at
// least 44 columns.
export function splitLeft(width: number): number {
  const screenWidth = Math.max(0, width);
  return Math.min(screenWidth, Math.max(LEFT_MIN_WIDTH, Math.floor(screenWidth / 3)));
}

// The size of the area between the title row and the status bar.
export function screenArea(state: Pick<ViewState, "width" | "height">): { width: number; height: number } {
  return { width: Math.max(0, state.width), height: Math.max(0, Math.max(1, state.height) - FOOTER_ROWS - TITLE_ROWS) };
}

// The check that the view runs as a child: none, running, or failed with
// its last error line.
export type CheckState = { status: "idle" | "checking" } | { status: "error"; reason: string };

// A notice in the status bar about the fix key or a fix run: until a time in
// milliseconds, or, without one, until the next key.
export type Notice = { text: string; tone: "info" | "danger"; until?: number };

// How long the notice of an opened specify session stays.
export const FIX_NOTICE_MS = 5_000;

export function fixOpenedNotice(space: string, now: number): Notice {
  return { text: `specify session opened in ${space}`, tone: "info", until: now + FIX_NOTICE_MS };
}

export function fixFailedNotice(reason: string): Notice {
  return { text: `bridge specify failed: ${reason}`, tone: "danger" };
}

// Why the fix key is off with an installed Bridge that is not supported.
export function fixOffNotice(reason: string): Notice {
  return { text: `fix key off: bridge ${reason}`, tone: "danger" };
}

// The notice the status bar shows at a time: none once its time is over.
export function activeNotice(state: Pick<ViewState, "notice">, now: number): Notice | undefined {
  const notice = state.notice;
  return notice && (notice.until === undefined || now < notice.until) ? notice : undefined;
}

export type ViewState = {
  report: ReadinessReport | undefined;
  // The selected repository's ID, kept across refreshes and filters.
  selected: string | null;
  // Whether the single layout shows the selected repository's detail.
  detail: boolean;
  detailScroll: number;
  // The selected statuses, in STATUS_ORDER; none shows every status.
  statusFilter: ReadinessStatus[];
  // A case-insensitive part of the repository ID; empty shows every ID.
  textFilter: string;
  textEditing: boolean;
  check: CheckState;
  // Whether a supported `bridge` was found when the view started, so the
  // fix key works and the status bar lists it.
  fixAvailable: boolean;
  // Whether a `bridge specify` child runs; another f waits for it to end.
  fixRunning: boolean;
  // The notice about the fix key or a fix run in the status bar.
  notice: Notice | undefined;
  width: number;
  height: number;
  color: boolean;
};

export function initialState(
  options: Pick<ViewState, "report" | "width" | "height" | "color"> & Partial<ViewState>,
): ViewState {
  return {
    selected: null,
    detail: false,
    detailScroll: 0,
    statusFilter: [],
    textFilter: "",
    textEditing: false,
    check: { status: "idle" },
    fixAvailable: false,
    fixRunning: false,
    notice: undefined,
    ...options,
  };
}

// Whether a status or text filter is active, or the text filter is being typed.
export function filtersActive(state: Pick<ViewState, "statusFilter" | "textFilter" | "textEditing">): boolean {
  return state.statusFilter.length > 0 || state.textFilter !== "" || state.textEditing;
}

// The list's rows after the filters: the model's order, then only the
// selected statuses and the IDs that contain the text, in any case.
export function visibleRows(state: Pick<ViewState, "report" | "statusFilter" | "textFilter">): ReadinessRow[] {
  const text = state.textFilter.toLocaleLowerCase();
  return readinessRows(state.report).filter(
    ({ repository }) =>
      (state.statusFilter.length === 0 || state.statusFilter.includes(repository.status)) &&
      (text === "" || repository.id.toLocaleLowerCase().includes(text)),
  );
}

// The list heading: the number of rows, as `<shown> of <total>` while a
// filter is active, and the text filter while it is set or typed.
export function listTitle(state: Pick<ViewState, "report" | "statusFilter" | "textFilter" | "textEditing">): string {
  const total = state.report?.repositories.length ?? 0;
  const count = filtersActive(state) ? `${visibleRows(state).length} of ${total}` : String(total);
  const text = state.textFilter || state.textEditing ? ` /${state.textFilter}${state.textEditing ? "▌" : ""}` : "";
  return `Repositories (${count})${text}`;
}

// The selected repository ID: the stored one while the list shows it,
// otherwise the first row.
export function selectedId(
  state: Pick<ViewState, "report" | "selected" | "statusFilter" | "textFilter">,
): string | null {
  const rows = visibleRows(state);
  return rows.some((row) => row.repository.id === state.selected) ? state.selected : (rows[0]?.repository.id ?? null);
}

export function selectedRepository(
  state: Pick<ViewState, "report" | "selected" | "statusFilter" | "textFilter">,
): ReadinessRepository | undefined {
  const id = selectedId(state);
  return state.report?.repositories.find((repository) => repository.id === id);
}

// Keeps the stored ID while the report has it, even when a filter hides it,
// or selects the first row when the report no longer has it. A new selection
// scrolls the detail to the top.
export function applyRefresh(state: ViewState, report: ReadinessReport | undefined): ViewState {
  const next = { ...state, report };
  const kept = report?.repositories.some((repository) => repository.id === state.selected) ?? false;
  const selected = kept ? state.selected : selectedId(next);
  return {
    ...next,
    selected,
    detailScroll: selectedId({ ...next, selected }) === selectedId(state) ? state.detailScroll : 0,
  };
}

// Scrolls the detail no further than its last page.
export function clampDetailScroll(state: ViewState, maxScroll: number): ViewState {
  const detailScroll = Math.max(0, Math.min(state.detailScroll, maxScroll));
  return detailScroll === state.detailScroll ? state : { ...state, detailScroll };
}

// Whether the single layout's full-screen detail is open.
export function detailOpen(state: Pick<ViewState, "detail" | "width">): boolean {
  return state.detail && layoutFor(state.width) === "single";
}

export type ViewEffect =
  { type: "quit" } | { type: "check" } | { type: "recheck"; id: string } | { type: "fix"; id: string };

export type KeyResult = { state: ViewState; effect?: ViewEffect };

// What the keys need from the drawn screen: the rows the list shows at once,
// for PgUp and PgDn, and how far the detail scrolls. draw.ts measures them.
export type Geometry = { listPage: number; detailMaxScroll: number };

// Keys 1 to 5 toggle a status in the filter, in STATUS_ORDER.
export const STATUS_KEYS: Readonly<Record<string, ReadinessStatus>> = {
  "1": "fully ready",
  "2": "ready",
  "3": "not ready",
  "4": "check failed",
  "5": "not checked",
};

// Applies a filter change, scrolling the detail to the top when the selected
// row changes.
function refilter(before: ViewState, next: ViewState): ViewState {
  return selectedId(next) === selectedId(before) ? next : { ...next, detailScroll: 0 };
}

function toggleStatus(state: ViewState, status: ReadinessStatus): ViewState {
  const chosen = state.statusFilter.includes(status)
    ? state.statusFilter.filter((value) => value !== status)
    : [...state.statusFilter, status];
  return refilter(state, { ...state, statusFilter: STATUS_ORDER.filter((value) => chosen.includes(value)) });
}

// Moves the selection to the row at index, kept within the shown rows.
function selectRow(state: ViewState, index: (current: number, count: number) => number): ViewState {
  const rows = visibleRows(state);
  if (rows.length === 0) return state;
  const current = Math.max(
    0,
    rows.findIndex((row) => row.repository.id === selectedId(state)),
  );
  const next = Math.max(0, Math.min(rows.length - 1, index(current, rows.length)));
  return { ...state, selected: rows[next].repository.id, detailScroll: 0 };
}

function isEscape(key: string): boolean {
  return key.toLocaleLowerCase() === "escape" || key === "\u001b";
}

function isEnter(key: string): boolean {
  const lower = key.toLocaleLowerCase();
  return lower === "enter" || lower === "return";
}

// Typing the text filter: Enter keeps it, Esc clears it, and Backspace takes
// the last character back. Other keys are typed into the filter.
function textFilterKey(state: ViewState, key: string): KeyResult {
  if (isEnter(key)) return { state: { ...state, textEditing: false } };
  if (isEscape(key)) return { state: refilter(state, { ...state, textFilter: "", textEditing: false }) };
  if (key.toLocaleLowerCase() === "backspace" || key === "\u007f" || key === "\b") {
    return { state: refilter(state, { ...state, textFilter: Array.from(state.textFilter).slice(0, -1).join("") }) };
  }
  if (Array.from(key).length === 1 && key >= " ")
    return { state: refilter(state, { ...state, textFilter: state.textFilter + key }) };
  return { state };
}

// s and c start a check unless one runs; c needs a selected row.
function checkKey(state: ViewState, key: string): KeyResult | undefined {
  const lower = key.toLocaleLowerCase();
  if (lower !== "s" && lower !== "c") return undefined;
  if (state.check.status === "checking") return { state };
  if (lower === "s") return { state: { ...state, check: { status: "checking" } }, effect: { type: "check" } };
  const id = selectedId(state);
  if (!id) return { state };
  return { state: { ...state, selected: id, check: { status: "checking" } }, effect: { type: "recheck", id } };
}

// Whether f may open a specify session for a repository: it was checked and
// fails at least one check, required or recommended.
export function canFix(repository: Pick<ReadinessRepository, "status" | "passed" | "total"> | undefined): boolean {
  return repository !== undefined && isChecked(repository) && repository.passed < repository.total;
}

// f asks the Bridge to open a specify session for the selected repository,
// when the Bridge is available, no fix run is active, and the row can be fixed.
function fixKey(state: ViewState, key: string): KeyResult | undefined {
  if (key.toLocaleLowerCase() !== "f") return undefined;
  if (!state.fixAvailable || state.fixRunning) return { state };
  const repository = selectedRepository(state);
  if (!repository || !canFix(repository)) return { state };
  return { state: { ...state, selected: repository.id, fixRunning: true }, effect: { type: "fix", id: repository.id } };
}

export function handleKey(current: ViewState, key: string, geometry: Geometry): KeyResult {
  if (key === "ctrl-c") return { state: current, effect: { type: "quit" } };
  // The next key clears a notice that has no time of its own.
  const state = current.notice && current.notice.until === undefined ? { ...current, notice: undefined } : current;
  if (state.textEditing) return textFilterKey(state, key);
  const check = checkKey(state, key) ?? fixKey(state, key);
  if (check) return check;
  const lower = key.toLocaleLowerCase();
  if (detailOpen(state)) {
    // Esc and q leave the single layout's detail screen.
    if (isEscape(key) || lower === "q") return { state: { ...state, detail: false, detailScroll: 0 } };
    const scroll = (value: number) => ({
      state: { ...state, detailScroll: Math.max(0, Math.min(geometry.detailMaxScroll, value)) },
    });
    const page = Math.max(1, screenArea(state).height - 1);
    if (lower === "up" || lower === "k") return scroll(state.detailScroll - 1);
    if (lower === "down" || lower === "j") return scroll(state.detailScroll + 1);
    if (lower === "pageup" || lower === "pgup") return scroll(state.detailScroll - page);
    if (lower === "pagedown" || lower === "pgdn") return scroll(state.detailScroll + page);
    if (key === "g") return scroll(0);
    if (key === "G") return scroll(geometry.detailMaxScroll);
    return { state };
  }
  if (lower === "q") return { state, effect: { type: "quit" } };
  // Esc clears the text filter, then the status filter, then quits.
  if (isEscape(key)) {
    if (state.textFilter) return { state: refilter(state, { ...state, textFilter: "" }) };
    if (state.statusFilter.length > 0) return { state: refilter(state, { ...state, statusFilter: [] }) };
    return { state, effect: { type: "quit" } };
  }
  if (key === "/") return { state: { ...state, textEditing: true } };
  if (Object.hasOwn(STATUS_KEYS, key)) return { state: toggleStatus(state, STATUS_KEYS[key]) };
  if (key === "0")
    return state.statusFilter.length > 0 ? { state: refilter(state, { ...state, statusFilter: [] }) } : { state };
  if (isEnter(key)) {
    const id = selectedId(state);
    if (layoutFor(state.width) !== "single" || !id) return { state };
    return { state: { ...state, selected: id, detail: true, detailScroll: 0 } };
  }
  const page = Math.max(1, geometry.listPage);
  if (lower === "up" || lower === "k") return { state: selectRow(state, (current) => current - 1) };
  if (lower === "down" || lower === "j") return { state: selectRow(state, (current) => current + 1) };
  if (lower === "pageup" || lower === "pgup") return { state: selectRow(state, (current) => current - page) };
  if (lower === "pagedown" || lower === "pgdn") return { state: selectRow(state, (current) => current + page) };
  if (key === "g") return { state: selectRow(state, () => 0) };
  if (key === "G") return { state: selectRow(state, (_current, count) => count - 1) };
  return { state };
}

export type TerminalKey = { name?: string; ctrl?: boolean; shift?: boolean };

// The key name the model reads for a key from the terminal.
export function terminalKey(text: string | undefined, key: TerminalKey): string {
  if (key.ctrl && key.name === "c") return "ctrl-c";
  const name = key.name ?? "";
  switch (name) {
    case "up":
    case "down":
    case "pageup":
    case "pagedown":
    case "escape":
    case "return":
    case "backspace":
      return name === "return" ? "enter" : name;
    default:
      return text || name;
  }
}
