// The view's shared Ink parts: a surface, a strip, a pill, a selected row, a
// stacked bar, and single lines such as the title and the status bar. Each
// takes only props and a colour flag, has a form without colour for NO_COLOR,
// and knows nothing about readiness. Their text comes from ui/style.ts with
// the palette's SGR codes in it, so Ink measures and clips them but adds none.
//
// Ink components are written with React.createElement, because Node runs the
// Lookout's TypeScript without JSX or a build step (ADR 0003).

import React from "react";
import { Box, Text } from "ink";
import { type Token, type Tone } from "./palette.ts";
import {
  fillLine,
  pillText,
  selectedRowText,
  stackedBarText,
  statusBarText,
  stripText,
  type BarPart,
  type StatusBarProps,
} from "./style.ts";
import { fitText } from "./text.ts";

export * from "./style.ts";

export const h = React.createElement;

// One row of text that Ink cuts at the width instead of wrapping it.
function Row({ text }: { text: string }): React.ReactElement {
  return h(Text, { wrap: "truncate-end" }, text);
}

// Rows of a fixed size, one line each.
function Rows({ lines, width, height }: { lines: string[]; width: number; height: number }): React.ReactElement {
  return h(
    Box,
    {
      flexDirection: "column",
      width: Math.max(0, width),
      height: Math.max(0, height),
      flexShrink: 0,
      overflow: "hidden",
    },
    ...lines.slice(0, Math.max(0, height)).map((line, index) => h(Row, { key: index, text: line })),
  );
}

export type SurfaceProps = {
  lines: string[];
  width: number;
  height: number;
  tone: Token;
  color: boolean;
  padding?: number;
};

// The lines of a surface: each line after the padding, filled across the
// width, and filled empty rows below them to the height.
export function surfaceLines({ lines, width, height, tone, color, padding = 1 }: SurfaceProps): string[] {
  const safeHeight = Math.max(0, height);
  const pad = " ".repeat(Math.max(0, Math.min(padding, width)));
  const inner = Math.max(0, width - 2 * pad.length);
  return Array.from({ length: safeHeight }, (_, index) => {
    const line = lines[index];
    const text = line === undefined ? "" : `${pad}${fitText(line, inner)}`;
    return fillLine(text, width, tone, color);
  });
}

// A filled box of a given tone and size. Every row is filled to the width,
// so no terminal background shows through.
export function Surface(props: SurfaceProps): React.ReactElement {
  return h(Rows, { lines: surfaceLines(props), width: props.width, height: props.height });
}

export function Strip({
  left,
  right = "",
  width,
  tone,
  color,
}: {
  left: string;
  right?: string;
  width: number;
  tone: Token;
  color: boolean;
}): React.ReactElement {
  return h(Rows, { lines: [stripText(left, right, width, tone, color)], width, height: 1 });
}

export function Pill({ label, tone, color }: { label: string; tone: Tone; color: boolean }): React.ReactElement {
  return h(Row, { text: pillText(label, tone, color) });
}

export function SelectedRow({
  text,
  width,
  selected,
  color,
}: {
  text: string;
  width: number;
  selected: boolean;
  color: boolean;
}): React.ReactElement {
  return h(Row, { text: selectedRowText(text, width, selected, color) });
}

export function StackedBar({
  parts,
  width,
  color,
}: {
  parts: BarPart[];
  width: number;
  color: boolean;
}): React.ReactElement {
  return h(Row, { text: stackedBarText(parts, width, color) });
}

// One row that the view built already, such as the title or the status bar.
export function Line({ text, width }: { text: string; width: number }): React.ReactElement {
  return h(Rows, { lines: [fitText(text, width)], width, height: 1 });
}

export function StatusBar(props: StatusBarProps): React.ReactElement {
  return h(Rows, { lines: [statusBarText(props)], width: props.width, height: 1 });
}
