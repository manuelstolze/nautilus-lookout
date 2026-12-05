// The shared argument parser: reads a command's options and positional
// arguments by its entry in the command table, the same table that
// `describe --json` reads, so the two never drift. Every failure is a usage
// message; the command reports it as `usage` and applies only the rules a
// schema cannot express.

import { parseArgs } from "node:util";

/** The JSON Schema of one option, as the command table writes it. */
export type OptionSchema = {
  type?: "boolean" | "string" | "integer";
  description?: string;
  enum?: string[];
  pattern?: string;
  minimum?: number;
};

/** The options of a command: an object schema of option schemas, with the names that are required. */
export type OptionsSchema = { properties?: Record<string, OptionSchema>; required?: string[] };

/** One positional argument: its name in messages, and the pattern its value must match. */
export type PositionalSchema = { title?: string; description?: string; pattern?: string };

/** The positional arguments of a command, as a JSON Schema array of items in order. */
export type PositionalsSchema = { prefixItems?: PositionalSchema[]; minItems?: number; maxItems?: number };

/** What the parser reads of one command-table entry. */
export type ParserSpec = { options: OptionsSchema; positionals?: PositionalsSchema };

/** The option values of one parse, by option name: true for a boolean, the text of a string, a number for an integer. */
export type ParsedOptions = Record<string, string | number | boolean>;

export type ParsedArguments =
  | { ok: true; help: true }
  | { ok: true; help: false; options: ParsedOptions; positionals: string[] }
  | { ok: false; message: string };

type UsageFailure = { ok: false; message: string };
type OptionToken = { name: string; rawName: string; value?: string | undefined; inlineValue?: boolean | undefined };

/**
 * Parses `args` by the command's schemas. `--help` and `-h` win over every other argument.
 * `--option=value`, a repeated option, and an option value that starts with `-` are refused.
 */
export function parseCommandArguments(spec: ParserSpec, args: readonly string[]): ParsedArguments {
  if (args.includes("--help") || args.includes("-h")) return { ok: true, help: true };
  const properties = spec.options.properties ?? {};
  const { tokens } = parseArgs({
    args: [...args],
    options: parseArgsOptions(properties),
    // The checks below are stricter than parseArgs' own, and give the Lookout's messages.
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  const options: ParsedOptions = {};
  const positionals: string[] = [];
  for (const token of tokens) {
    if (token.kind === "positional") positionals.push(token.value);
    if (token.kind === "option-terminator") return usage("-- is not accepted");
    if (token.kind !== "option") continue;
    const parsed = parseOption(properties, token);
    if (typeof parsed === "object") return parsed;
    if (Object.hasOwn(options, token.name)) return usage(`--${token.name} can only be used once`);
    options[token.name] = parsed;
  }
  const missing = (spec.options.required ?? []).find((name) => !Object.hasOwn(options, name));
  if (missing !== undefined) return usage(`--${missing} is required`);
  return (
    checkPositionals(spec.positionals ?? { maxItems: 0 }, positionals) ?? {
      ok: true,
      help: false,
      options,
      positionals,
    }
  );
}

/** The text of a string option, or undefined when it was not given. */
export function stringOption(options: ParsedOptions, name: string): string | undefined {
  const value = options[name];
  return typeof value === "string" ? value : undefined;
}

/** The number of an integer option, or undefined when it was not given. */
export function integerOption(options: ParsedOptions, name: string): number | undefined {
  const value = options[name];
  return typeof value === "number" ? value : undefined;
}

/** Whether a boolean option was given. */
export function booleanOption(options: ParsedOptions, name: string): boolean {
  return options[name] === true;
}

// Boolean options stay boolean; string and integer options take one value.
function parseArgsOptions(properties: Record<string, OptionSchema>): Record<string, { type: "boolean" | "string" }> {
  return Object.fromEntries(
    Object.entries(properties).map(([name, schema]) => [
      name,
      { type: schema.type === "boolean" ? ("boolean" as const) : ("string" as const) },
    ]),
  );
}

function parseOption(
  properties: Record<string, OptionSchema>,
  token: OptionToken,
): string | number | boolean | UsageFailure {
  const schema = Object.hasOwn(properties, token.name) ? properties[token.name] : undefined;
  if (!schema || !token.rawName.startsWith("--")) return usage(`unknown option: ${token.rawName}`);
  const name = `--${token.name}`;
  if (token.inlineValue)
    return usage(`${name}=${token.value ?? ""} is not accepted; write ${name} and its value apart`);
  if (schema.type === "boolean") return true;
  const value = token.value;
  if (value === undefined || value.startsWith("-")) return usage(`${name} needs a value${describedAs(schema)}`);
  if (schema.type === "integer") return parseInteger(name, schema, value);
  if (schema.enum && !schema.enum.includes(value)) return usage(`${name} must be one of ${schema.enum.join(", ")}`);
  if (schema.pattern && !new RegExp(schema.pattern).test(value))
    return usage(`${name} must match ${schema.pattern}: ${value}`);
  return value;
}

function describedAs(schema: OptionSchema): string {
  return schema.description ? `: ${schema.description}` : "";
}

function parseInteger(name: string, schema: OptionSchema, value: string): number | UsageFailure {
  if (!/^[0-9]+$/.test(value)) return usage(`${name} must be a whole number`);
  const number = Number(value);
  if (schema.minimum !== undefined && number < schema.minimum)
    return usage(`${name} must be at least ${schema.minimum}`);
  return number;
}

function checkPositionals(schema: PositionalsSchema, positionals: string[]): UsageFailure | undefined {
  const items = schema.prefixItems ?? [];
  if (schema.maxItems !== undefined && positionals.length > schema.maxItems) {
    return usage(`unexpected argument: ${positionals[schema.maxItems]}`);
  }
  if (schema.minItems !== undefined && positionals.length < schema.minItems) {
    return usage(`missing <${items[positionals.length]?.title ?? "argument"}>`);
  }
  for (const [index, value] of positionals.entries()) {
    const item = items[index];
    if (item?.pattern && !new RegExp(item.pattern).test(value)) {
      return usage(`<${item.title ?? "argument"}> must match ${item.pattern}: ${value}`);
    }
  }
  return undefined;
}

function usage(message: string): UsageFailure {
  return { ok: false, message };
}
