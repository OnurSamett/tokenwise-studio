import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SUPPORTED_LANGUAGES, DICT, t } from "../ui/i18n.js";
import { tokenTotal, candidateLabel } from "../ui/arena.js";
import { taskActions, statusName } from "../ui/mission.js";
import { runOutcome } from "../ui/background.js";
import { budgetRoute, budgetSuggestion, quotaUsed } from "../ui/auto-route.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODULES = ["hub", "arena", "mission", "background", "preferences", "local-room", "task-modes", "connections", "apis", "settings", "team", "crew"];
const read = (name) => fs.readFileSync(path.join(ROOT, "ui", name + ".js"), "utf8");

test("every literal i18n key used by the Studio hub modules exists in all five languages", () => {
  const missing = [];
  for (const name of MODULES) {
    const src = read(name);
    for (const m of src.matchAll(/\b[tT]\(\s*["']([\w.]+)["']/g)) {
      const key = m[1];
      if (key.endsWith(".")) continue;
      for (const lang of SUPPORTED_LANGUAGES) {
        if (!Object.hasOwn(DICT[lang], key)) missing.push(`${lang}:${key} (${name}.js)`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("dynamically built hub keys exist in all five languages", () => {
  const src = read("hub"), groups = src.slice(src.indexOf("const groups = ["), src.indexOf("];", src.indexOf("const groups = [")));
  const names = [...groups.matchAll(/key:"(\w+)",tabs:\[([^\]]+)\]/g)].map((m) => [m[1], m[2].replaceAll('"', "").split(",")]);
  assert.ok(names.length >= 5);
  const keys = [
    ...names.map(([group]) => `hub.group.${group}`),
    ...names.filter(([, tabs]) => tabs.length > 1).flatMap(([, tabs]) => tabs.map((tab) => `hub.seg.${tab}`)),
    ...["readSummary", "smallEdit", "documentation", "implementation", "attachments", "architecture", "multiScope", "risk", "debugging", "default"].map((r) => `hub.mode.reason.${r}`),
    ...["failed", "missed", "skipped", "chatGone", "running", "chatFailed", "completed"].map((o) => `hub.background.outcome.${o}`),
    ...["running", "done", "failed", "merged", "undone", "discarded"].map((s) => `state.${s}`),
    ...["running", "ready", "picked", "expired", "discarded", "failed"].map((s) => `shootout.status.${s}`),
  ];
  for (const lang of SUPPORTED_LANGUAGES) {
    for (const key of keys) assert.ok(Object.hasOwn(DICT[lang], key), `${lang} is missing ${key}`);
  }
});

test("hub modules no longer hardcode English/Turkish pairs", () => {
  for (const name of MODULES) {
    const src = read(name);
    assert.doesNotMatch(src, /\btr\(\s*["'`]/, `${name}.js still calls tr("en","tr")`);
    assert.doesNotMatch(src, /language\(\)\s*===\s*["']tr["']/, `${name}.js still branches on Turkish`);
  }
});

test("hub translations are filled in for every language, not copied from English where a translation exists", () => {
  const sample = ["hub.arena.viewDiff", "hub.mission.retry", "hub.background.consent", "hub.memory.storageNotes", "set.smartBudget.d"];
  for (const key of sample) {
    for (const lang of ["tr", "es", "de", "fr"]) assert.notEqual(DICT[lang][key], DICT.en[key], `${lang}.${key} equals English`);
  }
});

test("arena reads real token totals and labels every candidate state", () => {
  assert.equal(tokenTotal({ tokens: { input: 1200, cached: 5, output: 300 } }), 1500);
  assert.equal(tokenTotal({ usage: { total: 42 } }), 42);
  assert.equal(tokenTotal({}), 0);
  const lbl = (so, j) => candidateLabel((k) => t(k, {}, "en"), { status: so }, j);
  const en = (k) => t(k, {}, "en");
  assert.equal(lbl("picked", { status: "merged" }), en("shootout.pickedBadge"));
  assert.equal(lbl("picked", { status: "undone" }), en("state.undone"));
  assert.equal(lbl("picked", { status: "discarded" }), en("state.discarded"));
  assert.equal(lbl("expired", { status: "done" }), en("shootout.status.expired"));
  assert.equal(lbl("ready", { status: "done" }), en("shootout.status.ready"));
  assert.equal(lbl("ready", { status: "done", test: { status: "fail" } }), en("hub.arena.testsFailed"));
  assert.equal(lbl("running", { status: "running" }), en("state.running"));
  assert.notEqual(lbl("ready", { status: "done" }), "Ready to review");
});

test("mission control offers only the actions a task can really take", () => {
  assert.deepEqual(taskActions({ status: "running" }), ["stop"]);
  assert.deepEqual(taskActions({ status: "done", write: true, files: [{ path: "a" }] }), ["apply", "discard"]);
  assert.deepEqual(taskActions({ status: "done", write: false, files: [] }), []);
  assert.deepEqual(taskActions({ status: "merged", applySnapshot: "x" }), ["undo"]);
  assert.deepEqual(taskActions({ status: "failed", task: "do it" }), ["retry"]);
  assert.deepEqual(taskActions({ status: "failed", task: "do it", role: "playtest" }), []);
  assert.equal(statusName((k) => t(k, {}, "tr"), "merged"), DICT.tr["state.merged"]);
});

test("background outcomes cover async failures and blocked runs", () => {
  assert.equal(runOutcome({ status: "failed", lastStatus: "failed" }, null), "failed");
  assert.equal(runOutcome({ status: "missed", lastStatus: "missed" }, null), "missed");
  assert.equal(runOutcome({ status: "started", lastStatus: "started", chatId: "" }, null), "skipped");
  assert.equal(runOutcome({ status: "started", lastStatus: "started", chatId: "c" }, null), "chatGone");
  assert.equal(runOutcome({ status: "started", lastStatus: "started", chatId: "c" }, { status: "running" }), "running");
  assert.equal(runOutcome({ status: "started", lastStatus: "started", chatId: "c" }, { status: "error" }), "chatFailed");
  assert.equal(runOutcome({ status: "scheduled", lastStatus: "started", chatId: "c" }, { status: "idle" }), "completed");
  assert.equal(runOutcome({ status: "scheduled", lastStatus: null, chatId: "" }, null), "");
});

test("smart budget suggests for manual models and never rewrites them", () => {
  const usage = { claude: { fiveHour: { pct: 91, resetsAt: Date.now() + 3600_000 } } };
  const on = { smartBudget: true, smartThreshold: 80 };
  assert.equal(quotaUsed("claude", usage), 91);
  assert.deepEqual(budgetSuggestion("opus", on, usage), { model: "sonnet", pct: 91, from: "opus" });
  assert.equal(budgetSuggestion("opus", { ...on, smartBudget: false }, usage), null);
  assert.equal(budgetSuggestion("opus", { ...on, smartThreshold: 95 }, usage), null);
  assert.equal(budgetSuggestion("haiku", on, usage), null);
  assert.equal(budgetSuggestion("hydrogen", on, usage), null);
  assert.equal(budgetSuggestion("opus", on, {}), null, "missing data never suggests");
  // Full Auto still steps ordinary tasks down and keeps heavy ones.
  assert.equal(budgetRoute({ model: "sonnet", effort: "high", tier: "standard", reason: "default" }, on, usage).model, "haiku");
  assert.equal(budgetRoute({ model: "opus", effort: "high", tier: "heavy", reason: "risk" }, on, usage).model, "opus");
});

test("background and memory keys added for consent, paused plans and the profile import exist in every language", () => {
  const keys = ["interrupted", "outcome.interrupted", "consentExpired", "renew", "paused", "pausedIdentity", "geminiBlocked", "tooFar"].map((k) => "hub.background." + k)
    .concat(["legacy.note", "legacy.review", "legacy.warn", "legacy.confirm", "legacy.import", "legacy.hide", "legacy.done"].map((k) => "hub.memory." + k));
  for (const lang of SUPPORTED_LANGUAGES) for (const key of keys) assert.ok(Object.hasOwn(DICT[lang], key), `${lang} is missing ${key}`);
  assert.equal(runOutcome({ status: "interrupted", lastStatus: "interrupted", chatId: "" }, null), "interrupted");
});
