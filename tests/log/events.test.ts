import assert from "node:assert/strict";
import { test } from "node:test";
import { LOG_EVENTS, logRecord } from "../../src/log/events.ts";

const NOW = new Date("2026-12-04T10:11:12.987Z");

test("a record has exactly the OpenTelemetry keys and a second-precision UTC timestamp", () => {
  const record = logRecord("lookout.check.completed", "done", { a: 1 }, NOW);
  assert.deepEqual(Object.keys(record), [
    "Timestamp",
    "SeverityText",
    "SeverityNumber",
    "Body",
    "Attributes",
  ]);
  assert.match(record.Timestamp, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(record.Timestamp, "2026-12-04T10:11:12Z");
  assert.equal(record.Attributes["event.name"], "lookout.check.completed");
});

test("severities come from the table", () => {
  const numbers = { INFO: 9, WARN: 13, ERROR: 17 };
  for (const event of LOG_EVENTS) {
    const record = logRecord(event.name, "x", {}, NOW);
    assert.equal(record.SeverityText, event.severity);
    assert.equal(record.SeverityNumber, numbers[event.severity]);
  }
  assert.deepEqual(new Set(LOG_EVENTS.map((e) => e.severity)), new Set(["INFO", "WARN", "ERROR"]));
});

test("every event name starts with lookout. and is unique", () => {
  const names = LOG_EVENTS.map((event) => event.name);
  assert.ok(names.every((name) => name.startsWith("lookout.")));
  assert.equal(new Set(names).size, names.length);
});

test("an unknown event name throws", () => {
  assert.throws(() => logRecord("lookout.nope", "x", {}, NOW), /unknown log event/);
});
