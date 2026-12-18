import test from "node:test";
import assert from "node:assert/strict";
import { claimWorkflowAutomation, nextWorkflowReminder } from "../ui/workflows.js";

test("one-time reminders are completed when accepted", () => {
  assert.equal(nextWorkflowReminder({ repeat: "once", time: Date.now() }), null);
});

test("overdue reminders advance to the next matching local calendar time", () => {
  const start = new Date(2026, 11, 1, 9, 30);
  const now = new Date(2026, 11, 9, 9, 30);
  assert.equal(nextWorkflowReminder({ time: +start, repeat: "daily" }, +now).time,
    +new Date(2026, 11, 10, 9, 30));
  assert.equal(nextWorkflowReminder({ time: +start, repeat: "weekly" }, +now).time,
    +new Date(2026, 11, 15, 9, 30));
});

test("a reminder later today retains its time after a missed daily occurrence", () => {
  const start = new Date(2026, 11, 1, 9, 30);
  const now = new Date(2026, 11, 9, 8, 30);
  assert.equal(nextWorkflowReminder({ time: +start, repeat: "daily" }, +now).time,
    +new Date(2026, 11, 9, 9, 30));
});

test("an automatic run is claimed once and advances to the next local occurrence", () => {
  const time = +new Date(2026, 11, 1, 9, 30);
  const now = time + 5_000;
  const item = { id: "morning", prompt: "Review today", time, repeat: "daily" };
  const first = claimWorkflowAutomation([item], now);

  assert.deepEqual(first.claim, { id: item.id, time: now, prompt: item.prompt });
  assert.equal(first.updated[0].time, +new Date(2026, 11, 2, 9, 30));
  assert.deepEqual(first.updated[0].last, { time: now, status: "started" });
  assert.deepEqual(claimWorkflowAutomation(first.updated, now), { claim: undefined, updated: null });
});

test("missed scheduled runs are skipped without starting provider requests", () => {
  const time = +new Date(2026, 11, 1, 9, 30);
  const now = +new Date(2026, 11, 9, 9, 30);
  const item = { id: "weekly", prompt: "Review usage", time, repeat: "weekly" };
  const change = claimWorkflowAutomation([item], now);

  assert.equal(change.claim, undefined);
  assert.equal(change.updated[0].time, +new Date(2026, 11, 15, 9, 30));
  assert.deepEqual(change.updated[0].last, { time, status: "skipped" });
});

test("the usage preset retains its explicit local data setting for each run", () => {
  const item = { id: "usage", prompt: "Review usage", time: 10, repeat: "weekly", usage: true };
  const change = claimWorkflowAutomation([item], 10);

  assert.equal(change.claim.usage, true);
  assert.equal(change.updated[0].usage, true);
  assert.equal(claimWorkflowAutomation([{ ...item, usage: "true" }], 10).claim.usage, undefined);
});

test("commit review records a baseline and claims only changed valid revisions", () => {
  const first = "1".repeat(40);
  const second = "2".repeat(40);
  const item = { id: "head", prompt: "Review recent commits", repeat: "commit" };
  const baseline = claimWorkflowAutomation([item], 10, first);

  assert.equal(baseline.claim, undefined);
  assert.equal(baseline.updated[0].head, first);
  assert.deepEqual(claimWorkflowAutomation(baseline.updated, 20, "invalid"), { claim: undefined, updated: null });
  const change = claimWorkflowAutomation(baseline.updated, 30, second);
  assert.equal(change.claim.prompt, `${item.prompt}\n\nPrevious commit: ${first}\nCurrent commit: ${second}`);
  assert.equal(change.updated[0].head, second);
  assert.deepEqual(claimWorkflowAutomation(change.updated, 40, second), { claim: undefined, updated: null });
});
