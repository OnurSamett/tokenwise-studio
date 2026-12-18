import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BackgroundQueue } from "../src/background.js";

const minute = 60_000;
const baseline = +new Date(2027, 1, 8, 10, 0);
const planned = { prompt: "Draft an implementation plan", consent: true };

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-bg-"));
  const home = fs.mkdirSync(path.join(root, "home"), { recursive: true });
  const repo = fs.mkdirSync(path.join(root, "project"), { recursive: true });
  const other = fs.mkdirSync(path.join(root, "other"), { recursive: true });
  const variable = process.platform === "win32" ? "USERPROFILE" : "HOME";
  const oldHome = process.env[variable];
  process.env[variable] = home;
  const queues = [];
  let now = baseline;
  function queue(options = {}) {
    const instance = new BackgroundQueue({
      repo, intervalMs: 0, now: () => now, run: () => assert.fail("Unexpected run"), ...options,
    });
    queues.push(instance);
    return instance;
  }
  t.after(() => {
    queues.forEach((instance) => instance.close());
    if (oldHome === undefined) delete process.env[variable];
    else process.env[variable] = oldHome;
    fs.rmSync(root, { force: true, recursive: true });
  });
  return { queue, home, repo, other, time: (value) => { now = value; } };
}

test("consent is required and plans persist outside their project", async (t) => {
  const { queue, home, repo, other, time } = setup(t);
  const initial = queue();
  assert.deepEqual(initial.list(), []);
  assert.throws(() => initial.add({ prompt: planned.prompt, time: baseline + minute }), { status: 400 });
  assert.throws(() => initial.add({ ...planned, time: baseline }), { status: 400 });
  assert.throws(() => initial.add({ ...planned, time: baseline + minute, repeat: "hourly" }), { status: 400 });
  assert.throws(() => initial.remove("../settings"), { status: 400 });
  const owner = queue();
  const [entry] = owner.add({ ...planned, time: new Date(baseline + minute).toISOString() });
  assert.equal(entry.time, baseline + minute);
  assert.equal(entry.status, "scheduled");
  assert.deepEqual(initial.list(), [entry]);
  assert.deepEqual(queue({ repo: other }).list(), []);
  assert.throws(() => owner.add({ ...planned, time: baseline + minute }), { status: 409 });
  assert.deepEqual(fs.readdirSync(repo), []);
  const folder = path.join(home, ".tokenwise-studio", "background");
  const [name] = fs.readdirSync(folder);
  assert.match(name, /^[a-f0-9]{64}\.json$/);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(folder, name)).mode & 0o077, 0);
  assert.deepEqual(owner.remove(entry.id), []);
  time(baseline + minute);
  await initial.tick();
});

test("a due plan starts once across queue instances and records the Studio chat", async (t) => {
  const { queue, time } = setup(t);
  let release;
  const running = new Promise((resolve) => { release = resolve; });
  const started = [];
  const run = async (prompt) => {
    started.push(prompt);
    await running;
    return { id: "chat-one" };
  };
  const first = queue({ run });
  const mirror = queue({ run });
  const [entry] = first.add({ ...planned, time: baseline + minute });
  time(baseline + minute);
  const firstTick = first.tick();
  await Promise.all([first.tick(), mirror.tick()]);
  assert.deepEqual(started, [planned.prompt]);
  assert.equal(mirror.list()[0].status, "started");
  release();
  await firstTick;
  assert.deepEqual(mirror.list()[0], {
    ...entry, status: "started", lastStatus: "started", lastRun: baseline + minute, chatId: "chat-one",
  });
  await mirror.tick();
  assert.equal(started.length, 1);
});

test("busy and missed plans skip stale runs and daily plans keep their schedule", async (t) => {
  const { queue, time } = setup(t);
  let busy = true;
  const started = [];
  const instance = queue({
    busy: () => busy,
    run: (prompt) => { started.push(prompt); return { id: "chat-two" }; },
  });
  const scheduled = baseline + minute;
  instance.add({ ...planned, time: scheduled });
  instance.add({ ...planned, time: scheduled, repeat: "daily" });
  time(scheduled);
  await instance.tick();
  assert.deepEqual(started, []);
  assert.equal(instance.list()[0].status, "scheduled");
  time(scheduled + minute);
  await instance.tick();
  const [once, daily] = instance.list();
  assert.equal(once.status, "missed");
  assert.equal(daily.status, "scheduled");
  assert.equal(daily.lastStatus, "missed");
  assert.equal(new Date(daily.time).getDate(), new Date(scheduled).getDate() + 1);
  assert.equal(new Date(daily.time).getMinutes(), new Date(scheduled).getMinutes());

  instance.close();
  busy = false;
  time(daily.time);
  await instance.tick();
  assert.deepEqual(started, []);
  const restarted = queue({ run: (prompt) => { started.push(prompt); return { id: "chat-two" }; } });
  await restarted.tick();
  assert.deepEqual(started, [planned.prompt]);
  assert.equal(restarted.list()[1].lastRun, daily.time);
});

test("restart does not catch up a missed run, and dispatch failures are visible", async (t) => {
  const { queue, time } = setup(t);
  const first = queue();
  first.add({ ...planned, time: baseline + minute });
  first.add({ ...planned, time: baseline + 2 * minute });
  first.close();
  time(baseline + minute + 1000);
  const second = queue({ run: () => { throw new Error("provider failure"); } });
  await second.tick();
  assert.deepEqual(second.list().map(({ status }) => status), ["missed", "scheduled"]);
  time(baseline + 2 * minute);
  await second.tick();
  assert.deepEqual(second.list().map(({ status }) => status), ["missed", "failed"]);
});
