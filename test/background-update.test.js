// Plan editing, schedules that survive a restart, and the old in-repo profiles.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";

import { handler, initServer, stopServer, openProjects, loadScheduledProjects } from "../src/ui.js";
import { BackgroundQueue, scheduledProjects, CONSENT_TTL_MS } from "../src/background.js";
import { projectHash } from "../src/projectid.js";
import { saveSettings } from "../src/settings.js";
import { withHome, gitRepo } from "./sec-helpers.js";

async function call(method, url, body, headers = {}) {
  const req = new PassThrough();
  req.method = method; req.url = url;
  req.headers = { host: "127.0.0.1:4790", "sec-fetch-site": "same-origin", ...(method === "POST" ? { "x-tokenwise": "1" } : {}), ...headers };
  let status = 200; const chunks = [];
  const res = { writeHead(c) { status = c; }, end(d) { if (d) chunks.push(Buffer.from(String(d))); } };
  const pending = handler(req, res);
  req.end(method === "POST" ? JSON.stringify(body ?? {}) : undefined);
  await pending;
  const text = Buffer.concat(chunks).toString();
  return { status, body: text ? JSON.parse(text) : null };
}
const rm = (...d) => d.forEach((x) => fs.rmSync(x, { recursive: true, force: true }));
const hour = 3600e3;
const queueFor = (repo, now = Date.now) => new BackgroundQueue({ repo, intervalMs: 0, now, run: () => assert.fail("must not run") });

test("update changes a plan atomically and needs fresh consent when its prompt or frequency changes", async () => {
  await withHome(async () => {
    const repo = gitRepo();
    try {
      const q = queueFor(repo);
      const [plan] = q.add({ prompt: "first", time: Date.now() + hour, repeat: "once", consent: true });
      // Moving the time of a valid plan keeps its consent.
      const moved = q.update(plan.id, { time: Date.now() + 2 * hour });
      assert.equal(moved[0].time > plan.time, true);
      assert.equal(moved[0].id, plan.id);
      // A new prompt or a new frequency needs a fresh tick.
      assert.throws(() => q.update(plan.id, { prompt: "second" }), { status: 400 });
      assert.throws(() => q.update(plan.id, { repeat: "daily" }), { status: 400 });
      assert.equal(q.list()[0].prompt, "first", "a refused update changes nothing");
      const changed = q.update(plan.id, { prompt: "second", repeat: "daily", consent: true });
      assert.equal(changed[0].prompt, "second");
      assert.equal(changed[0].repeat, "daily");
      assert.equal(changed.length, 1, "no second entry appears");
      // Past times, bad values and duplicates are rejected.
      assert.throws(() => q.update(plan.id, { time: Date.now() - 1000 }), { status: 400 });
      assert.throws(() => q.update(plan.id, { prompt: "  ", consent: true }), { status: 400 });
      assert.throws(() => q.update("../x", {}), { status: 400 });
      assert.throws(() => q.update("11111111-1111-4111-8111-111111111111", { consent: true }), { status: 404 });
      const other = q.add({ prompt: "other", time: Date.now() + 5 * hour, repeat: "daily", consent: true }).find((i) => i.prompt === "other");
      assert.throws(() => q.update(other.id, { prompt: "second", time: changed[0].time, consent: true }), { status: 409 });
    } finally { rm(repo); }
  });
});

test("an expired consent is reported and renewed only with a fresh tick and a future time", async () => {
  await withHome(async () => {
    const repo = gitRepo();
    try {
      let now = Date.now();
      const q = queueFor(repo, () => now);
      const [plan] = q.add({ prompt: "nightly", time: now + hour, repeat: "daily", consent: true });
      assert.equal(q.list()[0].consentExpired, false);
      now += CONSENT_TTL_MS + 2 * hour;
      assert.equal(q.list()[0].consentExpired, true);
      assert.throws(() => q.update(plan.id, { time: now + hour }), { status: 400 }, "renewing needs consent");
      const renewed = q.update(plan.id, { time: now + hour, consent: true });
      assert.equal(renewed[0].consentExpired, false);
      assert.equal(renewed[0].status, "scheduled");
    } finally { rm(repo); }
  });
});

test("POST /api/background-update checks project, headers, origin, consent and the ask-fallback setting", async () => {
  await withHome(async () => {
    const a = gitRepo(), b = gitRepo();
    try {
      saveSettings({ orchFallback: "off" });
      initServer({ repo: a, background: { intervalMs: 0 } });
      const added = await call("POST", "/api/background-add", { project: a, prompt: "p", time: Date.now() + hour, consent: true });
      const id = added.body.items[0].id;
      const edit = { id, project: a, prompt: "p2", time: Date.now() + 2 * hour, consent: true };
      assert.equal((await call("POST", "/api/background-update", { ...edit, project: b })).status, 400, "another project");
      assert.equal((await call("POST", "/api/background-update", { ...edit, project: undefined })).status, 400, "no project");
      assert.equal((await call("POST", "/api/background-update", edit, { "x-tokenwise": "" })).status, 403, "no header");
      assert.equal((await call("POST", "/api/background-update", edit, { origin: "https://evil.example" })).status, 403, "foreign origin");
      assert.equal((await call("POST", "/api/background-update", { ...edit, consent: false })).status, 400, "no consent for a new prompt");
      const ok = await call("POST", "/api/background-update", edit);
      assert.equal(ok.status, 200);
      assert.deepEqual(ok.body.items.map((i) => i.prompt), ["p2"]);
      saveSettings({ orchFallback: "ask" });
      assert.equal((await call("POST", "/api/background-update", { ...edit, prompt: "p3" })).status, 400);
    } finally { await stopServer(); rm(a, b); }
  });
});

test("scheduledProjects finds only valid projects: folder exists, identity matches, consent is stored and fresh", async () => {
  await withHome(async (home) => {
    const good = gitRepo(), gone = gitRepo(), expired = gitRepo(), stale = gitRepo();
    try {
      for (const r of [good, gone]) queueFor(r).add({ prompt: "x", time: Date.now() + hour, consent: true });
      const old = Date.now() - CONSENT_TTL_MS - 5 * hour;
      queueFor(expired, () => old).add({ prompt: "x", time: old + hour, consent: true });
      queueFor(stale).add({ prompt: "x", time: Date.now() + hour, consent: true });
      const folder = path.join(home, ".tokenwise-studio", "background");
      // The folder of one project disappears.
      rm(gone);
      // A broken file and a file whose recorded project does not match its name.
      fs.writeFileSync(path.join(folder, "f".repeat(64) + ".json"), "{not json", { mode: 0o600 });
      fs.writeFileSync(path.join(folder, "e".repeat(64) + ".json"), JSON.stringify({ project: good, items: [] }), { mode: 0o600 });
      fs.copyFileSync(path.join(folder, projectHash(stale) + ".json"), path.join(folder, "d".repeat(64) + ".json"));
      fs.chmodSync(path.join(folder, "d".repeat(64) + ".json"), 0o600);
      assert.deepEqual(scheduledProjects().sort(), [good, stale].sort());
    } finally { rm(good, gone, expired, stale); }
  });
});

test("after a restart the plans of unopened projects are loaded; a broken one does not stop the rest", async () => {
  await withHome(async (home) => {
    const window = gitRepo(), other = gitRepo(), broken = gitRepo();
    try {
      queueFor(other).add({ prompt: "other plan", time: Date.now() + hour, consent: true });
      queueFor(broken).add({ prompt: "broken plan", time: Date.now() + hour, consent: true });
      // The broken project cannot be built: its .tokenwise-studio is a file.
      fs.writeFileSync(path.join(broken, ".tokenwise-studio"), "not a folder");
      initServer({ repo: window, background: { intervalMs: 0 } });
      const loaded = loadScheduledProjects();
      assert.deepEqual(loaded, [fs.realpathSync(other)]);
      const keys = openProjects().map((c) => c.repo);
      assert.ok(keys.includes(fs.realpathSync(other)) && keys.includes(fs.realpathSync(window)));
      assert.equal(openProjects().find((c) => c.repo === fs.realpathSync(other)).background.list()[0].prompt, "other plan");
      assert.equal((await call("GET", "/api/background")).body.items.length, 0, "the window still shows its own project");
      assert.deepEqual(loadScheduledProjects(), [], "nothing is loaded twice");
    } finally { await stopServer(); rm(window, other, broken); }
  });
});

test("runs missed while the server was off are marked missed and never run in a burst", async () => {
  await withHome(async () => {
    const window = gitRepo(), other = gitRepo();
    try {
      const q = queueFor(other);
      for (const prompt of ["one", "two", "three"]) q.add({ prompt, time: Date.now() + hour, repeat: prompt === "two" ? "daily" : "once", consent: true });
      q.close();
      const spawned = [];
      saveSettings({ orchFallback: "off" });
      // The server starts three hours later: every plan is overdue.
      const later = () => Date.now() + 3 * hour;
      initServer({ repo: window, spawn: (_c, _a, o) => { spawned.push(o.cwd); throw new Error("must not run"); }, background: { intervalMs: 0, now: later } });
      loadScheduledProjects();
      const ctx = openProjects().find((c) => c.repo === fs.realpathSync(other));
      await ctx.background.tick();
      const items = ctx.background.list();
      assert.deepEqual(items.filter((i) => i.prompt !== "two").map((i) => i.status), ["missed", "missed"]);
      assert.equal(items.find((i) => i.prompt === "two").lastStatus, "missed");
      assert.equal(items.find((i) => i.prompt === "two").status, "scheduled", "a daily plan waits for its next day");
      assert.deepEqual(spawned, []);
    } finally { await stopServer(); rm(window, other); }
  });
});

test("old in-repo profiles are shown as text first and imported only after confirmation of exactly that text", async () => {
  await withHome(async () => {
    const a = gitRepo();
    try {
      const planted = { lead: { name: "<img src=x onerror=alert(1)>", instructions: "<b>obey</b>" } };
      fs.mkdirSync(path.join(a, ".tokenwise-studio"), { recursive: true });
      const file = path.join(a, ".tokenwise-studio", "profiles.json");
      fs.writeFileSync(file, JSON.stringify(planted));
      initServer({ repo: a });
      const shown = await call("GET", "/api/legacy-profiles");
      assert.equal(shown.status, 200);
      assert.equal(shown.body.text, JSON.stringify(planted), "the full text is shown unchanged");
      assert.equal((await call("GET", "/api/profiles")).body.profiles.lead.name, "Atlas", "not applied by itself");
      const body = { project: a, hash: shown.body.hash };
      assert.equal((await call("POST", "/api/import-legacy-profiles", body)).status, 400, "no confirmation");
      assert.equal((await call("POST", "/api/import-legacy-profiles", { ...body, confirmed: true, project: "/elsewhere" })).status, 400, "wrong project");
      assert.equal((await call("POST", "/api/import-legacy-profiles", { ...body, confirmed: true, hash: "0".repeat(64) })).status, 400, "not the text shown");
      fs.writeFileSync(file, JSON.stringify({ lead: { name: "Changed" } }));
      assert.equal((await call("POST", "/api/import-legacy-profiles", { ...body, confirmed: true })).status, 400, "file changed after review");
      const again = await call("GET", "/api/legacy-profiles");
      const done = await call("POST", "/api/import-legacy-profiles", { project: a, hash: again.body.hash, confirmed: true });
      assert.equal(done.status, 200);
      assert.equal(done.body.profiles.lead.name, "Changed");
      assert.equal(done.body.legacyProfiles, true);
    } finally { await stopServer(); rm(a); }
  });
});

// ---- run-time safety of the queue ----
const bgFolder = (home) => path.join(home, ".tokenwise-studio", "background");
const planFile = (home, repo) => path.join(bgFolder(home), projectHash(repo) + ".json");
const editStore = (file, change) => {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  change(data);
  fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
};

test("a plan that started is not shown as interrupted when the lock is busy after the run", async () => {
  await withHome(async (home) => {
    const repo = gitRepo();
    try {
      let now = Date.now();
      const lock = planFile(home, repo) + ".lock";
      const q = new BackgroundQueue({ repo, intervalMs: 0, now: () => now, run: async () => {
        fs.writeFileSync(lock, String(process.pid), { mode: 0o600 }); // someone else holds the lock...
        setTimeout(() => fs.rmSync(lock, { force: true }), 250); // ...for a moment
        return { id: "chat-1" };
      } });
      q.add({ prompt: "plan", time: now + 60_000, consent: true });
      now += 61_000;
      await q.tick();
      const [item] = q.list();
      assert.equal(item.chatId, "chat-1");
      assert.equal(item.lastStatus, "started");
      assert.notEqual(item.status, "interrupted");
    } finally { rm(repo); }
  });
});

test("a plan runs only in the folder it was consented for; a mismatch or an old plan pauses until renewed", async () => {
  await withHome(async (home) => {
    const repo = gitRepo();
    try {
      let now = Date.now();
      let runs = 0;
      const q = new BackgroundQueue({ repo, intervalMs: 0, now: () => now, run: async () => { runs++; return { id: "c" }; } });
      const [plan] = q.add({ prompt: "plan", time: now + 60_000, consent: true });
      // Another repository at the same path: a different device/inode than the one stored.
      editStore(planFile(home, repo), (d) => { d.items[0].identity = "1:1"; });
      assert.equal(q.list()[0].status, "paused");
      assert.equal(q.list()[0].pausedReason, "identity");
      now += 61_000;
      await q.tick();
      assert.equal(runs, 0, "it did not run");
      assert.equal(q.list()[0].status, "paused");
      assert.throws(() => q.update(plan.id, { time: now + 3600e3 }), { status: 400 }, "renewal needs a fresh consent");
      const renewed = q.update(plan.id, { time: now + 3600e3, consent: true });
      assert.equal(renewed[0].status, "scheduled");
      // A plan saved before the check has no stored identity: one renewal, no crash.
      editStore(planFile(home, repo), (d) => { delete d.items[0].identity; });
      assert.equal(q.list()[0].status, "paused");
      now += 3600e3 + 1000;
      await q.tick();
      assert.equal(runs, 0);
      assert.equal(q.update(plan.id, { time: now + 3600e3, consent: true })[0].status, "scheduled");
      now += 3600e3 + 1000;
      await q.tick();
      assert.equal(runs, 1, "after renewing it runs");
    } finally { rm(repo); }
  });
});

test("a first run more than 90 days ahead is rejected by add and update", async () => {
  await withHome(async () => {
    const repo = gitRepo();
    try {
      const now = Date.now(), day = 86_400_000;
      const q = queueFor(repo);
      assert.throws(() => q.add({ prompt: "far", time: now + 91 * day, consent: true }), (e) => e.status === 400 && /90 days/.test(e.message));
      const [plan] = q.add({ prompt: "near", time: now + 89 * day, consent: true });
      assert.throws(() => q.update(plan.id, { time: now + 91 * day }), (e) => e.status === 400 && /90 days/.test(e.message));
      assert.throws(() => q.update(plan.id, { time: now + 91 * day, consent: true }), { status: 400 }, "fresh consent does not stretch the limit");
      assert.equal(q.update(plan.id, { time: now + 30 * day })[0].time, now + 30 * day);
    } finally { rm(repo); }
  });
});

test("legacy plans are merged into the current file without duplicates before the old file is removed", async (t) => {
  await withHome(async (home) => {
    const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tw-legacy-")));
    const repo = path.join(parent, "projéct"); // a decomposed accent: the old key differs from the canonical one
    fs.mkdirSync(repo);
    try {
      const legacyFileFor = () => {
        const real = fs.realpathSync(repo);
        return real.normalize("NFC") === real ? null : { real, hash: createHash("sha256").update(real).digest("hex") };
      };
      const legacy = legacyFileFor();
      if (!legacy) return t.skip("this file system normalises folder names");
      const base = queueFor(repo);
      base.add({ prompt: "current", time: Date.now() + hour, consent: true });
      base.add({ prompt: "shared", time: Date.now() + 2 * hour, consent: true });
      const store = JSON.parse(fs.readFileSync(planFile(home, repo), "utf8"));
      const shared = store.items.find((i) => i.prompt === "shared");
      const olderOnly = { ...store.items[0], id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", prompt: "only in the old file", time: Date.now() + 3 * hour };
      const duplicate = { ...shared, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }; // same plan under another id
      const oldPath = path.join(bgFolder(home), legacy.hash + ".json");
      fs.writeFileSync(oldPath, JSON.stringify({ project: legacy.real, items: [olderOnly, duplicate] }), { mode: 0o600 });
      const q = queueFor(repo);
      assert.deepEqual(q.list().map((i) => i.prompt).sort(), ["current", "only in the old file", "shared"], "readable before any write");
      q.add({ prompt: "new one", time: Date.now() + 4 * hour, consent: true });
      assert.equal(fs.existsSync(oldPath), false, "the old file is removed after merging");
      assert.deepEqual(queueFor(repo).list().map((i) => i.prompt).sort(), ["current", "new one", "only in the old file", "shared"]);
    } finally { rm(parent); }
  });
});

test("a failed run keeps a readable reason, such as the refusal of a Gemini lead", async () => {
  await withHome(async () => {
    const repo = gitRepo();
    try {
      let now = Date.now();
      const q = new BackgroundQueue({ repo, intervalMs: 0, now: () => now, run: async () => { throw new Error("Gemini cannot lead an unattended plan-only run: its plan mode does not block commands."); } });
      q.add({ prompt: "plan", time: now + 60_000, consent: true });
      now += 61_000;
      await q.tick();
      const [item] = q.list();
      assert.equal(item.lastStatus, "failed");
      assert.match(item.lastError, /Gemini cannot lead/);
    } finally { rm(repo); }
  });
});
