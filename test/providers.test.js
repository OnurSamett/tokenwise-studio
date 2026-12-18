import test from "node:test";
import assert from "node:assert/strict";
import { statusOf, mergeStatuses, shows, anyKnown, noneConnected, autoBase, effectiveWorker, serviceOfModel, createProviders, SERVICES } from "../ui/providers.js";

const D = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === "c" ? { installed: true, signedIn: true } : v === "s" ? { installed: true, signedIn: false } : v === "k" ? { installed: false, signedIn: false, checking: true } : { installed: false, signedIn: false }]));

test("status words: checking is never signed out", () => {
  assert.equal(statusOf({ installed: true, signedIn: true }), "connected");
  assert.equal(statusOf({ installed: true, signedIn: false }), "signed-out");
  assert.equal(statusOf({ installed: false, signedIn: false }), "not-installed");
  assert.equal(statusOf({ installed: false, signedIn: false, checking: true }), "checking");
  assert.equal(statusOf(undefined), "checking");
});

test("checking or a failed request keeps the last known state", () => {
  const prev = { claude: "connected", codex: "signed-out", gemini: "not-installed", cursor: "checking", free: "checking", local: "checking" };
  assert.deepEqual(mergeStatuses(prev, null), prev);
  const m = mergeStatuses(prev, D({ claude: "k", codex: "c" }));
  assert.equal(m.claude, "connected");
  assert.equal(m.codex, "connected");
  assert.equal(m.gemini, "not-installed"); // absent from the answer: unchanged
});

test("nothing known: everything shows; once known only connected services show", () => {
  const empty = mergeStatuses(null, null);
  assert.equal(anyKnown(empty), false);
  for (const id of SERVICES) assert.equal(shows(empty, id), true);
  assert.equal(noneConnected(empty), false);
  const st = mergeStatuses(null, D({ claude: "c", codex: "n", gemini: "s", cursor: "n", free: "n", local: "n" }));
  assert.equal(shows(st, "claude"), true);
  for (const id of ["codex", "gemini", "cursor", "free", "local"]) assert.equal(shows(st, id), false, id);
  assert.equal(noneConnected(st), false);
  const none = mergeStatuses(null, D({ claude: "n", codex: "n", gemini: "s", cursor: "n", free: "n", local: "n" }));
  assert.equal(noneConnected(none), true);
});

test("model ids map to services", () => {
  assert.equal(serviceOfModel("opus"), "claude");
  assert.equal(serviceOfModel("sol"), "codex");
  assert.equal(serviceOfModel("neon"), "gemini");
  assert.equal(serviceOfModel("free"), "free");
  assert.equal(serviceOfModel("nvidia:foo/bar"), "free");
  assert.equal(serviceOfModel("local"), "local");
});

test("Auto base family: saved family when connected, else first connected in the fallback order", () => {
  const only = (id) => mergeStatuses(null, D(Object.fromEntries(SERVICES.map((s) => [s, s === id ? "c" : "n"]))));
  assert.equal(autoBase({ statuses: only("claude"), savedModel: "opus" }), "opus");
  assert.equal(autoBase({ statuses: only("claude"), savedModel: "sonnet" }), "sonnet"); // keeps the saved family model
  assert.equal(autoBase({ statuses: only("codex"), savedModel: "opus" }), "sol");
  assert.equal(autoBase({ statuses: only("codex"), savedModel: "terra" }), "terra");
  assert.equal(autoBase({ statuses: only("gemini"), savedModel: "opus" }), "hydrogen");
  assert.equal(autoBase({ statuses: only("gemini"), savedModel: "opus", allowGemini: false }), "opus"); // nothing usable: unchanged
  assert.equal(autoBase({ statuses: only("free"), savedModel: "opus" }), "free");
  assert.equal(autoBase({ statuses: only("local"), savedModel: "opus" }), "local");
  const both = mergeStatuses(null, D({ claude: "n", codex: "c", gemini: "c", cursor: "n", free: "n", local: "n" }));
  assert.equal(autoBase({ statuses: both, savedModel: "opus", order: ["gemini", "codex", "claude", "free", "local"] }), "hydrogen");
  assert.equal(autoBase({ statuses: both, savedModel: "opus" }), "sol");
  assert.equal(autoBase({ statuses: mergeStatuses(null, null), savedModel: "luna" }), "luna"); // unknown: unchanged
  assert.equal(autoBase({ statuses: only("claude"), savedModel: "opus", freeMode: true }), "opus"); // nothing free usable: unchanged
  assert.equal(autoBase({ statuses: only("local"), savedModel: "opus", freeMode: true }), "local");
});

test("a role on a disconnected service shows the worker the server will really use", () => {
  const st = mergeStatuses(null, D({ claude: "c", codex: "n", gemini: "n", cursor: "n", free: "n", local: "n" }));
  const w = effectiveWorker("code", { agent: "codex", model: "sol", effort: "high" }, { statuses: st });
  assert.deepEqual(w, { agent: "claude", model: "haiku", effort: "high" });
  assert.equal(effectiveWorker("images", { agent: "codex" }, { statuses: st }), null);
  assert.deepEqual(effectiveWorker("code", { agent: "claude", model: "opus" }, { statuses: st }), { agent: "claude", model: "opus" });
  const free = mergeStatuses(null, D({ claude: "n", codex: "n", gemini: "n", cursor: "n", free: "c", local: "n" }));
  assert.equal(effectiveWorker("research", { agent: "claude", model: "sonnet" }, { statuses: free, allowFree: true }), null); // research cannot use free
  assert.equal(effectiveWorker("code", { agent: "claude", model: "sonnet" }, { statuses: free, allowFree: false }), null);
  assert.equal(effectiveWorker("code", { agent: "claude", model: "sonnet" }, { statuses: free, allowFree: true }).agent, "free");
  const two = mergeStatuses(null, D({ claude: "c", codex: "n", gemini: "c", cursor: "n", free: "n", local: "n" }));
  assert.equal(effectiveWorker("code", { agent: "codex", model: "sol" }, { statuses: two }).agent, "gemini"); // default order codex, gemini, claude
  assert.equal(effectiveWorker("code", { agent: "codex", model: "sol" }, { statuses: two, fallbackOrder: ["claude", "gemini"] }).agent, "claude");
});

test("store: remembers words, never hides a connected service on failure, does not overlap checks", async () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  let calls = 0, answer = D({ claude: "c", codex: "n", gemini: "n", cursor: "n", free: "n", local: "n" }), fail = false, resolveNow = null;
  const api = (p) => { calls++; if (fail) return Promise.reject(new Error("x")); return new Promise((r) => { resolveNow = () => r(answer); resolveNow(); }); };
  const a = createProviders({ api, storage });
  const seen = [];
  a.subscribe((st, changed) => seen.push(changed.join(",")));
  await Promise.all([a.load(), a.load(), a.load()]);
  assert.equal(calls, 1);
  assert.equal(a.connected("claude"), true);
  assert.deepEqual(seen, ["claude,codex,gemini,cursor,free,local"]);
  assert.ok(![...mem.values()].join("").includes("signedIn")); // words only
  fail = true; await a.load();
  assert.equal(a.connected("claude"), true);
  fail = false; answer = D({ claude: "k", codex: "c", gemini: "n", cursor: "n", free: "n", local: "n" }); await a.load();
  assert.equal(a.connected("claude"), true); // still checking: kept
  assert.equal(a.connected("codex"), true);
  const b = createProviders({ api, storage }); // new page: first paint from memory
  assert.equal(b.connected("claude"), true);
  assert.equal(b.shows("gemini"), false);
});

test("store: watch polls one service with fresh=, stops when connected, and focus checks are throttled", async () => {
  const urls = [];
  let t = 1000, step = 0;
  const api = async (p) => { urls.push(p); step++; return D({ claude: "c", codex: step >= 3 ? "c" : "s", gemini: "n", cursor: "n", free: "n", local: "n" }); };
  const timers = [];
  const store = createProviders({ api, now: () => t, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} });
  await store.load();
  let done = null;
  store.watch("codex", { onConnected: (id) => { done = id; } });
  for (let i = 0; i < 5 && timers.length; i++) { t += 3000; await timers.shift()(); }
  assert.deepEqual(urls.slice(1), ["doctor?fresh=codex", "doctor?fresh=codex"]);
  assert.equal(done, "codex");
  assert.equal(store.watching("codex"), false);
  // gives up after maxMs
  const s2 = createProviders({ api: async (p) => D({ claude: "s", codex: "s", gemini: "n", cursor: "n", free: "n", local: "n" }), now: () => t, setTimer: (fn) => { timers.push(fn); return 1; }, clearTimer: () => {} });
  timers.length = 0; s2.watch("claude", { maxMs: 6000 });
  for (let i = 0; i < 10 && timers.length; i++) { t += 3000; await timers.shift()(); }
  assert.equal(s2.watching("claude"), false);
  // focus throttle
  const n = urls.length; store.onFocus(); store.onFocus(); await new Promise((r) => setImmediate(r));
  assert.equal(urls.length, n + 1);
});
