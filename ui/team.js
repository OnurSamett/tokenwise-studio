// The team screen: who is in the team, which model each member uses, and how that is chosen. Changes save at once.
const ROLES = ["code", "quick", "review", "research", "images"];
const EFFORTS = ["low", "medium", "high", "xhigh"];
export const PRESETS = ["quality", "balanced", "cheap"];

/** "auto", a preset name, or "custom": the one answer to "how are models picked?" */
export const teamChoice = (tm) => (tm.mode === "auto" ? "auto" : tm.preset || "custom");

/** Applies a choice to a copy of the team; only roles and the mode change, permissions such as `allow` never do. */
export function applyChoice(tm, choice, presetRoles, isOn = () => true) {
  const next = JSON.parse(JSON.stringify(tm));
  if (choice === "auto") { next.mode = "auto"; return next; }
  next.mode = "manual";
  next.preset = choice === "custom" ? null : choice;
  if (presetRoles[choice]) next.roles = JSON.parse(JSON.stringify(presetRoles[choice]));
  if (choice === "cheap" && !isOn("gemini") && isOn("claude")) next.roles.research = { agent: "claude", model: "haiku", effort: "low" };
  return next;
}

export function createTeam(c) {
  const { h, T, api, crew } = c;
  const root = h("div", { class: "teampane" });
  let tm = null, opt = null, queue = Promise.resolve();

  const allow = () => ({ ready: !!tm, free: !!tm?.allow?.free, astra: !!tm?.allow?.astra });
  function save(next) {
    tm = next; draw();
    queue = queue.then(async () => { const r = await api("team", next); if (next === tm) tm = r.team; c.onSaved(r.team); })
      .catch((e) => { c.toast(e.message, true); return load(); });
    return queue;
  }
  const setAllow = (patch) => save({ ...tm, allow: { ...tm.allow, ...patch } });
  const setRole = (role, patch) => save({ ...tm, preset: null, roles: { ...tm.roles, [role]: { ...tm.roles[role], ...patch } } });
  const unsupported = (agent, role) => !!(opt.agents[agent]?.unsupportedRoles?.includes(role) || opt.roles?.find((x) => x.id === role)?.unsupportedAgents?.includes(agent));

  function modelSelect(role, r, name) {
    const value = r.agent + "|" + r.model;
    const agents = ["claude", "codex", "gemini", "cursor", "free"].filter((a) => opt.agents[a] && (c.isOn(a) || a === r.agent) && (!unsupported(a, role) || a === r.agent));
    return h("select", { "aria-label": T("team.modelFor", { name }), onchange: (e) => { const i = e.target.value.indexOf("|"); setRole(role, { agent: e.target.value.slice(0, i), model: e.target.value.slice(i + 1) }); } },
      agents.map((a) => {
        const list = opt.agents[a].models?.length ? [...opt.agents[a].models] : ["auto"];
        if (a === r.agent && !list.includes(r.model)) list.push(r.model);
        return h("optgroup", { label: c.agentName(a) + (c.isOn(a) ? "" : T("mp.notConnectedSuffix")) }, list.map((m) => h("option", { value: a + "|" + m, selected: a + "|" + m === value || null }, m === "auto" ? c.agentName(a) + " · " + T("mp.auto") : c.modelLabel(a, m, opt.agents[a].labels?.[m]))));
      }));
  }
  function menu(e, m) {
    e.stopPropagation();
    c.menu(e.currentTarget,
      ...(m.enabled ? [[T("team.write"), () => crew.address(m.role, m.persona)]] : []),
      [T("team.editProfile"), () => crew.edit(m.persona ? null : m.role, m.persona)]);
  }
  function member(m) {
    const r = !m.persona && tm?.roles?.[m.role], manual = tm?.mode === "manual";
    let side = null, notes = [];
    if (m.enabled && r && manual) {
      if (m.role === "images") side = c.isOn("codex") ? h("span", { class: "team-fixed" }, T("team.imageModel")) : h("button", { type: "button", class: "linkbtn", onclick: c.connect }, T("tp.connectImages"));
      else {
        side = [modelSelect(m.role, r, m.name), tm.preset ? null : h("select", { class: "team-effort", "aria-label": T("team.effortFor", { name: m.name }), onchange: (e) => setRole(m.role, { effort: e.target.value }) }, EFFORTS.map((v) => h("option", { value: v, selected: v === (r.effort || "medium") || null }, T("effort." + v))))];
        if (!c.isOn(r.agent)) notes.push(c.insteadOf(m.role, r, tm));
        else if (unsupported(r.agent, m.role)) notes.push(T("team.researchUnsupported"));
        else if (r.agent === "cursor") notes.push(T("setupGuide.cursorNote"));
      }
    }
    return h("li", { class: "team-row" + (m.enabled ? "" : " paused"), "data-role": m.persona ? "persona" : m.role }, crew.avatar(m.avatar, m.status, "team-" + m.key), h("div", { class: "team-who" }, h("b", {}, m.name), h("small", {}, m.roleLabel)),
      h("div", { class: "team-side" }, side),
      m.key === "lead" ? h("span", {}) : h("button", {type:"button", class:"switch" + (m.enabled ? " on" : ""), role:"switch",
        "aria-label":m.name + " · " + T("settings.pane.team"), "aria-checked":String(m.enabled), disabled:m.locked,
        onclick:()=>crew.toggle(m)}),
      h("button", { type: "button", class: "icon-btn team-more", title: T("team.more", { name: m.name }), "aria-label": T("team.more", { name: m.name }), "aria-haspopup": "menu", onclick: (e) => menu(e, m) }, "···"),
      notes.length ? h("small", { class: "team-note" }, notes) : null);
  }
  function draw() {
    const at = root.contains(document.activeElement) ? [...root.querySelectorAll("button,select")].indexOf(document.activeElement) : -1;
    const choice = tm && teamChoice(tm);
    const choices = ["auto", ...PRESETS, ...(choice === "free" || (tm?.allow?.free && c.isOn("free")) ? ["free"] : []), "custom"];
    root.replaceChildren(...[
      tm ? h("div", { class: "opt" }, h("div", { class: "opt-main" }, h("div", { class: "opt-txt" }, h("div", { class: "opt-t" }, T("team.pick")), h("small", {}, T("team.pick." + choice))),
        h("select", { "aria-label": T("team.pick"), onchange: (e) => save(applyChoice(tm, e.target.value, c.presetRoles, c.isOn)) }, choices.map((v) => h("option", { value: v, selected: v === choice || null }, v === "auto" ? T("mp.auto") : T("team.preset." + v)))))) : null,
      opt?.pacing?.active ? h("p", { class: "opt-note" }, T("team.pacingNote", { window: T(opt.pacing.window === "weekly" ? "limits.weekly" : "limits.fiveHour"), pct: opt.pacing.pct })) : null,
      h("div",{class:"project-crew"},T("set.projectCrew"),h("span",{},String(crew.roster().length - 1)+" / "+(crew.roster(true).length - 1))),
      h("ul", { class: "team-list", role: "list" }, crew.roster(true).map(member)),
      h("button", { type: "button", class: "btn", onclick: () => crew.edit(null) }, T("set.addAgent")),
    ].filter(Boolean));
    if (at >= 0) [...root.querySelectorAll("button,select")][at]?.focus({ preventScroll: true });
  }
  async function load() {
    try {
      const data = await api(`team?orch=${encodeURIComponent(c.orchModel())}`);
      if (!c.current()) return;
      tm = data.team; opt = data.options;
      for (const role of ROLES) tm.roles[role] ||= role === "images" ? { agent: "codex" } : { agent: "codex", model: "auto", effort: "medium" };
      const same = (x, y) => ROLES.every((k) => x?.[k]?.agent === y?.[k]?.agent && (k === "images" || (x?.[k]?.model === y?.[k]?.model && x?.[k]?.effort === y?.[k]?.effort)));
      if (!tm.preset) tm.preset = Object.keys(c.presetRoles).find((p) => same(tm.roles, c.presetRoles[p])) || null;
      draw(); c.onLoaded();
    } catch (e) { if (c.current()) c.toast(e.message, true); }
  }
  draw();
  load();
  // Cursor models are discovered in the background; saved ones stay listed either way.
  if (c.isOn("cursor")) api("cursor-models").then((d) => { if (!c.current() || !opt?.agents?.cursor) return; opt.agents.cursor.models = [...new Set(["auto", ...(opt.agents.cursor.models || []), ...(d.models || [])])]; draw(); }).catch(() => {});
  return { root, draw, allow, setAllow };
}
