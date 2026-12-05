// The text of the view's shared parts: fills, strips, pills, headings, the
// selected row, the stacked bar, and the status bar. Each is a pure function
// of its props and a colour flag, with a form without colour for NO_COLOR.
// The view measures and builds its screen with them without loading Ink;
// ui/parts.ts draws them. Copied from the Bridge viewer's ui/style.ts, with
// only the parts the readiness screen uses.

import { paint, sgr, type Token, type Tone } from "./palette.ts";
import { fitText, RESET, visibleWidth } from "./text.ts";

// A line cut or padded to the width on a filled background. Styled parts
// inside keep their own colours, and the fill returns after each of them.
export function fillLine(text: string, width: number, tone: Token, color: boolean, foreground: Token = "text"): string {
  const fitted = fitText(text, width);
  if (!color || width <= 0) return fitted;
  const open = sgr(`bg:${tone}`, foreground);
  return `${open}${fitted.replaceAll(RESET, `${RESET}${open}`)}${RESET}`;
}

// The text colour on each pill tone, chosen to read on the fill.
const PILL_TEXT: Record<Tone, Token> = {
  accent: "base",
  success: "base",
  warning: "base",
  danger: "text",
  info: "base",
  neutral: "text",
};

// A short label on a filled tone, or the label in brackets without colour.
// Both forms are the label's width plus two.
export function pillText(label: string, tone: Tone, color: boolean): string {
  return color ? paint(` ${label} `, [`bg:${tone}`, PILL_TEXT[tone], "bold"], true) : `[${label}]`;
}

export type Focus = "focused" | "unfocused" | "only";

// A heading in the accent colour and bold when its side has focus or is the
// only one, and dim when the other side has focus. Without colour a focused
// side's heading starts with a star.
export function headingText(text: string, focus: Focus, color: boolean): string {
  if (!color) return focus === "focused" ? `* ${text}` : text;
  return focus === "unfocused" ? paint(text, ["subtext"], true) : paint(text, ["accent", "bold"], true);
}

// A one-row strip on a fill: the left text, and the right text at the end.
// The left text is cut first.
export function stripText(left: string, right: string, width: number, tone: Token, color: boolean): string {
  const room = Math.max(0, width - visibleWidth(right) - (right ? 1 : 0));
  const leftText = visibleWidth(left) > room ? fitText(left, room) : left;
  const gap = Math.max(right ? 1 : 0, width - visibleWidth(leftText) - visibleWidth(right));
  return fillLine(`${leftText}${" ".repeat(gap)}${right}`, width, tone, color);
}

// The title row: the title as a block in the accent colour on a filled strip
// with colour, and the plain title without.
export function titleText(title: string, width: number, color: boolean): string {
  return color ? fillLine(pillText(title, "accent", true), width, "base", true) : fitText(title, width).trimEnd();
}

// A row of a list. With colour the selected row is on the lighter surface
// with an accent bar at its left edge; without colour it starts with "> ".
// Every row keeps two columns for the bar or pointer.
export function selectedRowText(text: string, width: number, selected: boolean, color: boolean): string {
  if (!color) return fitText(`${selected ? "> " : "  "}${text}`, width);
  if (!selected) return fitText(`  ${text}`, width);
  return fillLine(`${paint("▌", ["accent"], true)} ${text}`, width, "surface2", true);
}

export type BarPart = { count: number; tone: Tone };

// The shades that tell the parts apart without colour, in part order.
export const BAR_SHADES = ["█", "▓", "░"] as const;

// Splits the width between the parts by their counts. Every part above zero
// gets at least one cell while the width allows; when it does not, the
// largest parts get the cells.
export function barCells(counts: number[], width: number): number[] {
  const cells = counts.map(() => 0);
  const total = counts.reduce((sum, count) => sum + Math.max(0, count), 0);
  const room = Math.max(0, Math.floor(width));
  const shown = counts.map((count, index) => ({ count: Math.max(0, count), index })).filter(({ count }) => count > 0);
  if (total === 0 || room === 0) return cells;
  if (room < shown.length) {
    const largest = [...shown]
      .sort((left, right) => right.count - left.count || left.index - right.index)
      .slice(0, room);
    for (const { index } of largest) cells[index] = 1;
    return cells;
  }
  for (const { index } of shown) cells[index] = 1;
  const rest = room - shown.length;
  const shares = shown.map(({ count, index }) => ({ index, exact: (count / total) * rest }));
  for (const share of shares) cells[share.index] += Math.floor(share.exact);
  let left = rest - shares.reduce((sum, share) => sum + Math.floor(share.exact), 0);
  const byRemainder = [...shares].sort((a, b) => (b.exact % 1) - (a.exact % 1) || a.index - b.index);
  for (const share of byRemainder) {
    if (left <= 0) break;
    cells[share.index] += 1;
    left -= 1;
  }
  return cells;
}

// A bar of the given width with one run of cells per part. With colour each
// run is a block in its tone; without colour the runs use different shades.
export function stackedBarText(parts: BarPart[], width: number, color: boolean): string {
  const cells = barCells(
    parts.map(({ count }) => count),
    width,
  );
  const used = cells.reduce((sum, count) => sum + count, 0);
  const runs = parts.map((part, index) => {
    if (cells[index] === 0) return "";
    if (!color) return BAR_SHADES[index % BAR_SHADES.length].repeat(cells[index]);
    return paint("█".repeat(cells[index]), [part.tone], true);
  });
  return `${runs.join("")}${" ".repeat(Math.max(0, Math.floor(width) - used))}`;
}

// Puts items on lines of at most width columns, separated by separator.
// Lines after the first are indented by the prefix's width.
export function wrapItems(prefix: string, items: string[], width: number, separator = " · "): string[] {
  const indent = " ".repeat(visibleWidth(prefix));
  const lines: string[] = [];
  let line = prefix;
  let empty = true;
  for (const item of items) {
    const candidate = empty ? `${line}${item}` : `${line}${separator}${item}`;
    if (!empty && visibleWidth(candidate) > width) {
      lines.push(line);
      line = `${indent}${item}`;
    } else {
      line = candidate;
    }
    empty = false;
  }
  lines.push(line);
  return lines;
}

// Cuts a plain text into lines of at most width code points.
export function wrapPlain(text: string, width: number): string[] {
  const characters = Array.from(text);
  const safeWidth = Math.max(1, width);
  if (characters.length === 0) return [""];
  const result: string[] = [];
  for (let offset = 0; offset < characters.length; offset += safeWidth) {
    result.push(characters.slice(offset, offset + safeWidth).join(""));
  }
  return result;
}

export type StatusBarProps = {
  // The keys of the current screen, cut first.
  keys: string;
  // The key that leaves the screen, kept while the width allows.
  action: string;
  // The pills at the right end, such as the active filters, kept longest.
  pills?: string[];
  width: number;
  color: boolean;
};

// The status bar: the keys and the action on the left, then the pills at
// the right end, on a surface fill.
export function statusBarText({ keys, action, pills = [], width, color }: StatusBarProps): string {
  const right = pills.join(" ");
  const fill = (text: string) => fillLine(text, width, "surface1", color);
  const minimum = right ? `${action} ${right}` : action;
  if (width < visibleWidth(minimum)) return fill(right || action);
  const room = width - visibleWidth(minimum) - 3;
  const prefix = room > 0 ? fitText(keys, room).trimEnd() : "";
  const left = prefix ? `${prefix} · ${action}` : action;
  return fill(
    `${left}${" ".repeat(Math.max(right ? 1 : 0, width - visibleWidth(left) - visibleWidth(right)))}${right}`,
  );
}
