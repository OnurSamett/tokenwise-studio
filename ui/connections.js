// Connections: what is connected, what is not, and one obvious action for each service that is not.
import { SERVICES, isConnected } from "./providers.js";

const NAME = { claude: "Claude", codex: "ChatGPT Codex", gemini: "Gemini", cursor: "Cursor Agent", free: "Free API", local: "Local (Ollama)" };
const GUIDE = {
  claude: "https://code.claude.com/docs/en/setup",
  codex: "https://developers.openai.com/codex/cli/",
  gemini: "https://antigravity.google/docs/get-started",
  cursor: "https://cursor.com/docs/cli/installation",
  free: "https://build.nvidia.com/models",
  local: "https://ollama.com/download",
};
const CAN_SIGN_IN = new Set(["claude", "codex", "gemini", "cursor"]);

export function mountConnections({ h, T, api, providers, logo, current, status, toast, saveSetting, insert, limits }) {
  const root = h("div", { class: "conn" });
  const pending = new Map(); // id -> { command, opened }
  let unsubscribe = null;
  const copy = async (text, btn) => {
    try { await navigator.clipboard.writeText(text); const was = btn.textContent; btn.textContent = T("conn.copied"); setTimeout(() => { btn.textContent = was; }, 1500); } catch { status.textContent = text; }
  };
  const usage = (id) => {
    const w = limits()?.[id]; if (!w) return "";
    const five = w.fiveHour?.pct, week = w.week?.pct;
    if (five == null && week == null) return "";
    const useWeek = (week ?? -1) > (five ?? -1);
    return T("mp.used", { pct: useWeek ? week : five, window: T(useWeek ? "limits.weekly" : "limits.fiveHour").toLocaleLowerCase(T("hub.locale")) });
  };

  async function signIn(id) {
    try {
      const r = await api("signin/" + id, {});
      pending.set(id, { command: r.command, opened: !!r.opened });
      providers.watch(id, { onConnected: (svc) => { pending.delete(svc); toast(T("conn.nowConnected", { name: NAME[svc] })); draw(); } });
    } catch (e) { status.textContent = e.message; return; }
    draw("[data-svc=\"" + id + "\"] .conn-act");
  }

  function action(id, st, detail) {
    const p = pending.get(id);
    if (p) {
      return h("div", { class: "conn-wait" },
        h("small", { role: "status" }, p.opened ? T("conn.finishInTerminal") : T("conn.runInTerminal")),
        !p.opened ? h("code", {}, p.command) : null,
        h("div", { class: "hub-row" },
          !p.opened ? (() => { const b = h("button", { type: "button", class: "conn-act", onclick: () => copy(p.command, b) }, T("conn.copy")); return b; })() : null,
          h("button", { type: "button", class: "conn-act", onclick: () => providers.recheck(id) }, T("conn.checkNow"))));
    }
    if (st === "checking") return h("small", {}, T("conn.checking"));
    if (st === "signed-out") {
      if (CAN_SIGN_IN.has(id) && !(id === "gemini" && detail?.needs === "api-key")) return h("button", { type: "button", class: "primary conn-act", onclick: () => signIn(id) }, T("conn.signIn"));
      if (id === "free" && detail?.providers?.length && !detail.optIn) {
        return h("button", { type: "button", class: "primary conn-act", onclick: async () => { try { await saveSetting({ allowFree: true }); await providers.recheck("free"); } catch (e) { status.textContent = e.message; } } }, T("conn.turnOn"));
      }
      if (id === "local" && detail?.fix) { const b = h("button", { type: "button", class: "primary conn-act", onclick: () => copy(detail.fix, b) }, T("conn.copyCommand")); return b; }
    }
    return h("a", { class: "conn-link conn-act", href: GUIDE[id], target: "_blank", rel: "noopener noreferrer" }, T("conn.installGuide"));
  }
  function stateLine(id, st, detail) {
    if (pending.has(id)) return "";
    if (st === "checking") return T("conn.checking");
    if (st === "not-installed") return T(id === "free" ? "conn.state.noKey" : "conn.state.notInstalled");
    if (id === "free") return T("conn.state.freeOff");
    if (id === "local") return detail?.fix ? T("conn.state.localFix", { cmd: detail.fix }) : T("conn.state.signedOut");
    if (id === "gemini" && detail?.needs === "api-key") return T("conn.state.needsKey");
    return T("conn.state.signedOut");
  }

  function draw(focusSel) {
    const keep = document.activeElement?.closest?.("[data-svc]")?.dataset.svc;
    const keepAct = document.activeElement?.classList?.contains("conn-act") ? document.activeElement.dataset.idx || "0" : null;
    const st = providers.statuses;
    const on = SERVICES.filter((id) => isConnected(st, id)), off = SERVICES.filter((id) => !isConnected(st, id));
    const item = (id) => {
      const s = st[id], connected = s === "connected";
      const line = connected ? usage(id) : stateLine(id, s, providers.detail(id));
      return h("li", { class: "conn-row" + (connected ? " on" : ""), "data-svc": id },
        h("span", { class: "conn-logo", "aria-hidden": "true" }, logo(id)),
        h("div", { class: "conn-txt" }, h("strong", {}, NAME[id]), line ? h("small", {}, line) : null),
        connected ? null : h("div", { class: "conn-side" }, action(id, s, providers.detail(id))));
    };
    root.replaceChildren(
      h("section", { class: "conn-group" }, h("h3", {}, T("conn.connected")), on.length ? h("ul", { role: "list", class: "conn-list" }, on.map(item)) : h("p", { class: "hub-note" }, T("conn.noneYet"))),
      off.length ? h("section", { class: "conn-group" }, h("h3", {}, T("conn.notConnected")), h("ul", { role: "list", class: "conn-list" }, off.map(item))) : null);
    if (focusSel) root.querySelector(focusSel)?.focus();
    else if (keep) (root.querySelector(`[data-svc="${keep}"] .conn-act`) || null)?.focus?.();
    void keepAct;
  }

  draw();
  unsubscribe = providers.subscribe(() => { if (!current()) return cleanup(); draw(); });
  // Re-check on open: a sign-in done meanwhile shows up at once.
  providers.recheck();
  const guard = setInterval(() => { if (!current()) cleanup(); }, 1000);
  function cleanup() { clearInterval(guard); unsubscribe?.(); for (const id of pending.keys()) providers.stopWatch(id); for (const id of SERVICES) providers.stopWatch(id); }

  // First-run help and the free health probe stay reachable, collapsed.
  const probeStatus = h("p", { role: "status", class: "hub-note" });
  const probeButton = h("button", { type: "button", onclick: async () => {
    probeButton.disabled = true; probeStatus.textContent = T("setupGuide.probeRunning");
    try {
      const result = await api("free-health-check", {});
      const labels = { disabled: "probeDisabled", not_configured: "probeMissing", no_model: "probeNoModel", auth_error: "probeAuth", rate_limited: "probeLimit", unavailable: "probeUnavailable" };
      probeStatus.textContent = result.status === "ok" ? T("setupGuide.probeOk", { model: result.model, ms: result.latencyMs }) : T("setupGuide." + (labels[result.status] || "probeUnavailable"));
    } catch { probeStatus.textContent = T("setupGuide.probeUnavailable"); }
    finally { probeButton.disabled = false; }
  } }, T("setupGuide.probeButton"));
  const link = (url, label) => h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, label);
  const help = h("details", { class: "conn-help" }, h("summary", {}, T("conn.moreHelp")),
    h("p", { class: "hub-note" }, T("setupGuide.explain")),
    h("section", {}, h("strong", {}, T("setupGuide.firstTitle")), h("p", { class: "hub-note" }, T("setupGuide.firstDesc")),
      h("button", { type: "button", onclick: () => insert(T("welcome.ex2.title")) }, T("setupGuide.firstButton"))),
    h("section", {}, h("strong", {}, T("setupGuide.optional")), h("p", { class: "hub-note" }, T("setupGuide.optionalText")),
      h("p", { class: "hub-note" }, T("setupGuide.groqHelp"), " ", h("code", {}, "export GROQ_API_KEY=…")),
      h("p", { class: "hub-note" }, link("https://build.nvidia.com/models", "NVIDIA"), " · ", link("https://console.groq.com/keys", "Groq"))),
    h("section", {}, h("p", { class: "hub-note" }, T("setupGuide.probeHelp")), probeButton, probeStatus),
    h("p", { class: "hub-note" }, T("setupGuide.recheck")));
  return { root, help, cleanup };
}
