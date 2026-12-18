// Settings: every option has exactly one home. The list below is the single source for the categories, the search
// field and the command palette; test/settings-ui.test.js fails when a stored setting has no option here.
export const PANES = ["general", "connections", "models", "team", "safety", "limits", "project", "advanced"];

// Bookkeeping the app writes itself; not something a person sets.
export const INTERNAL_KEYS = ["autoUpdateMigrated", "autoUpdateNoteSeen"];

// id, category, title key; `adv` = under "Advanced", `keys` = stored settings it edits, `more` = extra text keys for search,
// `link` = search shows a link to the category instead of the whole block.
const o = (id, pane, title, extra = {}) => ({ id, pane, title, keys: [id], ...extra });
export const OPTIONS = [
  o("autoContinue", "general", "set.continue", { help: "set.continue.d", words: "autonomy otomatik" }),
  o("language", "general", "settings.langTitle", { words: "language english türkçe español deutsch français" }),
  o("theme", "general", "settings.theme", { keys: [], more: ["theme.dark", "theme.light"] }),
  o("notifyLevel", "general", "settings.notifLevel", { keys: ["notifications", "notifyLevel"] }),
  o("autoUpdate", "general", "settings.updates"),
  o("notifyFocusDnd", "general", "settings.notifDnd", { adv: true, help: "settings.notifDndDesc" }),
  o("animations", "general", "settings.animations", { adv: true }),
  o("updateCheck", "general", "settings.checkUpdates", { adv: true }),

  o("connections", "connections", "settings.pane.connections", { keys: [], bare: true, link: true, words: "claude codex gemini cursor ollama chatgpt login sign in" }),
  o("apis", "connections", "hub.apiConnections", { keys: [], adv: true, link: true, words: "api key kimi deepseek" }),

  o("autoModel", "models", "set.autoModel", { help: "mp.sub.auto" }),
  o("modelAdvice","models","fit.advice",{help:"fit.adviceHelp"}),
  o("autoAstra","models","fit.auto",{help:"fit.autoHelp"}),
  o("defaultModel", "models", "settings.defaultModel", { help: "set.defaultModel.d" }),
  o("defaultEffort", "models", "settings.defaultEffort"),
  o("modelGuide", "models", "side.modelGuide", { keys: [], help: "set.modelGuide.d", more: ["models.tabBenchmarks"] }),
  o("fastMode", "models", "settings.fastMode", { adv: true, help: "set.fastMode.d" }),
  o("freeMode", "models", "settings.freeMode", { adv: true, help: "set.freeMode.d" }),
  o("allowFree", "models", "settings.allowFree", { adv: true, help: "set.allowFree.d" }),
  o("allowGeminiOrchestrator", "models", "set.geminiLead", { adv: true, help: "set.geminiLead.d" }),

  o("team", "team", "settings.pane.team", { keys: [], bare: true, link: true, more: ["team.preset", "set.addAgent", "team.role.code", "team.role.review"] }),
  o("delegationFirst", "team", "set.delegateMore", { adv: true, help: "set.delegateMore.d" }),
  o("teamFree", "team", "team.freeTitle", { keys: [], adv: true, help: "set.teamFree.d" }),
  o("teamAstra", "team", "set.teamAstra", { keys: [], adv: true, help: "set.teamAstra.d" }),
  o("fallbackOrder", "team", "settings.fallbackOrder", { adv: true, help: "settings.fallbackOrderHelp" }),

  o("permissionMode", "safety", "settings.permTitle", { more: ["settings.perm.ask", "settings.perm.auto", "settings.perm.plan"] }),
  o("selfReview","safety","set.selfReview",{help:"set.selfReviewHelp"}),
  o("runTestsBeforeApply", "safety", "settings.runTestsBeforeApply", { help: "set.runTests.d" }),
  o("checkAfterApply", "safety", "settings.checkAfterApply", { adv: true, help: "set.checkAfter.d" }),

  o("planUsage", "limits", "side.planLimits", { keys: [], link: true, words: "quota" }),
  o("usage", "limits", "usage.title", { keys: [], help: "set.usage.d", more: ["usage.cost", "usage.tokens"] }),
  o("orchFallback", "limits", "settings.claudeLimitTitle"),
  o("orchFallbackOrder", "limits", "settings.orchFallbackOrder", { adv: true }),
  o("limitThreshold", "limits", "settings.threshold", { adv: true, help: "set.threshold.d" }),
  o("saveClaudeForPlanning", "limits", "settings.saveClaude", { adv: true, help: "set.saveClaude.d" }),
  o("pacingThreshold", "limits", "settings.pacingThreshold", { adv: true, help: "set.pacing.d" }),
  o("smartBudget", "limits", "set.smartBudget", { adv: true, help: "set.smartBudget.d" }),
  o("smartThreshold", "limits", "set.smartThreshold", { adv: true }),
  o("turnBudget", "limits", "settings.turnBudget", { adv: true, help: "set.turnBudget.d" }),

  o("testCommand", "project", "settings.testCommand", { keys: [] }),
  o("lintCommand", "project", "settings.lintCommand", { keys: [] }),
  o("instructions", "project", "settings.instructionsTitle", { keys: [] }),
  o("memory", "project", "set.memory", { keys: [], help: "set.memory.d" }),
  o("roblox", "project", "settings.robloxTitle", { keys: ["playtestEnabled", "playtestModel", "playtestMaxCalls", "playtestMaxScreenshots", "playtestMaxMinutes", "playtestAllowInput"],
    more: ["settings.robloxEnabled", "settings.robloxModel", "settings.robloxMaxCalls", "settings.robloxMaxShots", "settings.robloxAllowInput"] }),

  o("compactChats", "advanced", "settings.compactEnabled", { help: "set.compact.d" }),
  o("compactThreshold", "advanced", "settings.compactThreshold"),
  o("backup", "advanced", "settings.backupTitle", { keys: [], help: "set.backup.d" }),
  o("singleWorker", "advanced", "set.singleWorker", { keys: [], help: "set.singleWorker.d" }),
  o("shortcuts", "advanced", "keys.title", { keys: [] }),
];

// "İnceleme" must match "inceleme" and "sinir" must match "sınır": compare without case and accents.
export const fold = (s) => String(s ?? "").toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ı/g, "i");

/** Options whose title, help, category or extra words contain every typed word, best (title) matches first. */
export function searchOptions(query, T, options = OPTIONS) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return options.map((opt) => {
    const title = fold(T(opt.title));
    const rest = fold([opt.help && T(opt.help), T("settings.pane." + opt.pane), ...(opt.more || []).map((k) => T(k)), opt.words, opt.id].filter(Boolean).join(" "));
    if (!words.every((w) => title.includes(w) || rest.includes(w))) return null;
    return { opt, score: words.filter((w) => title.includes(w)).length };
  }).filter(Boolean).sort((a, b) => b.score - a.score).map((x) => x.opt);
}

/** One renderer per option id. Each returns { control?, help?, body? }; unknown ids would leave an option without a home. */
export function createControls(c) {
  const { h, T } = c;
  const S = () => c.data().settings, locked = (k) => !!c.data().envLocked?.[k];
  const button = (label, onclick, extra = {}) => h("button", { type: "button", class: "btn", onclick, ...extra }, label);
  const sw = (opt, on, change, disabled = false) => h("button", { type: "button", class: "switch" + (on ? " on" : ""), role: "switch", "aria-checked": String(!!on), "aria-label": T(opt.title).trim(), disabled: disabled || null, onclick: () => change(!on) });
  const toggle = (key, more = {}) => (opt) => ({ control: sw(opt, !!S()[key], (v) => c.patch({ [key]: v }), locked(key)), ...more });
  const cap = (s) => s.charAt(0).toLocaleUpperCase(T("hub.locale")) + s.slice(1);
  const select = (opt, choices, cur, change, disabled = false) => h("select", { "aria-label": T(opt.title).trim(), disabled: disabled || null, onchange: (e) => change(e.target.value) },
    choices.map(([v, label]) => h("option", { value: String(v), selected: v === cur || null }, cap(label))));
  const number = (opt, { key, min, max, scale = 1, unit = "%", error, disabled = false, valid = () => true }) => {
    const shown = Math.round(S()[key] / scale);
    return { control: h("span", { class: "opt-num" }, h("input", { type: "number", min, max, step: 1, value: shown, "aria-label": T(opt.title), disabled: disabled || locked(key) || null, onchange: (e) => {
      const v = Math.round(Number(e.target.value));
      if (!Number.isFinite(v) || v < min || v > max || !valid(v)) { c.toast(T(error), true); e.target.value = shown; return; }
      c.patch({ [key]: v * scale });
    } }), h("span", { "aria-hidden": "true" }, unit)) };
  };
  const order = (key) => () => {
    const list = S()[key], move = (i, d) => { const next = [...list]; [next[i], next[i + d]] = [next[i + d], next[i]]; c.patch({ [key]: next }); };
    return { body: h("ol", { class: "opt-order" }, list.map((id, i) => h("li", {}, h("span", { class: "opt-logo", "aria-hidden": "true" }, c.logo(id)), h("span", { class: "opt-name" }, c.agentName(id)),
      h("button", { type: "button", class: "icon-btn", "aria-label": T("settings.moveUp") + ": " + c.agentName(id), title: T("settings.moveUp"), disabled: i === 0 || locked(key) || null, onclick: () => move(i, -1) }, "↑"),
      h("button", { type: "button", class: "icon-btn", "aria-label": T("settings.moveDown") + ": " + c.agentName(id), title: T("settings.moveDown"), disabled: i === list.length - 1 || locked(key) || null, onclick: () => move(i, 1) }, "↓")))) };
  };
  const command = (field, placeholder, help) => (opt) => {
    const input = h("input", { type: "text", "aria-label": T(opt.title), spellcheck: "false", value: c.commands[field], placeholder, oninput: (e) => { c.commands[field] = e.target.value; },
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); c.saveCommands(); } } });
    return { help, body: h("div", { class: "opt-cmd" }, input, button(T("drawer.save"), () => c.saveCommands())) };
  };
  const open = (id) => () => ({ control: button(T("set.open"), () => c.actions[id]()) });
  const block = (id) => (opt) => ({ body: c.blocks[id](opt) });

  return {
    language: (opt) => ({ control: select(opt, [["auto", T("settings.lang.auto")], ["en", "English"], ["tr", "Türkçe"], ["es", "Español"], ["de", "Deutsch"], ["fr", "Français"]], S().language || "auto", (language) => c.patch({ language })) }),
    theme: (opt) => ({ control: select(opt, ["auto", "light", "dark"].map((v) => [v, T("theme." + v)]), c.theme(), c.setTheme) }),
    notifyLevel: (opt) => {
      const cur = S().notifications === false ? "off" : S().notifyLevel || "important", lock = locked("notifications");
      const choices = ["important", "all", "off"].filter((v) => !lock || (v === "off") === (S().notifications === false)).map((v) => [v, T("settings.notifLevel." + v)]);
      return { help: T(`settings.notifLevel.${cur}Desc`), control: select(opt, choices, cur, c.setNotifyLevel) };
    },
    autoUpdate: (opt) => {
      if (c.windows) return { control: h("a", { class: "btn", href: "https://github.com/OnurSamett/tokenwise-studio/releases/latest/download/tokenwise-studio-windows.zip", target: "_blank", rel: "noopener" }, T("side.update")) };
      const cur = S().autoUpdate || "notify";
      return { help: T(`settings.upd.${cur}Desc`), control: select(opt, ["auto", "notify", "off"].map((v) => [v, T("settings.upd." + v)]), cur, (autoUpdate) => c.patch({ autoUpdate })),
        body: S().autoUpdateNoteSeen === false ? h("p", { class: "opt-note" }, T("settings.updNote"), " ", button(T("settings.updNoteOk"), () => c.patch({ autoUpdateNoteSeen: true }))) : null };
    },
    notifyFocusDnd: (opt) => ({ control: sw(opt, S().notifyFocusDnd !== false, (v) => c.patch({ notifyFocusDnd: v }), S().notifications === false) }),
    animations: toggle("animations"),
    updateCheck: toggle("updateCheck"),

    connections: block("connections"),
    apis: block("apis"),

    autoContinue: toggle("autoContinue"),
    modelAdvice: toggle("modelAdvice"),
    autoAstra: toggle("autoAstra"),
    autoModel: toggle("autoModel"),
    defaultModel: (opt) => ({ control: select(opt, c.modelChoices(S().defaultModel), S().defaultModel, (defaultModel) => c.patch({ defaultModel }), locked("defaultModel")) }),
    defaultEffort: (opt) => ({ control: select(opt, ["low", "medium", "high", "xhigh"].map((v) => [v, T("effort." + v)]), S().defaultEffort, (defaultEffort) => c.patch({ defaultEffort }), locked("defaultEffort")) }),
    modelGuide: open("modelGuide"),
    fastMode: toggle("fastMode"),
    freeMode: toggle("freeMode"),
    allowFree: toggle("allowFree"),
    allowGeminiOrchestrator: (opt) => {
      const missing = c.data().agyInstalled === false;
      return { ...(missing ? { help: T("settings.allowGeminiNoAgy") } : {}), control: sw(opt, S().allowGeminiOrchestrator !== false && !missing, (v) => c.patch({ allowGeminiOrchestrator: v }), missing || locked("allowGeminiOrchestrator")) };
    },

    team: block("team"),
    delegationFirst: toggle("delegationFirst"),
    teamFree: (opt) => ({ control: sw(opt, c.teamAllow().free, (v) => c.setTeamAllow({ free: v }), !c.teamAllow().ready) }),
    teamAstra: (opt) => ({ control: sw(opt, c.teamAllow().astra, (v) => c.setTeamAllow({ astra: v }), !c.teamAllow().ready) }),
    fallbackOrder: order("fallbackOrder"),

    permissionMode: (opt) => {
      const cur = S().permissionMode, desc = { "full-auto": "fullDesc", ask: "askDesc", "auto-apply": "autoDesc", "plan-only": "planDesc" };
      return { help: T("settings.perm." + desc[cur]), control: select(opt, [["ask", T("settings.perm.ask")], ["full-auto", "Full Auto"], ["auto-apply", T("settings.perm.auto")], ["plan-only", T("settings.perm.plan")]], cur, (permissionMode) => c.patch({ permissionMode }), locked("permissionMode")) };
    },
    selfReview: toggle("selfReview"),
    runTestsBeforeApply: toggle("runTestsBeforeApply"),
    checkAfterApply: toggle("checkAfterApply"),

    planUsage: block("planUsage"),
    usage: open("usage"),
    orchFallback: (opt) => ({ help: T(`settings.fb.${S().orchFallback}Desc`), control: select(opt, ["auto", "ask", "off"].map((v) => [v, T("settings.fb." + v)]), S().orchFallback, (orchFallback) => c.patch({ orchFallback }), locked("orchFallback")) }),
    orchFallbackOrder: order("orchFallbackOrder"),
    limitThreshold: (opt) => number(opt, { key: "limitThreshold", min: 50, max: 100, error: "settings.thresholdErr" }),
    saveClaudeForPlanning: toggle("saveClaudeForPlanning"),
    pacingThreshold: (opt) => number(opt, { key: "pacingThreshold", min: 50, max: 89, error: "settings.pacingThresholdErr", disabled: !S().saveClaudeForPlanning || S().limitThreshold <= 50, valid: (v) => v < S().limitThreshold }),
    smartBudget: toggle("smartBudget"),
    smartThreshold: (opt) => number(opt, { key: "smartThreshold", min: 50, max: 100, error: "settings.thresholdErr", disabled: !S().smartBudget }),
    turnBudget: (opt) => number(opt, { key: "turnBudget", min: 0, max: 50000, scale: 1000, unit: "k", error: "hub.budget.badTokens", valid: (v) => v === 0 || v >= 10 }),

    testCommand: (opt) => {
      const d = c.testInfo(), r = command("command", d?.detected?.label || T("settings.testCmdPlaceholder"), d?.detected ? T("set.testDetected", { command: d.detected.label }) : T("set.testNone"))(opt);
      // A command that came with the project is never run before the user agrees; say so next to the field.
      return d?.projectProvided ? { ...r, body: [r.body, h("p", { class: "opt-note warn" }, T("settings.testCmdProject", { command: d.override || d.lint || "" }))] } : r;
    },
    lintCommand: (opt) => command("lint", T("settings.lintCmdPlaceholder"))(opt),
    instructions: () => {
      const i = c.instructions();
      return { help: !i ? T("settings.instructionsErr") : i.loaded ? i.source : T("set.instructions.d"), control: i ? button(T(i.loaded || i.exists ? "set.edit" : "set.create"), () => c.actions.instructions()) : null };
    },
    memory: (opt) => ({ control: button(T(c.isOpen("memory") ? "set.close" : "set.open"), () => c.toggleOpen("memory"), { "aria-expanded": String(c.isOpen("memory")) }), body: c.isOpen("memory") ? c.blocks.memory(opt) : null }),
    roblox: () => {
      const s = S(), st = c.roblox(), sub = (title, node, help) => h("div", { class: "opt" }, h("div", { class: "opt-main" }, h("div", { class: "opt-txt" }, h("div", { class: "opt-t" }, T(title)), help ? h("small", {}, T(help)) : null), node));
      const num = (key, title, max) => sub(title, h("span", { class: "opt-num" }, h("input", { type: "number", min: 1, max, step: 1, value: s[key], "aria-label": T(title), disabled: locked(key) || null, onchange: (e) => c.patch({ [key]: Number(e.target.value) }) })));
      const status = !st ? T("settings.robloxChecking") : [T(st.found ? "settings.robloxMcpFound" : "settings.robloxMcpMissing"), st.found ? T(st.signatureOk ? "settings.robloxSigOk" : "settings.robloxSigFail") : null, T(st.studioRunning ? "settings.robloxStudioOn" : "settings.robloxStudioOff")].filter(Boolean).join(" · ");
      return { help: status, control: sw({ title: "settings.robloxEnabled" }, s.playtestEnabled, (v) => c.patch({ playtestEnabled: v }), locked("playtestEnabled")),
        body: s.playtestEnabled ? h("div", { class: "opt-sub" },
          sub("settings.robloxModel", select({ title: "settings.robloxModel" }, [["sonnet", "Claude Sonnet"], ["haiku", "Claude Haiku"], ["opus", "Claude Opus"], ["codex:sol", "Codex Sol"], ["codex:terra", "Codex Terra"]], s.playtestModel || "sonnet", (v) => c.patch({ playtestModel: v }), locked("playtestModel")), "settings.robloxCodexNote"),
          num("playtestMaxCalls", "settings.robloxMaxCalls", 200), num("playtestMaxScreenshots", "settings.robloxMaxShots", 100), num("playtestMaxMinutes", "settings.robloxMaxMins", 30),
          sub("settings.robloxAllowInput", sw({ title: "settings.robloxAllowInput" }, s.playtestAllowInput, (v) => c.patch({ playtestAllowInput: v }), locked("playtestAllowInput")), "settings.robloxAllowInputDesc")) : null };
    },

    compactChats: toggle("compactChats"),
    compactThreshold: (opt) => number(opt, { key: "compactThreshold", min: 60, max: 400, scale: 1000, unit: "k", error: "settings.compactThresholdErr", disabled: !S().compactChats }),
    backup: () => {
      const b = c.backup();
      return { control: button(T(b.busy ? "settings.backingUp" : "settings.backupBtn"), () => c.actions.backup(), { disabled: b.busy || null }), body: b.text ? h("p", { class: "opt-note", role: "status" }, b.text) : null };
    },
    singleWorker: open("singleWorker"),
    shortcuts: open("shortcuts"),
  };
}

/** Draws the sheet body: search field and categories on the left, options on the right. */
export function mountSettings(c, { pane = "general", focus = null } = {}) {
  const { h, T } = c;
  const controls = createControls(c);
  const visible = () => OPTIONS.filter((opt) => opt.id !== "roblox" || c.showRoblox());
  let query = "", openAdv = new Set(), target = focus;
  if (!PANES.includes(pane)) pane = "general";
  const aim = (id) => { const opt = OPTIONS.find((x) => x.id === id); if (opt?.adv) openAdv.add(opt.pane); target = id; return opt; };
  if (focus) aim(focus);
  const go = (next, id) => { query = ""; search.value = ""; pane = next; target = null; if (id) aim(id); draw(); };

  const row = (opt) => {
    const r = controls[opt.id](opt) || {};
    if (opt.bare) return h("div", { class: "opt bare", "data-opt": opt.id, tabindex: "-1" }, r.body);
    const help = r.help ?? (opt.help ? T(opt.help) : null), lock = opt.keys.some((k) => c.data().envLocked?.[k]);
    return h("div", { class: "opt", "data-opt": opt.id, tabindex: "-1" },
      h("div", { class: "opt-main" }, h("div", { class: "opt-txt" }, h("div", { class: "opt-t" }, T(opt.title).trim(), lock ? h("span", { class: "envlock" }, T("settings.envLocked")) : null), help ? h("small", {}, help) : null), r.control),
      r.body);
  };
  const link = (opt) => h("button", { type: "button", class: "opt opt-link", "data-opt": opt.id, onclick: () => go(opt.pane, opt.id) }, h("span", { class: "opt-t" }, T(opt.title)), h("span", { class: "opt-chev", "aria-hidden": "true" }));

  const search = h("input", { type: "search", class: "set-search", placeholder: T("set.search"), "aria-label": T("set.search"), autocomplete: "off", spellcheck: "false",
    oninput: (e) => { query = e.target.value; draw(); }, onkeydown: (e) => { if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); go(pane); } } });
  const nav = h("div", { class: "set-tabs", role: "tablist", "aria-orientation": "vertical", "aria-label": T("settings.nav"), onkeydown: (e) => {
    const i = PANES.indexOf(pane), n = PANES.length, to = { ArrowDown: (i + 1) % n, ArrowRight: (i + 1) % n, ArrowUp: (i - 1 + n) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault(); go(PANES[to]); nav.querySelector("[aria-selected=true]")?.focus();
  } });
  const body = h("div", { class: "set-pane", id: "setpane", role: "tabpanel" });
  const root = h("div", { class: "d-body set-body" }, h("div", { class: "set-nav" }, search, nav), body);

  const FOCUS = "button, input, select, textarea, a[href], summary";
  function draw() {
    // Redrawing must not move the keyboard: remember which control of which option had focus.
    const at = body.contains(document.activeElement) ? document.activeElement : null, box = at?.closest("[data-opt]");
    const keep = box && { id: box.dataset.opt, i: [...box.querySelectorAll(FOCUS)].indexOf(at) };
    const top = body.scrollTop, where = query.trim() ? "?" : pane;
    const found = query.trim() ? searchOptions(query, T, visible()) : null;
    nav.replaceChildren(...PANES.map((k) => h("button", { type: "button", role: "tab", id: "setnav-" + k, "aria-selected": String(!found && pane === k), "aria-controls": "setpane", tabindex: pane === k ? "0" : "-1", onclick: () => { go(k); nav.querySelector("#setnav-" + k)?.focus(); } }, T("settings.pane." + k))));
    if (found) {
      body.setAttribute("aria-label", T("set.search"));
      body.replaceChildren(...(found.length
        ? PANES.map((p) => [p, found.filter((x) => x.pane === p)]).filter(([, l]) => l.length).sort((a, b) => found.indexOf(a[1][0]) - found.indexOf(b[1][0])).map(([p, l]) => h("section", { class: "set-found" }, h("h4", {}, T("settings.pane." + p)), l.map((x) => (x.link ? link(x) : row(x)))))
        : [h("p", { class: "opt-empty", role: "status" }, T("set.noResults"))]));
    } else {
      const mine = visible().filter(x => x.pane === pane);
      const adv = mine.filter(x => x.adv), p = pane;
      body.setAttribute("aria-label", T("settings.pane." + pane));
      body.replaceChildren(...mine.filter((x) => !x.adv).map(row),
        ...(adv.length ? [h("details", { class: "opt-adv", open: openAdv.has(p) || null, ontoggle: (e) => { if (e.currentTarget.open) openAdv.add(p); else openAdv.delete(p); } }, h("summary", {}, T("set.advanced")), adv.map(row))] : []));
    }
    body.scrollTop = body.dataset.where === where ? top : 0;
    body.dataset.where = where;
    if (keep?.i >= 0) body.querySelector(`[data-opt="${keep.id}"]`)?.querySelectorAll(FOCUS)[keep.i]?.focus({ preventScroll: true });
    if (target) { const el = body.querySelector(`[data-opt="${target}"]`); target = null; if (el) { el.classList.add("found"); (el.querySelector(FOCUS) || el).focus({ preventScroll: true }); el.scrollIntoView({ block: "nearest" }); } }
  }
  draw();
  return { root, draw, search, go, pane: () => pane };
}
