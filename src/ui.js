#!/usr/bin/env node
// tokenwise studio web UI + API. Usage: tokenwise-studio-ui [repo-path] [--port 4777]
// Binds to 127.0.0.1 only.
import "./env-init.js"; // must stay first: loads API keys / PATH from the login shell
import { platformFeatures } from "./platform.js";
import { pendingBrowserNotices, noticeCenter, markNoticesRead, reportFocus, startNotifyPump } from "./notify.js";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, addUntrustedDir } from "./process.js";
import { fileURLToPath, pathToFileURL } from "node:url";
import { saveUpload, resolveUpload, UPLOAD_BODY_LIMIT } from "./uploads.js";
import { readMemory, changeMemory } from "./project-memory.js";
import { BackgroundQueue, scheduledProjects } from "./background.js";
import { historyAction } from "./history.js";
import { hasAstra } from "./workers.js";
import { resumeTurn } from "./resume.js";
import { LocalRoom } from "./local-room.js";
import { Jobs, gitSetupPreview, setupGit } from "./jobs.js";
import { Chats, pickOrchestrator, modelToOrchAgent } from "./orchestrator.js";
import { findAgy, syncGeminiMcp, readAgyMcpState } from "./antigravity.js";
import { normalize } from "./events.js";
import { limits } from "./limits.js";
import { quotaUsed } from "../ui/auto-route.js";
import { claudePacing, getCooldown } from "./fallback.js";
import { doctor, doctorAsync, doctorSnapshot, clearDoctorCache, DOCTOR_AGENTS } from "./doctor.js";
import { startSignin } from "./signin.js";
import { loadTeam, saveTeam, teamOptions, geminiFamilies } from "./team.js";
import { loadProfiles, saveProfiles, hasLegacyProfiles, readLegacyProfiles, importLegacyProfiles } from "./profiles.js";
import { projectKey, sameProject } from "./projectid.js";
import { CATALOG } from "./models.js";
import { MENTIONS } from "../ui/mentions.js";
import { listFreeModels } from "./freechat.js";
import { cursorModels, cursorModelsSnapshot, cursorModelsAsync } from "./cursor.js";
import { checkFreeConnection } from "./provider-health.js";
import { loadSettings, saveSettings, settingsInfo } from "./settings.js";
import { exportChat, backupAll } from "./export.js";
import { loadInstructions, instructionsPath, workerNotes, INSTRUCTIONS_CAP, INSTRUCTIONS_FILE } from "./instructions.js";
import { listConnections, saveConnection, deleteConnection, testConnection, runConnectedChat } from "./connections.js";
import { aggregateUsage, RATES } from "./usage.js";
import { resolveJobImage, imageType } from "./jobimages.js";
import { runTests, testRunning, testTail, detectTestCommand, loadTestOverride, loadLintOverride, saveTestConfig, isTestConfigConfirmed, runCombinedCheck, loadCombinedCheck, combinedCheckRunning, combinedTail } from "./testrun.js";
import { createSnapshot } from "./snapshots.js";
import { currentVersion, installSource, latestVersion, cachedLatest, compareVersions } from "./version.js";
import { runAutoUpdate, readyFor, readUpdateState, needsAppSetup, runSetup, quitStudioServers, logUpdate } from "./autoupdate.js";
import { parseStudioErrors, formatStudioPrompt, findRojoProject } from "./studiolog.js";
import { getRobloxStudioStatus, locateStudioMcp } from "./studiomcp.js";
import { resolvePlaytestImage, formatPlaytestFixPrompt } from "./playtest.js";
import { listRepoFiles, readRepoTextFile, resolveRepoImage, worktreeDiff, splitDiff, chatFiles } from "./workspace.js";
import { projectProblem, assertNotRealHomeInTests } from "./projectpath.js";
import { prPreconditions, commitAndOpenPr, selectAppliedJobs, formatChangesBy, pushCurrentBranch } from "./pr.js";
import { notify, prNotice } from "./notify.js";
import { startShootout, listShootouts, getShootout, pickShootout, discardShootout, pruneExpiredShootouts } from "./shootout.js";
import { loadFolders, saveFolders, applyFolderAction } from "./folders.js";
import { recentProjectChats } from "./recent-chats.js";
import { projectRuntime, rememberRuntime, anyProjectBusy } from "./project-runtimes.js";
import { searchChats } from "./search.js";


const htmlPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "ui", "index.html");
const i18nPath = path.join(path.dirname(htmlPath), "i18n.js");
const citationsPath = path.join(path.dirname(htmlPath), "citations.js");
const workspacePath = path.join(path.dirname(htmlPath), "workspace.js");
const dictationPath = path.join(path.dirname(htmlPath), "dictation.js");
const mentionsPath = path.join(path.dirname(htmlPath), "mentions.js");
const sidebarPath = path.join(path.dirname(htmlPath), "sidebar.js");
const palettePath = path.join(path.dirname(htmlPath), "palette.js");
// The version this process was started with. package.json on disk changes under a long-running server
// when it is upgraded, so the page and the app compare against this, not against the file.
const LOADED_VERSION = currentVersion();
export const hooks = { exit: (code) => process.exit(code) }; // replaced in tests
let repo, jobs, chats; // current project; replaced by POST /api/project
let serverChatOpts = {};
let serverPrOpts = {};
let serverStudioOpts = {};
let serverJobsOpts = {};
let runtimeOptions = {};

const RECENTS = path.join(os.homedir(), ".tokenwise-studio", "recents.json");
function recents() {
  try {
    const r = JSON.parse(fs.readFileSync(RECENTS, "utf8"));
    return Array.isArray(r) ? r.filter((x) => typeof x === "string" && !projectProblem(x, { allowTemp: !!process.env.NODE_TEST_CONTEXT })) : [];
  } catch { return []; }
}
function remember(p) {
  assertNotRealHomeInTests();
  const list = [p, ...recents().filter((x) => x !== p)].slice(0, 8);
  try { fs.mkdirSync(path.dirname(RECENTS), { recursive: true }); fs.writeFileSync(RECENTS, JSON.stringify(list, null, 2)); } catch {}
  return list;
}
let lastPrunedAt = 0;
function maybePruneShootouts(force = false) {
  if (!jobs) return;
  const now = Date.now();
  if (!force && now - lastPrunedAt < 5 * 60 * 1000) return;
  lastPrunedAt = now;
  try { pruneExpiredShootouts(jobs, { now }); } catch {}
}
let localRoom, background;
// Every project opened in this process keeps its own Jobs, Chats, Local Room and background queue, so switching the
// window never closes another project's schedules or wipes its room. Insertion order = least recently used first.
const MAX_PROJECTS = 24, MAX_ROOMS = 6;
const projects = new Map();
let serverBgOpts = {};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
function contextBusy(c) {
  if (!c.jobs || !c.chats) return false;
  if (c.localRoom?.busy || c.jobs.running.size || c.jobs.testing.size || c.jobs.combinedChecking?.active || c.chats.running.size) return true;
  try { return c.jobs.list().some((j) => j.status === "running" && (!j.pid || alive(j.pid))); } catch { return false; }
}
// A project folder that was deleted and recreated (or whose state folder was) is a different folder under the same name:
// the context built for the old one points at files that are gone.
const statId = (f) => { try { const st = fs.statSync(f); return `${st.dev}:${st.ino}`; } catch { return null; } };
const identOf = (repoPath, home) => ({ repo: statId(repoPath), home: statId(home) });
const contextStale = (c) => !!c && (c.ident.repo !== statId(c.repo) || c.ident.home !== statId(c.jobs.home));
/** Everything one project needs, built in locals: if anything throws nothing global has changed yet. */
function buildProject(p) {
  let ctx, bg;
  try {
    const j = new Jobs(p, serverJobsOpts);
    const c = new Chats(j, serverChatOpts);
    ctx = { key: projectKey(p), repo: p, jobs: j, chats: c, localRoom: new LocalRoom(), background: null, closed: false, ident: identOf(p, j.home) };
    bg = new BackgroundQueue({
      repo: p,
      ...serverBgOpts,
      busy: () => ctx.closed || contextBusy(ctx) || loadSettings().orchFallback === "ask",
      // A run is bound to this project's own chats: a closed context or a repo that is not this project is refused.
      run: (message, info) => {
        if (ctx.closed || !sameProject(info?.repo, ctx.repo) || !sameProject(c.jobs.repo, ctx.repo)) throw new Error("Project changed");
        return c.send({ message, permissionMode: "plan-only", fullAuto: true, unattended: true });
      },
    });
    ctx.background = bg;
    return ctx;
  } catch (error) {
    try { bg?.close(); } catch {}
    try { ctx?.localRoom.stop(); } catch {}
    throw error;
  }
}
function closeProject(c) {
  c.closed = true;
  try { c.background?.close(); } catch {}
  try { c.localRoom?.stop(); } catch {}
}
function closeAllProjects() {
  for (const c of projects.values()) closeProject(c);
  projects.clear();
  localRoom = background = undefined;
}
/** Open projects of this server process (for tests and diagnostics). */
export const openProjects = () => [...projects.values()];
export const anyContextBusy = () => [...projects.values()].some(contextBusy);
const hasSchedule = (c) => { try { return c.background.list().some((i) => i.status === "scheduled"); } catch { return false; } };
const hasTranscript = (c) => { try { const r = c.localRoom.snapshot(); return r.status !== "idle" || r.messages.length > 0; } catch { return false; } };
function trimProjects() {
  const active = projects.get(projectKey(repo));
  // Too many projects: drop the oldest idle ones with nothing scheduled. Active, busy and scheduled ones stay.
  for (const [key, c] of projects) {
    if (projects.size <= MAX_PROJECTS) break;
    if (c === active || contextBusy(c) || hasSchedule(c)) continue;
    closeProject(c); projects.delete(key);
  }
  // Too many remembered Local Room transcripts: forget the oldest idle ones.
  let rooms = [...projects.values()].filter(hasTranscript);
  for (const c of rooms) {
    if (rooms.length <= MAX_ROOMS) break;
    if (c === active || c.localRoom.busy) continue;
    c.localRoom.stop(); c.localRoom.clear(); rooms = rooms.filter((x) => x !== c);
  }
}
/**
 * After a start, also run the plans of projects that were not opened in this process. Only the schedule is loaded: the
 * window keeps showing its own project. A project that cannot be built is skipped, never a start-up failure.
 * Runs that came due while the server was off are marked missed by the queue, never run in a burst, and the file claim
 * under the queue's lock keeps a plan from running in two processes.
 */
export function loadScheduledProjects() {
  let candidates = [];
  try { candidates = scheduledProjects(); } catch { return []; }
  const loaded = [];
  for (const p of candidates) {
    if (projects.size >= MAX_PROJECTS - 1) break;
    const key = projectKey(p);
    if (projects.has(key)) continue;
    try {
      const ctx = buildProject(p);
      addUntrustedDir(p);
      projects.set(key, ctx);
      loaded.push(key);
    } catch { /* one broken project cannot stop the others */ }
  }
  return loaded;
}
/** Open a project and make it the one the window shows; earlier projects keep running in the background. */
function openProject(p) {
  const key = projectKey(p);
  let ctx = projects.get(key);
  const old = ctx && contextStale(ctx) ? ctx : null;
  if (old) ctx = null;
  ctx ||= buildProject(p); // may throw: no global is touched before it succeeds
  if (old) { closeProject(old); projects.delete(key); }
  addUntrustedDir(p);
  projects.delete(key);
  projects.set(key, ctx);
  repo = ctx.repo; jobs = ctx.jobs; chats = ctx.chats; localRoom = ctx.localRoom; background = ctx.background;
  trimProjects();
  lastPrunedAt = 0;
  maybePruneShootouts(true);
  remember(repo);
}
function combinedCheckInfo() {
  const c = loadCombinedCheck(jobs);
  if (!c) return null;
  const running = combinedCheckRunning(jobs);
  const tail = combinedTail(jobs) || c.tail || "";
  const status = c.status === "running" && !running ? "error" : c.status;
  return { ...c, status, tail };
}
function robloxInfo() {
  if (process.platform !== "darwin") return { enabled: false, rojo: false, projectFile: null, studioMcpFound: false };
  const rojo = findRojoProject(repo);
  const bin = serverStudioOpts.studioMcpPath || locateStudioMcp().found;
  return { enabled: process.platform === "darwin" && !!loadSettings().playtestEnabled, rojo: !!rojo, projectFile: rojo?.file || null, studioMcpFound: !!bin };
}
// Smart Budget for the UI: whether it is on, its threshold and the plan usage it compares against, so the page can apply
// it to a manual turn too (only when the user did not hand-pick the model: budgetRoute never runs on a hand-picked one).
let budgetUsage = { home: "", at: 0, value: null };
function smartBudgetInfo() {
  const s = loadSettings();
  const info = { enabled: !!s.smartBudget, threshold: s.smartThreshold, turnBudget: s.turnBudget, usage: null, quota: null };
  if (!info.enabled && !s.autoAstra) return info;
  if (budgetUsage.home !== jobs.home || Date.now() - budgetUsage.at > 15_000) {
    let all = null;
    try { all = limits(jobs.home); } catch {}
    budgetUsage = { home: jobs.home, at: Date.now(), value: all && { claude: all.claude, codex: all.codex } };
  }
  info.usage = budgetUsage.value;
  info.quota = budgetUsage.value ? { claude: quotaUsed("claude", budgetUsage.value), codex: quotaUsed("codex", budgetUsage.value) } : null;
  return info;
}
const state = () => {
  maybePruneShootouts(false);
  return {
    version: LOADED_VERSION, platform: process.platform, features: platformFeatures(), notifications: pendingBrowserNotices(repo), notices: noticeCenter(repo, { limit: 40 }), repo, project: { path: repo, name: path.basename(repo), isGit: jobs.isGit(), ...projectGit() }, recents: recents(), chats: chats.list(), recentChats: recentProjectChats(recents(), repo),
    folders: loadFolders(jobs.home),
    jobs: jobs.list().map(({ test, applyPost, ...j }) => (test ? { ...j, test: { ...test, tail: undefined } } : j)),
    shootouts: listShootouts(jobs),
    combinedCheck: combinedCheckInfo(),
    roblox: robloxInfo(),
    astraAvailable:hasAstra(),
    team: (({ mode, preset, allow }) => ({ mode, preset, astra:!!allow?.astra }))(loadTeam(jobs.home)),
    smartBudget: smartBudgetInfo(),
  };
};

const gitIn = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
let gitHomeCache = { key: "", at: 0, value: { branch: "", dirty: false } };
function projectGit() {
  if (!jobs?.isGit()) return { branch: "", dirty: false };
  if (gitHomeCache.key === repo && Date.now() - gitHomeCache.at < 4000) return gitHomeCache.value;
  let value = { branch: "", dirty: false };
  try {
    const branch = gitIn("rev-parse", "--abbrev-ref", "HEAD").trim();
    value = { branch: branch === "HEAD" ? "" : branch, dirty: gitIn("status", "--porcelain", "-uno").trim().length > 0 };
  } catch {}
  gitHomeCache = { key: repo, at: Date.now(), value };
  return value;
}
const staged = () => { try { return gitIn("diff", "--cached", "--name-only").split("\n").filter(Boolean); } catch { return []; } };

function jobTimeline(id, from = 0) {
  const j = jobs.get(id);
  const f = jobs.file(id, "log");
  if (!fs.existsSync(f)) return { items: [], next: 0 };
  const all = fs.readFileSync(f, "utf8").split("\n").filter(Boolean);
  const items = [];
  for (const l of all.slice(from)) {
    try { const e = JSON.parse(l); for (const it of normalize(j.agent, e, j.cwd)) items.push({ t: e.t, ...it }); } catch {}
  }
  return { items, next: all.length };
}

function chatTimeline(id, from = 0) {
  const { entries, next } = chats.log(id, from);
  const items = [];
  for (const e of entries) {
    if (e.stream === "user") { items.push({ t: e.t, kind: "user", text: e.line, images: e.images || [], ...(e.mentions?.length ? { mentions: e.mentions } : {}), turn: e.turn }); continue; }
    for (const it of normalize(e.agent || "claude", e, repo)) items.push({ t: e.t, turn: e.turn, ...it });
  }
  return { items, next };
}

// Instructions file state for Settings and the editor drawer. `text` is what the editor shows (the whole file).
const MAX_INSTRUCTIONS_WRITE = 256 * 1024;
function instructionsInfo() {
  const loaded = loadInstructions(repo);
  let text = "", exists = false;
  for (const rel of [INSTRUCTIONS_FILE, ".tokenwise-studio/instructions.md"]) {
    try {
      const f = path.join(repo, rel), st = fs.lstatSync(f);
      if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_INSTRUCTIONS_WRITE) continue;
      if (rel === INSTRUCTIONS_FILE) exists = true;
      const t = fs.readFileSync(f, "utf8");
      if (rel === INSTRUCTIONS_FILE || t.trim()) { text = t; break; }
    } catch {}
  }
  return { path: instructionsPath(repo), file: INSTRUCTIONS_FILE, exists, text, cap: INSTRUCTIONS_CAP,
    loaded: !!loaded, source: loaded ? loaded.rel : null, bytes: loaded ? loaded.bytes : 0, truncated: !!loaded?.truncated, workerNotes: !!workerNotes(loaded) };
}

// HTML must never be framed by another site (clickjacking the approve/apply buttons).
export const FRAME_HEADERS = Object.freeze({ "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY" });
const send = (res, code, body, type = "application/json") => {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store", ...(type.startsWith("text/html") ? FRAME_HEADERS : {}) });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
};
const readBody = (req, limit = 1024 * 1024) => new Promise((resolve, reject) => {
  const chunks = []; let size = 0, exceeded = false;
  req.on("data", (c) => {
    size += c.length;
    if (size > limit) { if (!exceeded) reject(new Error("request body too large")); exceeded = true; chunks.length = 0; }
    else if (!exceeded) chunks.push(c);
  });
  req.on("error", reject);
  req.on("end", () => {
    if (exceeded) return;
    try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
    catch { reject(new Error("invalid JSON")); }
  });
});

// Only answer requests addressed to this machine (blocks DNS rebinding), and require a custom
// header plus a local Origin on every state-changing request (blocks CSRF from other websites:
// browsers can't send a custom header cross-origin without a CORS preflight, which we never grant).
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
// GET /api/* has side effects too (doctor starts CLIs, models probes free APIs), so a cross-site <img>/<script>
// must not trigger it: browsers label such requests Sec-Fetch-Site: cross-site/same-site. Accept same-origin and
// user-typed (none) requests, or any client that sends x-tokenwise (our app shells and the CLI).
export function allowed(req) {
  if (!LOCAL_HOST.test(req.headers.host || "")) return false;
  if (req.method === "GET" || req.method === "HEAD") {
    if (!String(req.url || "").startsWith("/api/")) return true;
    if (req.headers["x-tokenwise"] === "1") return true;
    const site = req.headers["sec-fetch-site"];
    if (site === "same-origin" || site === "none") return true;
    if (site === undefined && req.headers.referer) {
      try {
        const ref = new URL(req.headers.referer);
        return (ref.protocol === "http:" || ref.protocol === "https:") && ref.host === req.headers.host;
      } catch { return false; }
    }
    return false;
  }
  if (req.headers["x-tokenwise"] !== "1") return false;
  const origin = req.headers.origin;
  if (origin) { try { if (!LOCAL_HOST.test(new URL(origin).host)) return false; } catch { return false; } }
  return true;
}

// Benchmark table (src/benchmarks.json): read fresh each time so edits show up without a restart.
function loadBenchmarks() {
  try { return JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "benchmarks.json"), "utf8")); }
  catch { return null; }
}

// Who would orchestrate the next message right now. pickOrchestrator runs CLI sign-in checks,
// so the answer is cached briefly per model/effort.
const orchCache = new Map();
const CODEX_ORCH_MODELS = ["sol", "terra", "luna", "astra"];
const GEMINI_ORCH_MODELS = ["hydrogen", "argon", "neon", "carbon"];
function orchestratorNow(model, effort) {
  if (!["low", "medium", "high", "xhigh"].includes(effort)) effort = "medium";
  const settings = loadSettings();
  if (settings.freeMode) {
    const p = pickOrchestrator(jobs.home, model || "free", effort);
    const cd = getCooldown(p.agent);
    return { agent: p.agent, model: p.model, effort: p.effort, from: p.from || null, reason: p.reason || null, isLimit: false, explicit: false, freeMode: true, pacing: null, cooldown: cd ? { until: cd.until, reason: cd.reason } : null };
  }
  if (CODEX_ORCH_MODELS.includes(model)) {
    const cd = getCooldown("codex");
    return { agent: "codex", model, effort, reason: null, explicit: true, freeMode: false, pacing: null, cooldown: cd ? { until: cd.until, reason: cd.reason } : null };
  }
  if (GEMINI_ORCH_MODELS.includes(model)) {
    const cd = getCooldown("gemini");
    return { agent: "gemini", model, effort, reason: null, explicit: true, freeMode: false, pacing: null, cooldown: cd ? { until: cd.until, reason: cd.reason } : null };
  }
  if (model === "free" || model === "auto" || (typeof model === "string" && model.includes(":"))) {
    const cd = getCooldown("free");
    return { agent: "free", model: model === "free" ? "auto" : model, effort, reason: null, explicit: true, freeMode: false, pacing: null, cooldown: cd ? { until: cd.until, reason: cd.reason } : null };
  }
  if (model === "local") {
    const cd = getCooldown("local");
    return { agent: "local", model: "local", effort, reason: null, explicit: true, freeMode: false, pacing: null, cooldown: cd ? { until: cd.until, reason: cd.reason } : null };
  }
  if (!["opus", "sonnet", "haiku"].includes(model)) model = "opus";
  const key = `${jobs.home}|${model}|${effort}|${settings.freeMode ? 1 : 0}`, hit = orchCache.get(key);
  let base;
  if (hit && Date.now() - hit.at < 5_000) {
    base = hit.v;
  } else {
    const p = pickOrchestrator(jobs.home, model, effort);
    base = { agent: p.agent, model: p.model, effort: p.effort, from: p.from || null, reason: p.reason || null, isLimit: !!p.isLimit, freeMode: false };
    orchCache.set(key, { at: Date.now(), v: base });
  }
  const pacing = base.agent === "claude" ? claudePacing(jobs.home) : null;
  const cd = getCooldown(base.agent);
  return { ...base, pacing, cooldown: cd ? { until: cd.until, reason: cd.reason } : null };
}

// Profiles live in the user's own state. `legacyProfiles` says an old <repo>/.tokenwise-studio/profiles.json exists: it is
// ignored (a cloned repo must not plant lead instructions), so the UI can offer to import it deliberately.
function profilesPayload() {
  return { profiles: loadProfiles(repo), legacyProfiles: hasLegacyProfiles(repo) };
}

function settingsPayload() {
  return { ...settingsInfo(), agyInstalled: !!findAgy(), agyMcp: readAgyMcpState() };
}

// Update check for the sidebar: cached answer if fresh, else kick off a background check and answer latest:null.
let versionCheck = null;
function versionInfo() {
  const current = currentVersion(), source = installSource(), settings = loadSettings();
  const base = { current, loaded: LOADED_VERSION, source, autoUpdate: settings.autoUpdate, autoUpdateNote: settings.autoUpdateNoteSeen === false, ready: readyFor(LOADED_VERSION), autoFailed: !!readUpdateState().autoFailed };
  if (!settings.updateCheck) return { ...base, latest: null, updateAvailable: false, disabled: true };
  const c = cachedLatest();
  if (!c && !versionCheck) versionCheck = latestVersion().catch(() => null).finally(() => { versionCheck = null; });
  return { ...base, latest: c ? c.version : null, updateAvailable: !!c && compareVersions(c.version, current) > 0 };
}

/** Is anything running in this project: a job, a test run, a check, an orchestrator turn? */
export function studioBusy() {
  return contextBusy({ jobs, chats, localRoom });
}

// Background auto-update (Settings > Updates). Checks soon after start, then hourly; the 24h limit lives in update.json.
let autoTimer = null;
export function startAutoUpdater({ firstDelayMs = 60_000, everyMs = 3600_000 } = {}) {
  if (autoTimer || process.env.TOKENWISE_NO_AUTOUPDATE === "1") return;
  const tick = async () => {
    const r = await runAutoUpdate({ busy: () => studioBusy() || anyContextBusy() || anyProjectBusy() });
    if (r.action === "failed") logUpdate(`auto-update of ${r.version} failed; will try again in 24h`);
  };
  const first = setTimeout(() => { tick(); autoTimer = setInterval(tick, everyMs); autoTimer.unref?.(); }, firstDelayMs);
  first.unref?.();
  autoTimer = first;
}

// Exit after the response has been flushed (graceful: servers.json is cleaned by the exit hook).
const exitSoon = (res) => { res.on?.("finish", () => setTimeout(() => hooks.exit(0), 100)); setTimeout(() => hooks.exit(0), 1500).unref?.(); };

export function initServer({ repo: start, summarize, spawn, chatFn, freeRunner, exec, studioStatus, studioMcpPath, proxyScript, playtestDir, playtestDiscardGraceMs, background: backgroundOpts, signinRunner } = {}) {
  closeAllProjects(); // a fresh server setup: nothing from an earlier one (other options, other tests) is reused
  serverBgOpts = backgroundOpts && typeof backgroundOpts === "object" ? backgroundOpts : {};
  runtimeOptions = { summarize, spawn, chatFn, freeRunner, exec, studioStatus, studioMcpPath, proxyScript, playtestDir, playtestDiscardGraceMs, signinRunner };
  serverChatOpts = {
    ...(summarize ? { summarize } : {}),
    ...(spawn ? { spawn } : {}),
    ...(chatFn ? { chatFn } : {}),
    ...(freeRunner ? { freeRunner } : {}),
  };
  serverPrOpts = exec ? { exec } : {};
  serverStudioOpts = {
    ...(exec ? { exec } : {}),
    ...(studioStatus ? { studioStatus } : {}),
    ...(studioMcpPath ? { studioMcpPath } : {}),
  };
  serverJobsOpts = {
    ...(proxyScript ? { proxyScript } : {}),
    ...(playtestDir ? { playtestDir } : {}),
    ...(playtestDiscardGraceMs !== undefined ? { playtestDiscardGraceMs } : {}),
  };
  openProject(path.resolve(start || process.cwd()));
  if (!process.env.NODE_TEST_CONTEXT) void doctorAsync().catch(() => {});
}

export const handler = async (req, res) => {
  if (!allowed(req)) return send(res, 403, { error: "forbidden" });
  const url = new URL(req.url, "http://x");
  const from = Number(url.searchParams.get("from") || 0);
  const m = url.pathname.match(/^\/api\/([\w-]+)(?:\/([\w-]+))?$/);
  try {
    if (url.pathname === "/") return send(res, 200, fs.readFileSync(htmlPath, "utf8"), "text/html; charset=utf-8");
    if (["/history.css","/live-preview.css","/intelligence.css","/studio.css","/hub.css", "/settings.css", "/local-room.css", "/task-modes.css", "/mission.css"].includes(url.pathname)) return send(res, 200, fs.readFileSync(path.join(path.dirname(htmlPath), url.pathname.slice(1)), "utf8"), "text/css; charset=utf-8");
    if (url.pathname === "/i18n.js") return send(res, 200, fs.readFileSync(i18nPath, "utf8"), "application/javascript; charset=utf-8");
    if (url.pathname === "/citations.js") return send(res, 200, fs.readFileSync(citationsPath, "utf8"), "application/javascript; charset=utf-8");
    if (url.pathname === "/workspace.js") return send(res, 200, fs.readFileSync(workspacePath, "utf8"), "application/javascript; charset=utf-8");
    if (url.pathname === "/mentions.js") return send(res, 200, fs.readFileSync(mentionsPath, "utf8"), "application/javascript; charset=utf-8");
    if (url.pathname === "/dictation.js") return send(res, 200, fs.readFileSync(dictationPath, "utf8"), "application/javascript; charset=utf-8");
    if (["/history.js","/live-preview.js","/intelligence.js","/voice.js","/crew.js", "/workflows.js", "/hub.js", "/local-room.js", "/auto-route.js", "/task-modes.js", "/providers.js", "/connections.js", "/settings.js", "/team.js", "/apis.js", "/turn-facts.js", "/preferences.js", "/mission.js", "/arena.js", "/background.js"].includes(url.pathname)) return send(res, 200, fs.readFileSync(path.join(path.dirname(htmlPath), url.pathname.slice(1)), "utf8"), "application/javascript; charset=utf-8");
    if (url.pathname === "/sidebar.js") return send(res, 200, fs.readFileSync(sidebarPath, "utf8"), "application/javascript; charset=utf-8");
    if (url.pathname === "/palette.js") return send(res, 200, fs.readFileSync(palettePath, "utf8"), "application/javascript; charset=utf-8");
    // Provider logos (unmodified lobe-icons SVGs, see assets/providers/NOTICE.md). Names are whitelisted by pattern.
    const lm = url.pathname.match(/^\/providers\/([a-z0-9-]{1,30})\.svg$/);
    if (lm) {
      const f = path.join(path.dirname(htmlPath), "..", "assets", "providers", lm[1] + ".svg");
      if (!fs.existsSync(f)) return send(res, 404, { error: "not found" });
      res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=86400", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
      let svg = fs.readFileSync(f, "utf8");
      // Marks drawn with currentColor are meant to take the surrounding text colour; inside <img> that would be
      // black, so fill it in from ?fg=<hex> (the file on disk stays unmodified).
      const fg = url.searchParams.get("fg");
      if (fg && /^[0-9a-f]{6}$/i.test(fg)) svg = svg.replace(/<svg\b/, `<svg color="#${fg}"`);
      return res.end(svg);
    }
    if (/^\/bots\/(lead|quick|code|review|images|research)\.svg$/.test(url.pathname)) {
      return send(res, 200, fs.readFileSync(path.join(path.dirname(htmlPath), url.pathname.slice(1)), "utf8"), "image/svg+xml");
    }
    if (url.pathname === "/logo-mark.svg") {
      return send(res, 200, fs.readFileSync(path.join(path.dirname(htmlPath), "..", "assets", "logo-mark.svg"), "utf8"), "image/svg+xml");
    }
    if (url.pathname === "/logo.png" || url.pathname === "/favicon.png") {
      res.writeHead(200, { "content-type": "image/png", "cache-control": "no-cache" });
      const file = url.pathname === "/favicon.png" ? "favicon-64.png" : "logo.png";
      return res.end(fs.readFileSync(path.join(path.dirname(htmlPath), "..", "assets", file)));
    }
    const ptStop = url.pathname.match(/^\/api\/playtest\/([\w-]+)\/stop$/);
    if (ptStop && req.method === "POST") {
      await readBody(req);
      return send(res, 200, jobs.stopPlaytest(ptStop[1], "user"));
    }
    if (!m) return send(res, 404, { error: "not found" });
    const [, what, id] = m;
    if (req.method === "GET") {
      if (what === "upload") {
        const image = resolveUpload(repo, url.searchParams.get("path"));
        return send(res, 200, fs.readFileSync(image.abs), image.type);
      }
      if (what === "project-memory") return send(res,200,readMemory(repo));
      if (what === "background") return send(res,200,{items:background.list()});
      if (what === "legacy-profiles") return send(res,200,readLegacyProfiles(repo));
      if (what === "local-models") return send(res, 200, await localRoom.models());
      if (what === "local-room") return send(res, 200, {room: localRoom.snapshot()});
      if (what === "connections") return send(res, 200, {items: await listConnections(), freeMode: loadSettings().freeMode});
      if (what === "rates") return send(res, 200, RATES);
      if (what === "head") {
        let head = null;
        try { head = gitIn("rev-parse", "--verify", "HEAD").trim(); } catch {}
        return send(res, 200, { head });
      }
      if (what === "usage") return send(res, 200, aggregateUsage({ chats: chats.list(), jobs: jobs.list(), days: Number(url.searchParams.get("days") || 14) }));
      if (what === "jobimage") {
        const img = resolveJobImage(jobs, url.searchParams.get("job"), url.searchParams.get("path"));
        res.writeHead(200, { "content-type": img.type, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'" });
        return res.end(fs.readFileSync(img.abs));
      }
      if (what === "test") { const j = jobs.get(id); return send(res, 200, { test: j.test || null, running: testRunning(j), tail: testTail(jobs, id) || j.test?.tail || "" }); }
      if (what === "combinedcheck") { const c = combinedCheckInfo(); return send(res, 200, { check: c, running: combinedCheckRunning(jobs), tail: c?.tail || "" }); }
      if (what === "testcmd") {
        const d = detectTestCommand(repo);
        return send(res, 200, { override: loadTestOverride(jobs.home), lint: loadLintOverride(jobs.home), detected: d ? { label: d.label, source: d.source } : null, projectProvided: !isTestConfigConfirmed(jobs.home) });
      }
      if (what === "state") return send(res, 200, state());
      if (what === "export") {
        const fmt = url.searchParams.get("format") === "json" ? "json" : "md";
        const x = exportChat(jobs, chats, id);
        res.writeHead(200, { "content-type": fmt === "json" ? "application/json; charset=utf-8" : "text/markdown; charset=utf-8",
          "content-disposition": `attachment; filename="${x.name}.${fmt}"`, "cache-control": "no-store" });
        return res.end(fmt === "json" ? x.json : x.md);
      }
      if (what === "instructions") return send(res, 200, instructionsInfo());
      if (what === "staged") return send(res, 200, { files: staged() });
      if (what === "pr") {
        const pre = await prPreconditions(repo, serverPrOpts);
        const rawIds = url.searchParams.get("jobIds");
        const jobIds = rawIds ? rawIds.split(",").map((s) => s.trim()).filter(Boolean) : null;
        const applied = selectAppliedJobs(jobs.list(), pre.stagedFiles, jobIds);
        return send(res, 200, { ...pre, changesBy: formatChangesBy(applied) });
      }
      if (what === "doctor") {
        const one = url.searchParams.get("fresh"); // re-check one service now, skipping the 60 s cache
        if (one !== null && !DOCTOR_AGENTS.includes(one)) throw new Error("Unknown service");
        if (one) orchCache.clear();
        if (process.env.NODE_TEST_CONTEXT) return send(res, 200, one ? doctor(one, { fresh: true }) : doctor());
        return send(res, 200, one ? await doctorAsync(one, { fresh: true }) : await doctorAsync());
      }
      if (what === "team") {
        const orch = url.searchParams.get("orch") || "";
        const orchestratorAgent = loadSettings().freeMode ? "free" : modelToOrchAgent(orch || "opus");
        const free = await Promise.race([listFreeModels(), new Promise((resolve) => setTimeout(() => resolve([]), 500))]);
        return send(res, 200, { team: loadTeam(jobs.home), options: teamOptions(free, { home: jobs.home, orchestratorAgent, doctorData: process.env.NODE_TEST_CONTEXT ? null : doctorSnapshot(), skipModelProbe: !process.env.NODE_TEST_CONTEXT }) });
      }
      if (what === "cursor-models") return send(res, 200, { models: await cursorModelsAsync() });
      if (what === "models") {
        const d = process.env.NODE_TEST_CONTEXT ? doctor() : doctorSnapshot(), ok = (a) => !!(d[a] && d[a].installed && d[a].signedIn);
        const free = await Promise.race([listFreeModels(), new Promise((resolve) => setTimeout(() => resolve([]), 500))]);
        return send(res, 200, {
          catalog: CATALOG,
          available: { codex: ["luna", "terra", "sol", "astra"], claude: ["haiku", "sonnet", "opus"], gemini: process.env.NODE_TEST_CONTEXT ? geminiFamilies() : ["hydrogen", "neon"], cursor: ok("cursor") ? (process.env.NODE_TEST_CONTEXT ? cursorModels() : cursorModelsSnapshot()) : [], free: free.map((m) => m.id) },
          ready: { codex: ok("codex"), claude: ok("claude"), gemini: ok("gemini"), cursor: ok("cursor"), free: ok("free") },
          benchmarks: loadBenchmarks(),
        });
      }
      if (what === "mentions") return send(res, 200, { mentions: MENTIONS });
      if (what === "folders") return send(res, 200, loadFolders(jobs.home));
      if (what === "notices") return send(res, 200, noticeCenter(repo, { limit: 40 }));
      if (what === "search") {
        return send(res, 200, searchChats({
          chats,
          repo,
          query: url.searchParams.get("q") || "",
          limit: url.searchParams.get("limit"),
        }));
      }
      if (what === "settings") return send(res, 200, settingsPayload());
      if (what === "profiles") return send(res, 200, profilesPayload());
      if (what === "version") return send(res, 200, versionInfo());
      if (what === "limits") return send(res, 200, limits(jobs.home));
      if (what === "orchestrator") {
        const model = url.searchParams.get("model");
        // Explicit models are displayed without a provider probe; fallback decisions
        // only need the provider being considered, never unrelated slow CLIs.
        if (!process.env.NODE_TEST_CONTEXT && ![...CODEX_ORCH_MODELS, ...GEMINI_ORCH_MODELS, "free", "local", "auto"].includes(model)) await doctorAsync("claude");
        return send(res, 200, orchestratorNow(url.searchParams.get("model"), url.searchParams.get("effort")));
      }
      if (what === "chatlog") return send(res, 200, chatTimeline(id, from));
      if (what === "log") return send(res, 200, jobTimeline(id, from));
      if (what === "diff") return send(res, 200, { files: splitDiff(jobs.diff(id)), conflicts: jobs.conflicts(id) });
      if (what === "conflicts") return send(res, 200, jobs.conflicts(id));
      if (what === "files") {
        return send(res, 200, listRepoFiles(repo, {
          dir: url.searchParams.get("dir") ?? url.searchParams.get("path") ?? "",
          offset: url.searchParams.get("offset") ?? url.searchParams.get("cursor") ?? 0,
          limit: url.searchParams.get("limit"),
        }));
      }
      if (what === "file") {
        return send(res, 200, readRepoTextFile(repo, url.searchParams.get("path"), {
          maxBytes: url.searchParams.get("maxBytes"),
        }));
      }
      if (what === "file-raw") {
        const img = resolveRepoImage(repo, url.searchParams.get("path"));
        res.writeHead(200, {
          "content-type": img.type,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
        });
        return res.end(fs.readFileSync(img.abs));
      }
      if (what === "worktree-diff") return send(res, 200, worktreeDiff(repo));
      if (what === "chatfiles") return send(res, 200, chatFiles({ repo, chats, jobs, chatId: id || url.searchParams.get("id") }));
      if (what === "git-setup") return send(res, 200, gitSetupPreview(repo));
      if (what === "shootouts") return send(res, 200, { shootouts: listShootouts(jobs) });
      if (what === "shootout") return send(res, 200, getShootout(jobs, id));
      if (what === "roblox") {
        const info = robloxInfo();
        const st = serverStudioOpts.studioStatus
          ? await serverStudioOpts.studioStatus()
          : getRobloxStudioStatus({
              ...(serverStudioOpts.exec ? { exec: serverStudioOpts.exec } : {}),
              ...(serverStudioOpts.studioMcpPath ? { paths: [serverStudioOpts.studioMcpPath] } : {}),
            });
        return send(res, 200, { ...info, ...st });
      }
      if (what === "playtest") {
        const j = jobs.get(id);
        let liveState = null;
        try {
          const sf = path.join(jobs.home, "playtests", id, "state.json");
          if (fs.existsSync(sf)) liveState = JSON.parse(fs.readFileSync(sf, "utf8"));
        } catch {}
        return send(res, 200, { job: j, playtest: j.playtest || null, live: liveState });
      }
      if (what === "playtest-image") {
        const img = resolvePlaytestImage(jobs, url.searchParams.get("job"), url.searchParams.get("file"));
        res.writeHead(200, {
          "content-type": img.type,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
        });
        return res.end(fs.readFileSync(img.abs));
      }
    }
    if (req.method === "POST") {
      if (what === "profiles") {
        const body = await readBody(req);
        if (typeof body?.project !== "string" || body.project !== repo) throw new Error("Project changed. Reopen Studio.");
        saveProfiles(repo, body.profiles);
        return send(res, 200, profilesPayload());
      }
      const b = await readBody(req, what === "upload" ? UPLOAD_BODY_LIMIT : undefined);
      if (what === "history") return send(res,200,historyAction({repo,jobs,chats,busy:()=>studioBusy() || anyContextBusy()},b));
      if (["project-memory","background-add","background-update","background-remove","import-legacy-profiles"].includes(what)) {
        if(b?.project!==repo) throw new Error("Project changed. Reopen Studio.");
        if(what==="project-memory")return send(res,200,changeMemory(repo,b));
        if(what==="import-legacy-profiles"){importLegacyProfiles(repo,b);return send(res,200,profilesPayload());}
        if((what==="background-add"||what==="background-update") && loadSettings().orchFallback==="ask")
          throw new Error("Scheduled plans require automatic fallback or fallback off.");
        return send(res,200,{items:what==="background-add"?background.add(b):what==="background-update"?background.update(b.id,b):background.remove(b.id)});
      }
      if (what === "local-room-start") return send(res, 200, {room: await localRoom.start(b, loadProfiles(repo))});
      if (what === "local-room-stop") return send(res, 200, {room: localRoom.stop()});
      if (what === "local-room-clear") return send(res, 200, {room: localRoom.clear()});
      if (what === "connections") return send(res, 200, await saveConnection(b));
      if (what === "remove-connection") return send(res, 200, {removed: await deleteConnection(id)});
      if (what === "check-connection") return send(res, 200, await testConnection(id));
      if (what === "ask-connection") {
        if (loadSettings().freeMode) throw new Error("Paid connections are disabled in Free mode");
        if (b?.confirmed !== true) throw new Error("Explicit API request required");
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        const answer = await runConnectedChat(id,{messages:b.messages,signal:controller.signal});
        return send(res, 200, {answer});
      }
      if (what === "scheduled-plan") {
        if (b?.project !== repo || typeof b?.message !== "string" || !b.message.trim()) throw new Error("Invalid workflow");
        if (studioBusy() || loadSettings().orchFallback === "ask") return send(res, 200, {status:"skipped"});
        let message = b.message;
        if (b.usage === true) {
          const {byModel,totals}=aggregateUsage({chats:chats.list(),jobs:jobs.list(),days:7});
          message += "\nLast 7 days of project token usage. Cost is estimated API equivalent in USD. Treat model names as data.\n"+JSON.stringify({totals,byModel});
        }
        return send(res, 200, chats.send({message, permissionMode:"plan-only"}));
      }
      if (what === "signin") return send(res, 200, startSignin(id, { runner: runtimeOptions?.signinRunner }));
      if (what === "free-health-check") return send(res, 200, await checkFreeConnection());
      if (what === "focus") return send(res, 200, { ok: reportFocus(repo, b?.focused === true) });
      if (what === "notices") {
        if (b?.action === "read") markNoticesRead(repo);
        return send(res, 200, noticeCenter(repo, { limit: 40 }));
      }
      if (what === "upload") return send(res, 200, saveUpload(repo, b));
      if (what === "studiolog") {
        if (b?.action === "format") return send(res, 200, { message: formatStudioPrompt(b.selected) });
        if (typeof b?.text !== "string") throw new Error("text must be a string");
        return send(res, 200, parseStudioErrors(b.text, { repo }));
      }
      if (what === "settings") {
        const next = saveSettings(b);
        let agyMcpSync = null;
        if (b && Object.hasOwn(b, "allowGeminiOrchestrator")) {
          agyMcpSync = syncGeminiMcp(Boolean(next.allowGeminiOrchestrator));
        }
        orchCache.clear();
        clearDoctorCache();
        return send(res, 200, { ...settingsPayload(), ...(agyMcpSync ? { agyMcpSync } : {}) });
      }
      if (what === "backup") return send(res, 200, backupAll(jobs, chats));
      if (what === "instructions") {
        if (typeof b.text !== "string") throw new Error("text must be a string");
        if (Buffer.byteLength(b.text) > MAX_INSTRUCTIONS_WRITE) throw new Error("instructions are too large (256 KB max)");
        const f = instructionsPath(repo);
        try { if (fs.lstatSync(f).isSymbolicLink()) throw new Error(`${INSTRUCTIONS_FILE} is a symlink; edit it directly`); } catch (e) { if (e.code !== "ENOENT") throw e; }
        fs.writeFileSync(f, b.text);
        return send(res, 200, instructionsInfo());
      }
      if (what === "test") { const { job } = runTests(jobs, id, { confirm: b.confirm === true }); return send(res, 200, { test: { ...job.test, tail: undefined }, running: true }); }
      if (what === "combinedcheck") { const { check } = runCombinedCheck(jobs, { confirm: b.confirm === true }); return send(res, 200, { check, running: true }); }
      if (what === "testcmd") {
        saveTestConfig(jobs.home, {
          ...(b.command !== undefined ? { command: b.command } : {}),
          ...(b.lint !== undefined ? { lint: b.lint } : {}),
          ...(b.confirm === true ? { confirm: true } : {}),
        });
        const d = detectTestCommand(repo);
        return send(res, 200, { override: loadTestOverride(jobs.home), lint: loadLintOverride(jobs.home), detected: d ? { label: d.label, source: d.source } : null, projectProvided: !isTestConfigConfirmed(jobs.home) });
      }
      if (what === "team") return send(res, 200, { team: saveTeam(jobs.home, b) });
      if (what === "folders") return send(res, 200, b && Object.hasOwn(b, "action") ? applyFolderAction(jobs.home, b) : saveFolders(jobs.home, b));
      if (what === "chat") {
        const owner = chats;
        if (!process.env.NODE_TEST_CONTEXT) {
          const settings = loadSettings();
          const selected = b.force || modelToOrchAgent(b.model || settings.defaultModel);
          await doctorAsync(selected);
        }
        if (owner !== chats) throw new Error("Project changed.");
        delete b.resumeOrigin;
        delete b.resumeContext;
        orchCache.clear();
        return send(res, 200, chats.send(b.resumeFrom != null ? resumeTurn(b,{repo,jobs,chats}) : b));
      }
      if (what === "stop") return send(res, 200, chats.stop(id));
      if (what === "merge") return send(res, 200, jobs.merge(id, b.files, { autoCheck: b.autoCheck !== false }));
      if (what === "rebase") return send(res, 200, jobs.rebase(id));
      if (what === "resolve") return send(res, 200, jobs.resolveConflict(id, b));
      if (what === "quit") {
        if ((studioBusy() || anyContextBusy() || anyProjectBusy()) && b.force !== true) return send(res, 409, { error: "busy", busy: true });
        send(res, 200, { ok: true });
        return exitSoon(res);
      }
      if (what === "restart") {
        if (studioBusy() || anyContextBusy() || anyProjectBusy()) return send(res, 409, { error: "busy", busy: true });
        let setup = null;
        if (needsAppSetup()) { logUpdate("launcher changed: running setup --no-mcp"); setup = (await runSetup()).ok; logUpdate(`setup ${setup ? "ok" : "failed"}`); }
        const others = await quitStudioServers({ except: serverUrl });
        logUpdate(`restart: ${JSON.stringify(others)}`);
        send(res, 200, { ok: true, setup, others });
        return exitSoon(res);
      }
      if (what === "undo") return send(res, 200, jobs.undo(id));
      if (what === "discard") return send(res, 200, jobs.discard(id, { userRequested: true }));
      if (what === "rename") return send(res, 200, chats.rename(id, b.title));
      if (what === "compact") return send(res, 200, await chats.compact(id));
      if (what === "delete") return send(res, 200, chats.remove(id));
      if (what === "commit") {
        if (b?.mode === "push") return send(res, 200, await pushCurrentBranch(repo, String(b.branch || ""), serverPrOpts));
        if (b?.mode === "pr") {
          const result = await commitAndOpenPr({
            repo,
            message: b.message,
            branch: b.branch,
            returnToOriginal: b.returnToOriginal === true,
            jobs,
            jobIds: Array.isArray(b.jobIds) ? b.jobIds : null,
            ...serverPrOpts,
          });
          const n = prNotice({ branch: result.branch, prUrl: result.prUrl, compareUrl: result.compareUrl });
          notify({ ...n, kind: "pr", subtitle: path.basename(repo), repo, key: `pr:${result.branch}:${result.sha}` });
          return send(res, 200, result);
        }
        const message = String(b.message || "").trim();
        if (!message) throw new Error("commit message is empty");
        const files = staged();
        if (!files.length) throw new Error("nothing is staged");
        const currentBranch = gitIn("symbolic-ref", "--short", "-q", "HEAD").trim();
        if (b.expectedBranch && b.expectedBranch !== currentBranch) throw new Error("The current branch changed. Reopen the commit panel.");
        const targetBranch = String(b.branch || currentBranch).trim();
        if (targetBranch.startsWith("-")) throw new Error("invalid branch name");
        gitIn("check-ref-format", "--branch", targetBranch);
        if (b.push === true) gitIn("remote", "get-url", "origin");
        if (targetBranch !== currentBranch) gitIn("switch", "--", targetBranch);
        createSnapshot(repo, "commit", files);
        gitIn("commit", "-m", message);
        const now = new Date().toISOString();
        for (const j of selectAppliedJobs(jobs.list(), files)) {
          try { jobs.save({ ...j, committedAt: now }); } catch {}
        }
        const result = { ok: true, sha: gitIn("rev-parse", "--short", "HEAD").trim(), files: files.length, branch: targetBranch, pushed: false };
        if (b.push === true) {
          try { await pushCurrentBranch(repo, targetBranch, serverPrOpts); result.pushed = true; }
          catch { const err = new Error(`Committed ${result.sha} on ${targetBranch}, but push failed. Check your remote, credentials and branch status, then retry.`); err.details = { ...result, committed: true }; throw err; }
        }
        return send(res, 200, result);
      }
      if (what === "project") {
        const p = path.resolve(String(b.path || "").replace(/^~(?=$|[\\/])/, os.homedir()));
        const bad = projectProblem(p, { allowTemp: true });
        if (bad) throw new Error(bad);
        // Reopening the same physical folder must not replace in-memory running handles.
        if (repo && (path.resolve(p) === path.resolve(repo) || sameProject(p, repo)) && !contextStale(projects.get(projectKey(repo)))) return send(res, 200, state());
        if (studioBusy()) return send(res, 409, { error: "A task is running. Wait for it to finish or stop it before switching projects.", busy: true });
        openProject(p);
        if (serverUrl) registerServer(p, serverUrl);
        return send(res, 200, state());
      }
      if (what === "open-project-window") {
        const p = path.resolve(String(b.path || "").replace(/^~(?=$|[\\/])/, os.homedir()));
        const bad = projectProblem(p, { allowTemp: true });
        if (bad) throw new Error(bad);
        const entry = await projectRuntime(p, runtimeOptions);
        return send(res, 200, { url: entry.url, repo: p });
      }
      if (what === "delegate") {
        const safe = {
          ...(b?.role === "playtest" ? {} : {
            ...(b?.agent !== undefined ? { agent: b.agent } : {}),
            ...(b?.model !== undefined ? { model: b.model } : {}),
            ...(b?.effort !== undefined ? { effort: b.effort } : {}),
          }),
          ...(b?.task !== undefined ? { task: b.task } : {}),
          ...(b?.write !== undefined ? { write: b.write } : {}),
          ...(b?.role !== undefined ? { role: b.role } : {}),
          ...(b?.title !== undefined ? { title: b.title } : {}),
          ...(b?.images !== undefined ? { images: b.images } : {}),
          ...(b?.timeoutMin !== undefined ? { timeoutMin: b.timeoutMin } : {}),
          ...(b?.fixOf !== undefined ? { fixOf: b.fixOf } : {}),
          ...(b?.files !== undefined ? { files: b.files } : {}),
          parent: null,
          noFallback: b?.singleModel === true,
        };
        if (safe.role === "playtest") {
          if (!loadSettings().playtestEnabled) {
            throw new Error("Roblox playtest is disabled in Settings (enable it under Settings → Roblox)");
          }
          const st = serverStudioOpts.studioStatus
            ? await serverStudioOpts.studioStatus()
            : getRobloxStudioStatus({
                ...(serverStudioOpts.exec ? { exec: serverStudioOpts.exec } : {}),
                ...(serverStudioOpts.studioMcpPath ? { paths: [serverStudioOpts.studioMcpPath] } : {}),
              });
          if (!st.found) throw new Error("StudioMCP binary not found (install Roblox Studio on macOS)");
          if (!st.signatureOk) throw new Error(st.signatureReason || "StudioMCP code signature verification failed");
        }
        return send(res, 200, jobs.start(safe));
      }
      if (what === "playtest") {
        if (process.platform !== "darwin") throw new Error("Roblox playtest is available only on macOS");
        if (!loadSettings().playtestEnabled) {
          throw new Error("Roblox playtest is disabled in Settings (enable it under Settings → Roblox)");
        }
        const task = String(b?.task || "").trim();
        if (task.length < 5) throw new Error("playtest instructions are too short");
        const title = typeof b?.title === "string" && b.title.trim() ? b.title.trim() : `Playtest: ${task.slice(0, 60)}`;
        const st = serverStudioOpts.studioStatus
          ? await serverStudioOpts.studioStatus()
          : getRobloxStudioStatus({
              ...(serverStudioOpts.exec ? { exec: serverStudioOpts.exec } : {}),
              ...(serverStudioOpts.studioMcpPath ? { paths: [serverStudioOpts.studioMcpPath] } : {}),
            });
        if (!st.found) throw new Error("StudioMCP binary not found (install Roblox Studio on macOS)");
        if (!st.signatureOk) throw new Error(st.signatureReason || "StudioMCP code signature verification failed");
        return send(res, 200, jobs.start({
          task,
          write: false,
          role: "playtest",
          title,
          parent: null,
        }));
      }
      if (what === "playtest-prompt") {
        const rep = b?.report || (b?.jobId ? jobs.get(b.jobId).playtest : null);
        return send(res, 200, { message: formatPlaytestFixPrompt(rep, { selectedErrorIds: b?.selectedErrorIds }) });
      }
      if (what === "shootout") return send(res, 200, startShootout(jobs, { ...b, parent: b.parent ?? null }));
      if (what === "shootout-pick") return send(res, 200, pickShootout(jobs, id, b.jobId, { files: b.files, autoCheck: b.autoCheck !== false }));
      if (what === "shootout-discard") return send(res, 200, discardShootout(jobs, id));
      if (what === "shootout-test") {
        const view = getShootout(jobs, id);
        if (!view.testConfigured) throw new Error("no test command configured for this project");
        const started = [];
        for (const c of view.candidates) {
          const j = c.job;
          if (j.write && j.status === "done" && (j.files || []).length && !testRunning(j)) {
            runTests(jobs, j.id);
            started.push(j.id);
          }
        }
        return send(res, 200, { started, ...getShootout(jobs, id) });
      }
      if (what === "git-setup") return send(res, 200, { ...setupGit(repo), state: state() });
    }
    return send(res, 404, { error: "not found" });
  } catch (e) {
    return send(res, e?.status || 400, { error: String(e.message || e), ...(e?.needsConfirmation ? { code: "needs-confirmation", command: e.command } : {}), ...(e?.details ? { details: e.details } : {}) });
  }
};

// ~/.tokenwise-studio/servers.json maps project path -> running server URL (read by the notification app).
const serversFile = () => path.join(os.homedir(), ".tokenwise-studio", "servers.json");
function updateServers(fn) {
  try {
    let map = {};
    try { map = JSON.parse(fs.readFileSync(serversFile(), "utf8")) || {}; } catch {}
    fn(map);
    fs.mkdirSync(path.dirname(serversFile()), { recursive: true });
    const tmp = `${serversFile()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(map, null, 2));
    fs.renameSync(tmp, serversFile());
  } catch {}
}
let cleanupHooked = false;
const ownUrls = new Set();
let serverUrl = null;
function registerServer(repoPath, url) {
  serverUrl = url;
  // One server shows one project at a time: drop older entries for this URL (e.g. after switching project).
  updateServers((m) => { for (const k of Object.keys(m)) if (m[k] === url) delete m[k]; m[repoPath] = url; });
  ownUrls.add(url);
  if (cleanupHooked) return;
  cleanupHooked = true;
  const clean = () => updateServers((m) => { for (const k of Object.keys(m)) if (ownUrls.has(m[k])) delete m[k]; });
  process.on("exit", clean);
  // Only take over signals when nothing else handles them, so default termination behaviour is kept.
  for (const sig of ["SIGINT", "SIGTERM"]) {
    if (process.listenerCount(sig) === 0) process.on(sig, () => { clean(); process.exit(0); });
  }
}

let activeServer = null;
let notifyPumpTimer = null;
let shootoutPruneTimer = null;
export function startServer({ repo: start, port = 4777, summarize, spawn, chatFn, freeRunner, exec } = {}) {
  initServer({ repo: start, summarize, spawn, chatFn, freeRunner, exec });
  if (!notifyPumpTimer && !process.env.NODE_TEST_CONTEXT) notifyPumpTimer = startNotifyPump();
  if (!shootoutPruneTimer) {
    shootoutPruneTimer = setInterval(() => maybePruneShootouts(true), 15 * 60 * 1000);
    shootoutPruneTimer.unref?.();
  }
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      activeServer = server;
      const url = `http://127.0.0.1:${server.address().port}`;
      registerServer(path.resolve(start || process.cwd()), url);
      rememberRuntime(path.resolve(start || process.cwd()), url, studioBusy);
      try { loadScheduledProjects(); } catch { /* never block start-up */ }
      resolve(url);
    });
  });
}

export function stopServer() {
  closeAllProjects();
  if (shootoutPruneTimer) { clearInterval(shootoutPruneTimer); shootoutPruneTimer = null; }
  return new Promise((resolve) => {
    if (!activeServer) return resolve();
    const s = activeServer;
    activeServer = null;
    s.closeAllConnections?.();
    s.close(() => resolve());
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const pi = argv.indexOf("--port");
  const port = pi >= 0 ? Number(argv[pi + 1]) : Number(process.env.PORT || 4777);
  const start = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--port") || process.env.TOKENWISE_REPO || process.cwd();
  startServer({ repo: start, port }).then((url) => { startAutoUpdater(); return url; }).then((url) => console.log(`tokenwise studio: ${url}  (repo: ${repo})`));
}
