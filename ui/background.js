// Scheduled plan-only runs. Plans never apply changes; each run starts a normal Studio chat in plan-only mode.
const localInput = (ms) => {
  const d = new Date(ms);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

// What happened to an entry, as one stable key the UI can label.
export function runOutcome(item, chat) {
  if (item.status === "failed" || item.lastStatus === "failed") return "failed";
  if (item.lastStatus === "missed") return "missed";
  if (item.lastStatus === "interrupted" || item.status === "interrupted") return "interrupted";
  if (item.lastStatus === "started" || item.status === "started") {
    if (!item.chatId) return "skipped";
    if (!chat) return "chatGone";
    if (chat.status === "running") return "running";
    if (chat.status === "error") return "chatFailed";
    return "completed";
  }
  return "";
}

export function mountBackground({ h, api, t, content, current, state, openChat, openWorkflows, project, more }) {
  const prompt = h("textarea", { rows: 3, maxlength: 4000, required: true, name: "prompt" });
  const time = h("input", { type: "datetime-local", required: true, name: "time" });
  const repeat = h("select", { name: "repeat" },
    h("option", { value: "once" }, t("hub.background.once")),
    h("option", { value: "daily" }, t("hub.background.daily")));
  // Consent is never remembered: it must be given again for every plan, including edits.
  const consent = h("input", { type: "checkbox", required: true, name: "consent" });
  const consentRow = h("label", { class: "background-consent" }, consent, t("hub.background.consent"));
  const submit = h("button", { type: "submit", class: "primary" }, t("hub.background.schedule"));
  const cancelEdit = h("button", { type: "button", hidden: true, "data-action": "cancel-edit" }, t("hub.cancel"));
  const workflowsBtn = typeof openWorkflows === "function"
    ? h("button", { type: "button", "data-action": "open-workflows", onclick: () => openWorkflows() }, t("hub.background.workflows"))
    : null;
  const error = h("p", { role: "alert", class: "hub-note background-error" });
  const blocked = h("p", { class: "hub-note background-blocked", role: "status", hidden: true });
  const queue = h("section", { "aria-label": t("hub.background.queueTitle"), class: "background-queue" });
  const statusLabels = {
    scheduled: t("hub.background.scheduled"),
    started: t("hub.background.started"),
    failed: t("hub.background.failed"),
    missed: t("hub.background.missed"),
    interrupted: t("hub.background.interrupted"),
    paused: t("hub.background.paused"),
  };
  let items = [];
  let updating = false;
  let hydrated = false;
  let revision = 0;
  let editing = null;
  let askFallback = false;
  let geminiLead = false;
  let lastView = "";

  const label = (text, node) => h("label", {}, text, node);
  const row = (...children) => h("div", { class: "hub-row" }, children);
  const note = (text) => h("p", { class: "hub-note" }, text);
  const format = (value) => new Date(value).toLocaleString(t("hub.locale"), { dateStyle: "medium", timeStyle: "short" });
  const chats = () => (typeof state === "function" ? state()?.chats : null) || [];
  const chatFor = (item) => (item.chatId ? chats().find((c) => c.id === item.chatId) : null);

  // New plans always need consent. An edit needs a fresh tick only when what the plan does changes or its consent ran out.
  const consentNeeded = () => !editing || prompt.value.trim() !== editing.prompt || repeat.value !== editing.repeat
    || editing.consentExpired || editing.status !== "scheduled";
  function controls() {
    const needed = consentNeeded();
    consentRow.hidden = !needed;
    consent.required = needed;
    if (workflowsBtn) workflowsBtn.disabled = typeof project === "function" && !project();
    submit.disabled = updating || !hydrated || askFallback || geminiLead || !prompt.value.trim() || !time.value || (needed && !consent.checked);
  }

  function outcomeNote(item, chat) {
    const outcome = runOutcome(item, chat);
    if (!outcome) return null;
    const when = item.lastRun ? " · " + format(item.lastRun) : "";
    const text = t("hub.background.last") + ": " + t("hub.background.outcome." + outcome) + when;
    const bad = ["failed", "chatFailed", "skipped", "missed", "interrupted"].includes(outcome);
    return h("small", { class: "background-last" + (bad ? " bad" : ""), "data-outcome": outcome }, text);
  }

  const actions = (name, ...buttons) => { const [first, ...rest] = buttons.filter(Boolean); return row(first, rest.length ? more(name, rest) : null); };
  function render() {
    const sorted = [...items].sort((a, b) => {
      const pending = Number(b.status === "scheduled") - Number(a.status === "scheduled");
      return pending || (a.status === "scheduled" ? a.time - b.time : b.time - a.time);
    });
    queue.replaceChildren(h("h4", {}, t("hub.background.queueTitle")),
      ...(sorted.length ? sorted.map((item) => {
        const scheduled = item.status === "scheduled";
        const chat = chatFor(item);
        const frequency = item.repeat === "daily" ? t("hub.background.daily") : t("hub.background.once");
        const summary = chat?.turns?.at(-1)?.reply;
        return h("section", { class: "background-item", "data-id": item.id, "data-status": item.status },
          row(h("strong", {}, statusLabels[item.status] || item.status),
            h("small", {}, frequency + " · " + format(item.time))),
          h("p", {}, item.prompt),
          item.consentExpired ? h("p", { class: "hub-note bad background-expired", "data-consent": "expired" }, t("hub.background.consentExpired")) : null,
          item.status === "paused" ? h("p", { class: "hub-note bad background-paused", "data-paused": item.pausedReason || "" }, t("hub.background.pausedIdentity")) : null,
          outcomeNote(item, chat),
          item.lastError ? h("p", { class: "hub-note bad background-reason", "data-role": "reason" }, item.lastError) : null,
          summary ? h("p", { class: "hub-note background-result" }, summary.length > 240 ? summary.slice(0, 240) + "…" : summary) : null,
          actions(item.prompt,
            item.chatId && chat ? h("button", { type: "button", "data-action": "open-chat", onclick: () => openChat(item.chatId) }, t("hub.mission.openChat")) : null,
            item.consentExpired || item.status === "paused" ? h("button", { type: "button", "data-action": "renew", disabled: updating, onclick: () => edit(item) }, t("hub.background.renew"))
              : scheduled ? h("button", { type: "button", "data-action": "edit", disabled: updating, onclick: () => edit(item) }, t("hub.edit")) : null,
            h("button", { type: "button", class: "danger", "data-action": "remove", disabled: updating, onclick: () => action("background-remove", { id: item.id }) },
              scheduled ? t("hub.background.cancelSchedule") : t("hub.background.removeEntry"))));
      }) : [note(t("hub.background.empty"))]));
    controls();
  }

  function edit(item) {
    editing = item;
    prompt.value = item.prompt;
    time.value = localInput(Math.max(item.time, Date.now() + 60_000));
    repeat.value = item.repeat;
    consent.checked = false;
    submit.textContent = item.consentExpired || item.status === "paused" ? t("hub.background.renew") : t("hub.background.saveChanges");
    cancelEdit.hidden = false;
    planner.open = true;
    error.textContent = "";
    controls();
    prompt.focus();
  }
  function resetForm() {
    editing = null;
    prompt.value = "";
    time.value = "";
    repeat.value = "once";
    consent.checked = false;
    submit.textContent = t("hub.background.schedule");
    cancelEdit.hidden = true;
  }
  cancelEdit.addEventListener("click", () => { resetForm(); error.textContent = ""; controls(); });

  async function fetchItems() {
    if (!current() || updating) return;
    const request = ++revision;
    try {
      const data = await api("background");
      if (!current() || updating || request !== revision) return;
      items = data.items;
      const view = JSON.stringify([items, chats().filter((c) => items.some((i) => i.chatId === c.id)).map((c) => [c.id, c.status, c.turns?.length])]);
      if (!hydrated || view !== lastView) { lastView = view; render(); }
      if (!hydrated) planner.open = !items.length;
      hydrated = true;
      controls();
    } catch (e) {
      if (current() && request === revision) error.textContent = e.message;
    }
  }

  async function action(route, body, afterSuccess) {
    if (!current() || updating) return;
    updating = true;
    revision++;
    error.textContent = "";
    render();
    try {
      const data = await api(route, body);
      if (!current()) return;
      items = data.items;
      if (afterSuccess) afterSuccess();
    } catch (e) {
      if (current()) error.textContent = e.message;
    } finally {
      updating = false;
      lastView = "";
      if (current()) render();
    }
  }

  // One atomic server call: the plan is changed in place, so a rejected edit loses nothing.
  async function saveEdit(old, input) {
    if (!current() || updating) return;
    if (!old.consentExpired && old.status === "scheduled" && input.prompt === old.prompt && input.time === old.time && input.repeat === old.repeat) {
      error.textContent = t("hub.background.noChanges");
      return;
    }
    await action("background-update", { id: old.id, ...input }, resetForm);
  }

  const form = h("form", { class: "background-form", onsubmit: (event) => {
    event.preventDefault();
    const selectedTime = new Date(time.value).getTime();
    if (!Number.isFinite(selectedTime) || selectedTime <= Date.now()) {
      error.textContent = t("hub.background.chooseFuture");
      return;
    }
    if (selectedTime - Date.now() > 90 * 86_400_000) {
      error.textContent = t("hub.background.tooFar");
      return;
    }
    const input = { prompt: prompt.value.trim(), time: selectedTime, repeat: repeat.value, consent: consent.checked };
    if (editing) void saveEdit(editing, input);
    else void action("background-add", input, resetForm);
  } }, h("section", {},
    label(t("hub.background.promptLabel"), prompt),
    row(label(t("hub.background.firstRun"), time), label(t("hub.background.repeat"), repeat)),
    consentRow,
    row(submit, cancelEdit),
    note(t("hub.background.planOnly") + " " + t("hub.background.missedNote"))));
  // Why plans cannot run, and errors, stay visible outside the folded form.
  const planner = h("details", { class: "background-new" }, h("summary", {}, t("hub.background.new")), form);
  for (const input of [prompt, time, consent]) input.addEventListener("input", controls);
  time.max = localInput(Date.now() + 89 * 86_400_000);
  content.append(h("div", { class: "hub-row background-head" }, note(t("hub.background.intro")), workflowsBtn), blocked, planner, error, queue);
  controls();

  // When Studio is set to ask before switching models, scheduled plans cannot run unattended.
  api("settings").then((data) => {
    if (!current()) return;
    askFallback = data?.settings?.orchFallback === "ask";
    // Gemini's plan mode does not block commands, so it cannot lead an unattended plan-only run.
    geminiLead = ["hydrogen", "argon", "neon", "carbon"].includes(data?.settings?.defaultModel);
    blocked.hidden = !(askFallback || geminiLead);
    blocked.textContent = askFallback ? t("hub.background.askBlocked") : geminiLead ? t("hub.background.geminiBlocked") : "";
    controls();
  }).catch(() => {});
  void fetchItems();

  const timer = setInterval(() => {
    if (current()) void fetchItems();
    else clearInterval(timer);
  }, 5_000);
}
