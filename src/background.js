import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertNotRealHomeInTests } from "./projectpath.js";
import { canonicalProject, projectHash, legacyProjectHash } from "./projectid.js";

const POLL_MS = 10_000;
const RUN_WINDOW_MS = 60_000;
const DAY_MS = 86_400_000;
const MAX_ITEMS = 100;
const MAX_PROMPT = 4000;
const MAX_BYTES = 3 * 1024 * 1024;
const LOCK_RECOVERY_MS = 60_000;
const ID = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const STATES = new Set(["scheduled", "started", "failed", "missed", "interrupted", "paused"]);
// Consent to run a plan unattended is not forever: an older plan has to be scheduled (and so confirmed) again.
export const CONSENT_TTL_MS = 90 * DAY_MS;
// When consent was last given: plans made before consent was renewable use their creation time.
const consentTime = (item) => item.consentAt ?? item.created;
const consentExpired = (item, now) => now - consentTime(item) > CONSENT_TTL_MS;
// A claimed plan whose run never reported back (the process died, or hung) is shown as interrupted, not as started.
const PENDING_MS = 5 * 60_000;

// The folder a plan was consented for, by device and inode: another repository later placed at the same path differs.
function folderIdentity(repo) {
  try { const s = fs.statSync(repo, { bigint: true }); return `${s.dev}:${s.ino}`; } catch { return null; }
}
const FINAL_WRITE_TRIES = 12;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TOO_FAR = "Choose a first run within the next 90 days: consent to run a plan unattended lasts 90 days.";
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const missing = (error) => error.code === "ENOENT";
const timestamp = (value) => Number.isSafeInteger(value) && value > 0 && value < 8.64e15;
const privateOwner = (stat, mask) => process.platform === "win32" || (stat.uid === process.getuid() && !(stat.mode & mask));
const isInside = (parent, child) => {
  const relative = path.relative(parent, child);
  return relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
};

function parseTime(time) {
  if (typeof time === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(time)) return Date.parse(time);
  return time;
}

function nextDaily(time, after, clock) {
  const next = new Date(time);
  const [hour, minute, second, millisecond] = clock;
  next.setDate(next.getDate() + Math.max(1, Math.floor((after - time) / DAY_MS)));
  next.setHours(hour, minute, second, millisecond);
  if (next.getTime() <= after) {
    next.setDate(next.getDate() + 1);
    next.setHours(hour, minute, second, millisecond);
  }
  return next.getTime();
}

function openLock(lock) {
  try { return fs.openSync(lock, "wx", 0o600); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    try {
      const old = fs.lstatSync(lock);
      if (old.isFile() && privateOwner(old, 0o077) && old.size <= 20 && Date.now() - old.mtimeMs > LOCK_RECOVERY_MS) {
        const pid = Number(fs.readFileSync(lock, "utf8"));
        let dead = !Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff;
        if (!dead) {
          try { process.kill(pid, 0); }
          catch (failure) { dead = failure.code === "ESRCH"; }
        }
        if (dead && fs.lstatSync(lock).ino === old.ino) fs.unlinkSync(lock);
      }
      return fs.openSync(lock, "wx", 0o600);
    } catch (retry) {
      if (retry.code !== "EEXIST" && !missing(retry)) throw retry;
      throw fail("Background storage is busy. Try again shortly.", 409);
    }
  }
}

function validateEntry(entry) {
  return entry && ID.test(entry.id) && timestamp(entry.time) && timestamp(entry.created)
    && typeof entry.prompt === "string" && entry.prompt.trim() && entry.prompt.length <= MAX_PROMPT && !entry.prompt.includes("\0")
    && (entry.consentAt === undefined || timestamp(entry.consentAt))
    && (entry.identity === undefined || (typeof entry.identity === "string" && entry.identity.length <= 64))
    && (entry.lastError === undefined || entry.lastError === null || (typeof entry.lastError === "string" && entry.lastError.length <= 400))
    && (entry.pausedReason === undefined || entry.pausedReason === null || entry.pausedReason === "identity")
    && ["once", "daily"].includes(entry.repeat) && entry.consent === true && STATES.has(entry.status)
    && (entry.lastRun === null || timestamp(entry.lastRun))
    && [null, "started", "missed", "failed", "interrupted"].includes(entry.lastStatus)
    && (entry.pending === undefined || entry.pending === null
      || (Number.isSafeInteger(entry.pending.pid) && entry.pending.pid > 0 && timestamp(entry.pending.at)))
    && typeof entry.chatId === "string" && entry.chatId.length <= 256
    && Array.isArray(entry.clock) && entry.clock.length === 4
    && entry.clock.every((part, index) => Number.isInteger(part) && part >= 0 && part <= [23, 59, 59, 999][index]);
}

export class BackgroundQueue {
  #repo;
  #folder;
  #file;
  #legacy = null;
  #run;
  #busy;
  #now;
  #opened;
  #timer;
  #working = false;
  #closed = false;

  constructor({ repo, run, busy = () => false, now = Date.now, intervalMs = POLL_MS }) {
    fs.realpathSync(path.resolve(repo)); // the folder must exist
    this.#repo = canonicalProject(repo);
    this.#folder = path.join(os.homedir(), ".tokenwise-studio", "background");
    this.#file = path.join(this.#folder, projectHash(repo) + ".json");
    // Plans saved before paths were normalised sit under the old key: still readable, moved on the next save.
    const old = legacyProjectHash(repo);
    if (old) {
      let project;
      try { project = fs.realpathSync(path.resolve(repo)); } catch { project = null; }
      if (project) this.#legacy = { file: path.join(this.#folder, old + ".json"), project };
    }
    this.#run = run;
    this.#busy = busy;
    this.#now = now;
    this.#opened = now();
    if (intervalMs > 0) {
      this.#timer = setInterval(() => this.tick().catch(() => {}), intervalMs);
      this.#timer.unref();
    }
  }

  list() {
    const now = this.#now();
    return this.#read().map((item) => {
      let view = this.#stale(item, now) ? this.#interrupt({ ...item }) : item;
      // A plan whose folder is not the one it was consented for (or that predates that check) waits for a fresh consent.
      if (view.status === "scheduled" && !this.#sameFolder(view)) view = { ...view, status: "paused", pausedReason: "identity" };
      const { id, prompt, time, repeat, status, lastRun, lastStatus, chatId, lastError, pausedReason } = view;
      return { id, prompt, time, repeat, status, lastRun, lastStatus, chatId, lastError: lastError || null, pausedReason: pausedReason || null,
        consentAt: consentTime(view), consentExpired: consentExpired(view, now) };
    });
  }

  add(input = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw fail("Provide background plan settings.");
    const { prompt, time, repeat = "once", consent } = input;
    if (this.#closed) throw fail("This project’s background queue is closed.", 409);
    if (consent !== true) throw fail("Confirm that this background plan can use your configured model.");
    if (typeof prompt !== "string" || !prompt.trim() || prompt.trim().length > MAX_PROMPT || prompt.includes("\0")) {
      throw fail(`Enter a plan prompt between 1 and ${MAX_PROMPT} characters.`);
    }
    const schedule = parseTime(time);
    const now = this.#now();
    if (!timestamp(schedule) || schedule <= now) throw fail("Choose a date and time in the future.");
    if (schedule - now > CONSENT_TTL_MS) throw fail(TOO_FAR);
    if (!["once", "daily"].includes(repeat)) throw fail("Choose Once or Daily.");
    const date = new Date(schedule);
    const clock = [date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()];
    this.#change((items) => {
      if (items.length >= MAX_ITEMS) throw fail("Remove an older background plan before scheduling another.", 409);
      if (items.some((item) => item.status === "scheduled" && item.prompt === prompt.trim() && item.time === schedule && item.repeat === repeat)) {
        throw fail("That background plan is already scheduled.", 409);
      }
      items.push({
        id: randomUUID(), prompt: prompt.trim(), time: schedule, repeat, consent: true, created: now,
        clock, status: "scheduled", lastRun: null, lastStatus: null, chatId: "", identity: folderIdentity(this.#repo),
      });
      return true;
    });
    return this.list();
  }

  /**
   * Change a plan in one locked write. Changing what the plan does (its prompt or frequency), reviving a plan that is no
   * longer scheduled, or renewing an expired one needs fresh consent; moving the time of a valid plan does not.
   * The permission (plan-only) and the model are not stored per plan, so they cannot differ from what was consented to.
   */
  update(id, input = {}) {
    if (typeof id !== "string" || !ID.test(id)) throw fail("Invalid background plan ID.");
    if (!input || typeof input !== "object" || Array.isArray(input)) throw fail("Provide background plan settings.");
    if (this.#closed) throw fail("This project’s background queue is closed.", 409);
    const { prompt, time, repeat, consent } = input;
    if (prompt !== undefined && (typeof prompt !== "string" || !prompt.trim() || prompt.trim().length > MAX_PROMPT || prompt.includes("\0"))) {
      throw fail(`Enter a plan prompt between 1 and ${MAX_PROMPT} characters.`);
    }
    if (repeat !== undefined && !["once", "daily"].includes(repeat)) throw fail("Choose Once or Daily.");
    const schedule = time === undefined ? undefined : parseTime(time);
    const now = this.#now();
    if (schedule !== undefined && (!timestamp(schedule) || schedule <= now)) throw fail("Choose a date and time in the future.");
    this.#change((items) => {
      const item = items.find((entry) => entry.id === id);
      if (!item) throw fail("Background plan not found.", 404);
      if (item.pending) throw fail("This plan is running right now. Try again when it has finished.", 409);
      const nextPrompt = prompt === undefined ? item.prompt : prompt.trim();
      const nextRepeat = repeat === undefined ? item.repeat : repeat;
      const needsConsent = nextPrompt !== item.prompt || nextRepeat !== item.repeat || item.status !== "scheduled" || consentExpired(item, now)
        || !this.#sameFolder(item);
      if (needsConsent && consent !== true) throw fail("Confirm again that this background plan can use your configured model.", 400);
      const nextTime = schedule ?? item.time;
      if (nextTime <= now) throw fail("Choose a date and time in the future.");
      if (nextTime - (consent === true ? now : consentTime(item)) > CONSENT_TTL_MS) throw fail(TOO_FAR);
      if (items.some((other) => other !== item && other.status === "scheduled" && other.prompt === nextPrompt && other.time === nextTime && other.repeat === nextRepeat)) {
        throw fail("That background plan is already scheduled.", 409);
      }
      if (schedule !== undefined) {
        const date = new Date(schedule);
        item.clock = [date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()];
      }
      Object.assign(item, { prompt: nextPrompt, repeat: nextRepeat, time: nextTime, status: "scheduled", consent: true, pausedReason: null });
      if (consent === true) { item.consentAt = now; item.identity = folderIdentity(this.#repo); }
      return true;
    });
    return this.list();
  }

  remove(id) {
    if (typeof id !== "string" || !ID.test(id)) throw fail("Invalid background plan ID.");
    this.#change((items) => {
      const index = items.findIndex((item) => item.id === id);
      if (index < 0) throw fail("Background plan not found.", 404);
      items.splice(index, 1);
      return true;
    });
    return this.list();
  }

  async tick() {
    if (this.#closed || this.#working) return;
    this.#working = true;
    try {
      const now = this.#now();
      const before = this.#read();
      if (before.some((item) => this.#stale(item, now))) {
        this.#change((items) => {
          let changed = false;
          for (const item of items) if (this.#stale(item, now)) { this.#interrupt(item); changed = true; }
          return changed;
        });
      }
      if (!before.some((item) => item.status === "scheduled" && item.time <= now)) return;
      let claim;
      this.#change((items) => {
        const due = items.filter((item) => item.status === "scheduled" && item.time <= now)
          .sort((a, b) => a.time - b.time);
        let changed = false;
        for (const item of due) {
          if (consentExpired(item, now)) {
            // Expired consent: never run it, and a daily plan stops instead of repeating.
            item.lastStatus = "missed";
            item.status = "missed";
            changed = true;
          } else if (!this.#sameFolder(item)) {
            // Another repository now sits at this path (or the plan predates the check): never run it unasked.
            item.status = "paused";
            item.pausedReason = "identity";
            changed = true;
          } else if (item.time < this.#opened || now - item.time >= RUN_WINDOW_MS) {
            this.#advance(item, "missed", now);
            changed = true;
          } else if (!claim && !this.#busy()) {
            this.#advance(item, "started", now);
            item.lastRun = now;
            item.chatId = "";
            item.pending = { pid: process.pid, at: now };
            item.lastError = null;
            claim = { id: item.id, prompt: item.prompt };
            changed = true;
          }
        }
        return changed;
      });
      if (!claim) return;
      let chat;
      let failed = false;
      let reason = "";
      try { chat = await this.#run(claim.prompt, { repo: this.#repo }); }
      catch (error) { failed = true; reason = String(error?.message || error || "").slice(0, 300); }
      // The lock can be busy for a moment; a plan that did start must not end up shown as interrupted, so retry.
      await this.#changeRetry((items) => {
        const item = items.find(({ id, lastRun }) => id === claim.id && lastRun === now);
        if (!item) return false;
        item.pending = null;
        if (failed) {
          item.lastStatus = "failed";
          item.lastError = reason || null;
          if (item.repeat === "once") item.status = "failed";
        } else if (typeof chat?.id === "string") {
          item.chatId = chat.id.slice(0, 256);
        }
        return true;
      });
    } finally {
      this.#working = false;
    }
  }

  async #changeRetry(update) {
    for (let attempt = 1; ; attempt++) {
      try { return this.#change(update); }
      catch (error) {
        if (error?.status !== 409 || attempt >= FINAL_WRITE_TRIES) throw error;
        await sleep(Math.min(50 * attempt, 400));
      }
    }
  }

  #sameFolder(item) {
    const now = folderIdentity(this.#repo);
    return !!now && item.identity === now;
  }

  close() {
    this.#closed = true;
    clearInterval(this.#timer);
  }

  #stale(item, now) {
    const p = item.pending;
    if (!p) return false;
    if (now - p.at > PENDING_MS) return true;
    if (p.pid === process.pid) return false;
    try { process.kill(p.pid, 0); return false; }
    catch (error) { return error.code === "ESRCH"; }
  }

  #interrupt(item) {
    item.pending = null;
    item.lastStatus = "interrupted";
    if (item.repeat === "once") item.status = "interrupted";
    return item;
  }

  #advance(item, outcome, now) {
    item.lastStatus = outcome;
    if (item.repeat === "once") item.status = outcome;
    else {
      const next = nextDaily(item.time, now, item.clock);
      if (timestamp(next)) item.time = next;
      else item.status = outcome;
    }
  }

  #safeFolder(create) {
    assertNotRealHomeInTests();
    const home = fs.realpathSync(os.homedir());
    if (isInside(this.#repo, path.join(home, ".tokenwise-studio", "background"))) {
      throw fail("Background storage must be outside the project folder.", 409);
    }
    const parent = path.dirname(this.#folder);
    for (const [folder, mode] of [[parent, 0o022], [this.#folder, 0o077]]) {
      if (create) {
        try { fs.mkdirSync(folder, { mode: 0o700 }); }
        catch (error) { if (error.code !== "EEXIST") throw error; }
      }
      const stat = fs.lstatSync(folder);
      if (!stat.isDirectory() || !privateOwner(stat, mode)) throw fail("Unsafe background storage directory.", 500);
    }
  }

  #read() { return this.#readAll().items; }

  // Plans under the old key are merged into the current file (never dropped), without duplicates.
  #readAll() {
    let current = null;
    try { current = this.#readFile(this.#file, this.#repo); }
    catch (error) { if (!missing(error)) throw error; }
    let old = null;
    if (this.#legacy) {
      try { old = this.#readFile(this.#legacy.file, this.#legacy.project); }
      catch (error) { if (!missing(error) && !current) throw error; }
    }
    if (!old) return { items: current || [], mergedLegacy: !this.#legacy };
    const items = [...(current || [])];
    for (const entry of old) {
      const same = items.some((other) => other.id === entry.id
        || (other.status === "scheduled" && entry.status === "scheduled" && other.prompt === entry.prompt && other.time === entry.time && other.repeat === entry.repeat));
      if (!same && items.length < MAX_ITEMS) items.push(entry);
    }
    return { items, mergedLegacy: true };
  }

  #readFile(file, project) {
    let fd;
    try {
      this.#safeFolder(false);
      fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.nlink > 1 || stat.size > MAX_BYTES || !privateOwner(stat, 0o077)) {
        throw fail("Unsafe background storage file.", 500);
      }
      let data;
      try { data = JSON.parse(fs.readFileSync(fd, "utf8")); }
      catch { throw fail("Could not read the background plans.", 500); }
      if (data?.project !== project || !Array.isArray(data.items) || data.items.length > MAX_ITEMS
          || !data.items.every(validateEntry) || new Set(data.items.map(({ id }) => id)).size !== data.items.length) {
        throw fail("Invalid background plan storage.", 500);
      }
      return data.items;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  #change(update) {
    this.#safeFolder(true);
    const lock = this.#file + ".lock";
    const fd = openLock(lock);
    try {
      fs.writeFileSync(fd, String(process.pid));
      const { items, mergedLegacy } = this.#readAll();
      if (!update(items)) return;
      const file = `${this.#file}.${randomUUID()}.tmp`;
      try {
        fs.writeFileSync(file, JSON.stringify({ project: this.#repo, items }), { flag: "wx", mode: 0o600 });
        fs.renameSync(file, this.#file);
        if (this.#legacy && mergedLegacy) fs.rmSync(this.#legacy.file, { force: true });
      } finally {
        fs.rmSync(file, { force: true });
      }
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lock);
    }
  }
}

/**
 * Projects (other than those already open) that have plans waiting to run, found from the plan files in the user's own
 * state. A project qualifies only when its folder still exists and is the same folder the file was written for, a plan is
 * scheduled, and its consent is stored and has not expired. A broken or foreign file is skipped, never an error.
 */
export function scheduledProjects({ now = Date.now(), limit = 24 } = {}) {
  assertNotRealHomeInTests();
  const folder = path.join(os.homedir(), ".tokenwise-studio", "background");
  let names;
  try {
    const stat = fs.lstatSync(folder);
    if (!stat.isDirectory() || !privateOwner(stat, 0o077)) return [];
    names = fs.readdirSync(folder);
  } catch { return []; }
  const found = [];
  for (const name of names.sort()) {
    if (found.length >= limit) break;
    const match = /^([a-f\d]{64})\.json$/.exec(name);
    if (!match) continue;
    let fd;
    try {
      fd = fs.openSync(path.join(folder, name), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.nlink > 1 || stat.size > MAX_BYTES || !privateOwner(stat, 0o077)) continue;
      const data = JSON.parse(fs.readFileSync(fd, "utf8"));
      const project = data?.project;
      if (typeof project !== "string" || !path.isAbsolute(project) || projectHash(project) !== match[1]) continue;
      if (canonicalProject(project) !== project || !fs.statSync(project).isDirectory()) continue;
      if (!Array.isArray(data.items) || data.items.length > MAX_ITEMS || !data.items.every(validateEntry)) continue;
      if (data.items.some((item) => item.status === "scheduled" && !consentExpired(item, now))) found.push(project);
    } catch { /* a broken file or folder must not stop the others */ }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
  }
  return found;
}
