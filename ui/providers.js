// One source of truth for "which services can this person actually use". Pure logic first (unit-tested),
// then a small client store that loads /api/doctor, remembers the last known words in localStorage and
// tells every surface when something changes.
export const SERVICES = ["claude", "codex", "gemini", "cursor", "free", "local"];
export const CONNECTED = "connected", SIGNED_OUT = "signed-out", NOT_INSTALLED = "not-installed", CHECKING = "checking";
const WORDS = new Set([CONNECTED, SIGNED_OUT, NOT_INSTALLED]);
const KEY = "tw.providers.v1";

/** One doctor entry -> a status word. A missing entry or `checking:true` is "checking", never "signed out". */
export function statusOf(entry) {
  if (!entry || typeof entry !== "object" || entry.checking) return CHECKING;
  if (!entry.installed) return NOT_INSTALLED;
  return entry.signedIn ? CONNECTED : SIGNED_OUT;
}

/** Fold a new doctor answer into the last known words. Checking or a failed request (null) keeps what we knew. */
export function mergeStatuses(prev, doctor) {
  const out = {};
  for (const id of SERVICES) {
    const next = doctor && Object.hasOwn(doctor, id) ? statusOf(doctor[id]) : CHECKING;
    out[id] = next === CHECKING ? (WORDS.has(prev?.[id]) ? prev[id] : CHECKING) : next;
  }
  return out;
}

/** True once at least one service has a definite answer. Until then every surface shows everything. */
export const anyKnown = (st) => !!st && SERVICES.some((id) => WORDS.has(st[id]));
export const isConnected = (st, id) => st?.[id] === CONNECTED;
/** Whether a service may appear in a choice list. Nothing known yet: show everything. */
export const shows = (st, id) => !anyKnown(st) || isConnected(st, id);
export const connectedIds = (st) => SERVICES.filter((id) => shows(st, id));
/** Definitely nothing is connected (not merely unknown). */
export const noneConnected = (st) => anyKnown(st) && SERVICES.every((id) => st[id] !== CONNECTED);
/** Connected / not connected, for the Connections screen. Unknown counts as not connected there. */
export const split = (st) => ({ connected: SERVICES.filter((id) => isConnected(st, id)), other: SERVICES.filter((id) => !isConnected(st, id)) });

const CODEX_M = ["sol", "terra", "luna", "astra"], GEMINI_M = ["hydrogen", "neon", "argon", "carbon"], CLAUDE_M = ["opus", "sonnet", "haiku"];
/** The service a model id belongs to (orchestrator or worker choice). */
export function serviceOfModel(m) {
  if (CODEX_M.includes(m)) return "codex";
  if (GEMINI_M.includes(m)) return "gemini";
  if (CLAUDE_M.includes(m)) return "claude";
  if (m === "local") return "local";
  if (m === "free" || m === "auto" || (typeof m === "string" && m.includes(":"))) return "free";
  return "claude";
}

// The model Auto starts from for each service (routeTask then picks within the family per task).
export const AUTO_BASE = { claude: "opus", codex: "sol", gemini: "hydrogen", free: "free", local: "local" };
const ORCH_ORDER = ["claude", "codex", "gemini", "free", "local"];

/** May this service be an orchestrator right now, on top of being connected? */
function usable(st, id, { allowGemini = true, freeMode = false } = {}) {
  if (!shows(st, id)) return false;
  if (freeMode) return id === "free" || id === "local";
  if (id === "gemini") return allowGemini;
  return true;
}

/**
 * The base model Auto routes from: the saved default model's family if that service is connected, else the first
 * connected service in the orchestrator fallback order, else the saved model unchanged.
 */
export function autoBase({ statuses, order, savedModel = "opus", allowGemini = true, freeMode = false } = {}) {
  const opts = { allowGemini, freeMode };
  const svc = serviceOfModel(savedModel);
  if (usable(statuses, svc, opts)) return freeMode ? (svc === "local" ? "local" : "free") : savedModel;
  const list = Array.isArray(order) && order.length ? order : ORCH_ORDER;
  const first = list.find((id) => AUTO_BASE[id] && usable(statuses, id, opts));
  return first ? AUTO_BASE[first] : savedModel;
}

// What the server falls back to when a role's service is not usable (src/jobs.js nextAgent): the first service in
// the worker fallback order that is usable for the role, on that service's default model.
const WORKER_DEFAULT = { claude: "haiku", codex: "sol", gemini: null, free: "auto", local: null };
/** The worker that will really do a job for a role whose chosen service is not connected. null: nobody can. */
export function effectiveWorker(role, worker, { statuses, fallbackOrder, allowFree = false, freeMode = false } = {}) {
  const svc = worker?.agent;
  const ok = (id) => {
    if (!shows(statuses, id)) return false;
    if (freeMode) return id === "free" || id === "local";
    if (role === "images") return id === "codex";
    if (role === "research" && (id === "free" || id === "local" || id === "cursor")) return false;
    if (id === "free") return allowFree;
    return true;
  };
  if (ok(svc)) return worker;
  if (role === "images") return null;
  const list = Array.isArray(fallbackOrder) && fallbackOrder.length ? fallbackOrder : ["codex", "gemini", "claude", "free", "local"];
  const next = list.find((id) => Object.hasOwn(WORKER_DEFAULT, id) && ok(id));
  if (!next) return null;
  return { agent: next, ...(WORKER_DEFAULT[next] ? { model: WORKER_DEFAULT[next] } : {}), ...(worker?.effort ? { effort: worker.effort } : {}) };
}

// ---------- client store ----------
const memoryStore = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)) }; };

/**
 * `api(path)` resolves the parsed JSON. `storage` is localStorage-like. `now`/`setTimer` are injectable for tests.
 * Only the status words are remembered, never account details.
 */
export function createProviders({ api, storage = memoryStore(), now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let statuses = null, details = {};
  try { const raw = JSON.parse(storage.getItem(KEY) || "null"); if (raw && typeof raw === "object") statuses = mergeStatuses(raw, null); } catch {}
  if (!statuses) statuses = mergeStatuses(null, null);
  const subs = new Set(), inflight = new Map(), polls = new Map();
  let focusAt = -Infinity;
  const emit = (changed) => { for (const fn of [...subs]) { try { fn(statuses, changed); } catch {} } };
  const remember = () => { try { storage.setItem(KEY, JSON.stringify(statuses)); } catch {} };
  function apply(doctor) {
    const next = mergeStatuses(statuses, doctor);
    const changed = SERVICES.filter((id) => next[id] !== statuses[id]);
    if (doctor) for (const id of SERVICES) if (doctor[id] && !doctor[id].checking) details[id] = doctor[id];
    statuses = next;
    if (changed.length) { remember(); emit(changed); }
    return changed;
  }
  // One request per target at a time: a second call while one is running shares it.
  function check(id = null) {
    const k = id || "*";
    if (inflight.has(k)) return inflight.get(k);
    const p = Promise.resolve().then(() => api(id ? `doctor?fresh=${encodeURIComponent(id)}` : "doctor"))
      .then((d) => apply(d), () => [])
      .finally(() => inflight.delete(k));
    inflight.set(k, p);
    return p;
  }
  /** Re-check one service every `everyMs` for up to `maxMs`, bypassing the server cache. Stops once connected. */
  function watch(id, { everyMs = 3000, maxMs = 180000, onConnected } = {}) {
    stopWatch(id);
    const until = now() + maxMs;
    const entry = { timer: null };
    const tick = async () => {
      if (!polls.has(id)) return;
      await check(id);
      if (!polls.has(id)) return;
      if (isConnected(statuses, id)) { stopWatch(id); onConnected?.(id); return; }
      if (now() >= until) { stopWatch(id); return; }
      entry.timer = setTimer(tick, everyMs);
    };
    polls.set(id, entry);
    entry.timer = setTimer(tick, everyMs);
  }
  function stopWatch(id) { const e = polls.get(id); if (e) { clearTimer(e.timer); polls.delete(id); } }
  return {
    get statuses() { return statuses; },
    detail: (id) => details[id] || null,
    shows: (id) => shows(statuses, id),
    connected: (id) => isConnected(statuses, id),
    none: () => noneConnected(statuses),
    known: () => anyKnown(statuses),
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    load: () => check(), recheck: (id) => check(id), watch, stopWatch,
    watching: (id) => polls.has(id),
    /** Window focus: re-check everything, at most once every `minMs`. */
    onFocus(minMs = 15000) { if (now() - focusAt < minMs) return null; focusAt = now(); return check(); },
    /** Re-emit with the same words (e.g. after a setting that changes what shows, such as Free Mode). */
    poke() { emit([]); },
  };
}
