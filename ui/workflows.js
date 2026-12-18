const COPY = {
  en: {
    title: "Workflows", intro: "Reuse prompts, set reminders, and schedule runs for this project.",
    templates: "Templates", saved: "Saved workflows", reminders: "Reminders",
    new: "New workflow", edit: "Edit workflow", empty: "No saved workflows yet.",
    noReminders: "No reminders scheduled.", add: "Add to composer", schedule: "Set reminder",
    name: "Workflow name", prompt: "Prompt", save: "Save workflow", close: "Close",
    cancel: "Cancel", remove: "Delete", when: "Date and time", repeat: "Repeat",
    once: "Once", daily: "Daily", weekly: "Weekly", saveReminder: "Save reminder",
    due: "Ready to run", past: "Choose a future date and time.",
    reminderNote: "Reminders appear here when Studio is open.",
    storageError: "Studio could not save this change in your browser.",
    confirmDelete: "Delete this workflow and its reminders?",
    automations: "Automatic runs", automate: "Schedule automatic run", enable: "Enable automatic run",
    automationNote: "Studio runs these prompts in plan mode while this project is open. Missed times are skipped. Each run can use provider credits or subscription limits.",
    automationConsent: "Run this prompt automatically. I understand it can use provider credits or subscription limits.",
    usageNote: "This workflow includes local Tokenwise usage totals in the request sent to your provider.",
    automationUnavailable: "Automatic runs require a Studio window with browser lock support.",
    noAutomations: "No automatic runs enabled.", onCommit: "When the current commit changes",
    lastRun: "Last run", completed: "Completed", skipped: "Skipped", failed: "Automatic run failed",
    started: "Started", removeAutomation: "Disable",
  },
  tr: {
    title: "İş akışları", intro: "Bu projede istemleri yeniden kullanın, hatırlatıcı kurun ve çalıştırmaları planlayın.",
    templates: "Şablonlar", saved: "Kayıtlı iş akışları", reminders: "Hatırlatıcılar",
    new: "Yeni iş akışı", edit: "İş akışını düzenle", empty: "Henüz kayıtlı iş akışı yok.",
    noReminders: "Henüz hatırlatıcı kurulmadı.", add: "Mesaj alanına ekle", schedule: "Hatırlatıcı kur",
    name: "İş akışının adı", prompt: "İstem", save: "İş akışını kaydet", close: "Kapat",
    cancel: "İptal", remove: "Sil", when: "Tarih ve saat", repeat: "Tekrar",
    once: "Bir kez", daily: "Her gün", weekly: "Her hafta", saveReminder: "Hatırlatıcıyı kaydet",
    due: "Çalıştırmaya hazır", past: "Gelecekte bir tarih ve saat seçin.",
    reminderNote: "Hatırlatıcılar Studio açıkken burada görünür.",
    storageError: "Studio bu değişikliği tarayıcınıza kaydedemedi.",
    confirmDelete: "Bu iş akışı ve hatırlatıcıları silinsin mi?",
    automations: "Otomatik çalıştırmalar", automate: "Otomatik çalıştırma planla", enable: "Otomatik çalıştırmayı etkinleştir",
    automationNote: "Studio bu istemleri proje açıkken plan modunda çalıştırır. Kaçırılan saatler atlanır. Her çalıştırma sağlayıcı kredisi veya abonelik kotası kullanabilir.",
    automationConsent: "Bu istemi otomatik çalıştır. Sağlayıcı kredisi veya abonelik kotası kullanabileceğini anlıyorum.",
    usageNote: "Bu iş akışı, yerel Tokenwise kullanım toplamlarını sağlayıcıya gönderilen isteğe ekler.",
    automationUnavailable: "Otomatik çalıştırma için tarayıcı kilitlerini destekleyen bir Studio penceresi gerekir.",
    noAutomations: "Etkin otomatik çalıştırma yok.", onCommit: "Mevcut commit değiştiğinde",
    lastRun: "Son çalıştırma", completed: "Tamamlandı", skipped: "Atlandı", failed: "Otomatik çalıştırma başarısız oldu",
    started: "Başladı", removeAutomation: "Devre dışı bırak",
  },
};

const TEMPLATES = {
  en: [
    ["review", "Code review", "Review the current changes. Report bugs and regressions in priority order with file locations, impact, and suggested fixes."],
    ["test", "Test plan", "Inspect the current changes and relevant existing tests. Propose a focused test plan that covers normal behavior, edge cases, and failure paths."],
    ["release", "Release notes", "Summarize changes since the last release. Draft user-facing release notes with highlights and any required upgrade steps."],
  ],
  tr: [
    ["review", "Kod incelemesi", "Güncel değişiklikleri incele. Hataları ve gerilemeleri önem sırasıyla, dosya konumları, etkileri ve düzeltme önerileriyle bildir."],
    ["test", "Test planı", "Güncel değişiklikleri ve ilgili mevcut testleri incele. Normal davranışı, uç durumları ve hata senaryolarını kapsayan bir test planı öner."],
    ["release", "Sürüm notları", "Son sürümden bu yana yapılan değişiklikleri özetle. Öne çıkan değişiklikleri ve gerekli yükseltme adımlarını içeren kullanıcı odaklı sürüm notları hazırla."],
  ],
};

const KEY = "tokenwise.workflow.v1:";
const AUTO_KEY = "tokenwise.workflow.automatic.v1:";
const CHANGED = "tokenwise-workflows-changed";
const PERIODS = ["once", "daily", "weekly"];
const AUTOMATION_PERIODS = ["daily", "weekly"];
const HEAD_POLL_MS = 30_000;
const SCHEDULE_GRACE_MS = 60_000;
const storageKey = (project) => KEY + project;
const autoKey = (project) => AUTO_KEY + project;
const currentLanguage = (language) => (typeof language === "function" ? language() : language) === "tr" ? "tr" : "en";

const PRESETS = {
  en: [
    { name: "Morning project review", prompt: "Review the current project state and recent changes. Summarize noteworthy changes, flag problems, and suggest priorities for today.", repeat: "daily" },
    { name: "Weekly usage review", prompt: "Review the last seven days of Tokenwise usage. Summarize totals and provider or model trends, flag unusual changes, and identify missing data.", repeat: "weekly", usage: true },
    { name: "Review new commits", prompt: "Review the changes between the previous and current project commits. Report any bugs and regressions with file locations and suggested fixes.", repeat: "commit" },
  ],
  tr: [
    { name: "Sabah proje incelemesi", prompt: "Projenin mevcut durumunu ve son değişiklikleri incele. Önemli değişiklikleri özetle, sorunları belirt ve bugün için öncelikler öner.", repeat: "daily" },
    { name: "Haftalık kullanım incelemesi", prompt: "Tokenwise'daki son yedi günlük kullanımı incele. Toplamları ve sağlayıcı veya model eğilimlerini özetle, olağan dışı değişiklikleri ve eksik verileri belirt.", repeat: "weekly", usage: true },
    { name: "Yeni commit'leri incele", prompt: "Projenin önceki ve mevcut commit'i arasındaki değişiklikleri incele. Hataları ve gerilemeleri dosya konumları ve düzeltme önerileriyle bildir.", repeat: "commit" },
  ],
};

function readAutomations(project) {
  try {
    const items = JSON.parse(localStorage.getItem(autoKey(project)));
    return Array.isArray(items) ? items.filter((item) => typeof item?.id === "string" &&
      typeof item.name === "string" && typeof item.prompt === "string" &&
      (item.repeat === "commit" || (AUTOMATION_PERIODS.includes(item.repeat) && Number.isFinite(item.time)))) : [];
  } catch {
    return [];
  }
}

function saveAutomations(project, update) {
  return navigator.locks.request(autoKey(project), () => {
    const items = update(readAutomations(project));
    if (!items) return false;
    localStorage.setItem(autoKey(project), JSON.stringify(items));
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: project }));
    return true;
  });
}

function validHead(head) {
  return typeof head === "string" && /^(?:[\da-f]{40}|[\da-f]{64})$/i.test(head);
}

function read(project) {
  try {
    const state = JSON.parse(localStorage.getItem(storageKey(project)));
    const customs = Array.isArray(state?.customs) ? state.customs : [];
    const reminders = Array.isArray(state?.reminders) ? state.reminders : [];
    return {
      customs: customs.filter((item) => typeof item?.id === "string" &&
        typeof item.name === "string" && typeof item.prompt === "string"),
      reminders: reminders.filter((item) => typeof item?.id === "string" &&
        typeof item.workflow === "string" && Number.isFinite(item.time) && PERIODS.includes(item.repeat)),
    };
  } catch {
    return { customs: [], reminders: [] };
  }
}

function save(project, state) {
  try {
    localStorage.setItem(storageKey(project), JSON.stringify(state));
  } catch {
    return false;
  }
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: project }));
  return true;
}

function workflows(state, language) {
  return TEMPLATES[language].map(([id, name, prompt]) => ({ id, name, prompt })).concat(state.customs);
}

function dueReminders(state, language, now = Date.now()) {
  const items = new Map(workflows(state, language).map((item) => [item.id, item]));
  return state.reminders.filter((item) => item.time <= now && items.has(item.workflow))
    .sort((a, b) => a.time - b.time)
    .map((item) => ({ ...item, item: items.get(item.workflow) }));
}

export function nextWorkflowReminder(reminder, now = Date.now()) {
  if (reminder.repeat === "once") return null;
  const next = new Date(reminder.time);
  const wallTime = reminder.wallTime ?? next.getHours() * 60 + next.getMinutes();
  const setWallTime = () => next.setHours(Math.floor(wallTime / 60), wallTime % 60, 0, 0);
  const step = reminder.repeat === "weekly" ? 7 : 1;
  const today = new Date(now);
  const days = (Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
    Date.UTC(next.getFullYear(), next.getMonth(), next.getDate())) / 86400000;
  next.setDate(next.getDate() + Math.max(0, Math.floor(days / step)) * step);
  setWallTime();
  if (next.getTime() <= now) {
    next.setDate(next.getDate() + step);
    setWallTime();
  }
  return { ...reminder, time: next.getTime(), wallTime };
}

export function claimWorkflowAutomation(items, now, head) {
  let claim;
  let changed = false;
  const updated = items.map((item) => {
    let next;
    let prompt = item.prompt;
    if (item.repeat === "commit") {
      if (!validHead(head) || item.head === head) return item;
      if (!validHead(item.head)) {
        changed = true;
        return { ...item, head };
      }
      if (claim) return item;
      next = { ...item, head };
      prompt += `\n\nPrevious commit: ${item.head}\nCurrent commit: ${head}`;
    } else {
      if (item.time > now) return item;
      if (now - item.time >= SCHEDULE_GRACE_MS) {
        changed = true;
        return { ...nextWorkflowReminder(item, now), last: { time: item.time, status: "skipped" } };
      }
      if (claim) return item;
      next = nextWorkflowReminder(item, now);
    }
    changed = true;
    claim = { id: item.id, time: now, prompt };
    if (item.usage === true) claim.usage = true;
    return { ...next, last: { time: now, status: "started" } };
  });
  return { claim, updated: changed ? updated : null };
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function button(text, action, className) {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function field(text, input) {
  const label = element("label", "wf-field", text);
  label.append(input);
  return label;
}

let activeDialog;
let activeProject;

export function openWorkflows({ project, language, insert, run, getHead }) {
  if (!project) return () => {};
  activeDialog?.();
  installStyles();
  const lang = currentLanguage(language);
  const t = COPY[lang];
  const canAutomate = typeof run === "function" && !!navigator.locks?.request;
  const dialog = element("dialog", "wf-dialog");
  const heading = element("h2", "", t.title);
  heading.id = "wf-title";
  dialog.setAttribute("aria-labelledby", heading.id);
  const header = element("header", "wf-header");
  const info = element("div");
  info.append(heading, element("p", "wf-muted", t.intro));
  const close = button("×", () => dialog.close(), "wf-close");
  close.setAttribute("aria-label", t.close);
  close.autofocus = true;
  header.append(info, close);
  const body = element("div", "wf-body");
  const status = element("p", "wf-error");
  status.setAttribute("role", "alert");
  dialog.append(header, status, body);

  function cleanup() {
    if (activeDialog === cleanup) {
      activeDialog = undefined;
      activeProject = undefined;
    }
    if (dialog.open) dialog.close();
    dialog.remove();
  }

  function commit(state) {
    if (save(project, state)) return true;
    status.textContent = t.storageError;
    return false;
  }

  function addToComposer(text) {
    dialog.close();
    insert(text);
  }

  function dismissReminder(id, shouldInsert) {
    const state = read(project);
    const reminder = state.reminders.find((entry) => entry.id === id);
    if (!reminder) return;
    const item = workflows(state, lang).find((entry) => entry.id === reminder.workflow);
    const next = shouldInsert && nextWorkflowReminder(reminder);
    state.reminders = state.reminders.filter((entry) => entry.id !== id);
    if (next) state.reminders.push(next);
    if (!commit(state)) return;
    if (shouldInsert && item) addToComposer(item.prompt);
    else render(true);
  }

  function section(title, action) {
    const block = element("section", "wf-section");
    const top = element("div", "wf-section-head");
    const label = element("h3", "", title);
    label.tabIndex = -1;
    top.append(label);
    if (action) top.append(action);
    block.append(top);
    body.append(block);
    return block;
  }

  function row(title, description, actions) {
    const card = element("div", "wf-card");
    const details = element("div", "wf-details");
    details.append(element("h4", "", title), element("p", "wf-muted", description));
    const controls = element("div", "wf-actions");
    controls.append(...actions);
    card.append(details, controls);
    return card;
  }

  function render(moveFocus = false) {
    status.textContent = "";
    body.replaceChildren();
    const state = read(project);
    const items = workflows(state, lang);
    const due = dueReminders(state, lang);
    const dueIds = new Set(due.map((item) => item.id));
    const overdue = due.length ? section(t.due) : null;
    due.forEach(({ id, item }) => overdue.append(row(item.name, item.prompt, [
      button(t.add, () => dismissReminder(id, true), "wf-primary"),
    ])));
    const library = section(t.templates);
    const saved = section(t.saved, button(t.new, () => editWorkflow(), "wf-primary"));
    if (!state.customs.length) saved.append(element("p", "wf-muted", t.empty));
    for (const item of items) {
      const custom = state.customs.includes(item);
      const actions = [
        button(t.add, () => addToComposer(item.prompt), "wf-primary"),
        button(t.schedule, () => editReminder(item)),
      ];
      if (canAutomate) actions.push(button(t.automate, () => editAutomation(item)));
      if (custom) actions.push(button(t.edit, () => editWorkflow(item)));
      (custom ? saved : library).append(row(item.name, item.prompt, actions));
    }
    const scheduled = section(t.reminders);
    scheduled.append(element("p", "wf-muted", t.reminderNote));
    if (!state.reminders.length) scheduled.append(element("p", "wf-muted", t.noReminders));
    const date = new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en", { dateStyle: "medium", timeStyle: "short" });
    for (const reminder of [...state.reminders].sort((a, b) => a.time - b.time)) {
      const item = items.find((entry) => entry.id === reminder.workflow);
      if (!item) continue;
      const description = [date.format(reminder.time), t[reminder.repeat]];
      if (dueIds.has(reminder.id)) description.push(t.due);
      scheduled.append(row(item.name, description.join(" · "), [
        button(t.remove, () => dismissReminder(reminder.id, false)),
      ]));
    }
    const automations = section(t.automations);
    automations.append(element("p", "wf-muted", canAutomate ? t.automationNote : t.automationUnavailable));
    const configured = readAutomations(project);
    if (!configured.length) automations.append(element("p", "wf-muted", t.noAutomations));
    for (const item of configured) {
      const description = item.repeat === "commit" ? [t.onCommit] : [date.format(item.time), t[item.repeat]];
      if (item.last && t[item.last.status] && Number.isFinite(item.last.time)) {
        description.push(`${t.lastRun} ${date.format(item.last.time)} · ${t[item.last.status]}`);
      }
      const actions = [];
      if (canAutomate) actions.push(button(t.removeAutomation, async () => {
        try {
          await saveAutomations(project, (items) => items.filter((entry) => entry.id !== item.id));
          render(true);
        } catch {
          status.textContent = t.storageError;
        }
      }));
      automations.append(row(item.name, description.join(" · "), actions));
    }
    if (canAutomate) {
      for (const item of PRESETS[lang]) {
        if (item.repeat === "commit" && typeof getHead !== "function") continue;
        const description = item.usage ? `${item.prompt} ${t.usageNote}` : item.prompt;
        automations.append(row(item.name, description, [button(t.automate, () => editAutomation(item))]));
      }
    }
    if (moveFocus) (overdue || library).querySelector("h3").focus();
  }

  function showEditor(title, fields, submitLabel, submit, remove) {
    status.textContent = "";
    const form = element("form", "wf-form");
    const controls = element("div", "wf-actions");
    const saveButton = element("button", "wf-primary", submitLabel);
    saveButton.type = "submit";
    controls.append(saveButton, button(t.cancel, () => render(true)));
    if (remove) controls.append(button(t.remove, remove, "wf-danger"));
    form.append(element("h3", "", title), ...fields, controls);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit();
    });
    body.replaceChildren(form);
    form.querySelector("input, textarea").focus();
  }

  function editWorkflow(item) {
    const name = element("input");
    name.required = true;
    name.maxLength = 120;
    name.value = item?.name || "";
    const prompt = element("textarea");
    prompt.required = true;
    prompt.rows = 5;
    prompt.value = item?.prompt || "";
    for (const input of [name, prompt]) {
      input.addEventListener("input", () => input.setCustomValidity(""));
    }
    showEditor(item ? t.edit : t.new, [field(t.name, name), field(t.prompt, prompt)], t.save, () => {
      for (const input of [name, prompt]) {
        if (input.value.trim()) continue;
        input.value = "";
        input.reportValidity();
        return;
      }
      const state = read(project);
      const id = item?.id || newId();
      const updated = { id, name: name.value.trim(), prompt: prompt.value.trim() };
      const index = state.customs.findIndex((entry) => entry.id === id);
      if (index >= 0) state.customs[index] = updated;
      else state.customs.push(updated);
      if (commit(state)) render(true);
    }, item && (() => {
      if (!window.confirm(t.confirmDelete)) return;
      const state = read(project);
      state.customs = state.customs.filter((entry) => entry.id !== item.id);
      state.reminders = state.reminders.filter((entry) => entry.workflow !== item.id);
      if (commit(state)) render(true);
    }));
  }

  function editReminder(item) {
    const when = element("input");
    when.type = "datetime-local";
    when.required = true;
    when.addEventListener("input", () => when.setCustomValidity(""));
    const repeat = element("select");
    for (const period of PERIODS) {
      const option = element("option", "", t[period]);
      option.value = period;
      repeat.append(option);
    }
    showEditor(t.schedule + " · " + item.name, [field(t.when, when), field(t.repeat, repeat)], t.saveReminder, () => {
      const time = new Date(when.value).getTime();
      if (!Number.isFinite(time) || time <= Date.now()) {
        when.setCustomValidity(t.past);
        when.reportValidity();
        return;
      }
      const state = read(project);
      state.reminders.push({ id: newId(), workflow: item.id, time, repeat: repeat.value });
      if (commit(state)) render(true);
    });
  }

  function editAutomation(item) {
    const fields = [element("p", "wf-muted", item.prompt)];
    if (item.usage) fields.push(element("p", "wf-muted", t.usageNote));
    const isCommit = item.repeat === "commit";
    const when = element("input");
    const repeat = element("select");
    if (isCommit) {
      fields.push(element("p", "wf-muted", t.onCommit));
    } else {
      when.type = "datetime-local";
      when.required = true;
      when.addEventListener("input", () => when.setCustomValidity(""));
      const now = new Date();
      const start = new Date(now);
      start.setHours(9, 0, 0, 0);
      if (item.repeat === "weekly") start.setDate(start.getDate() + (8 - start.getDay()) % 7);
      if (start <= now) start.setDate(start.getDate() + (item.repeat === "weekly" ? 7 : 1));
      when.value = new Date(+start - start.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      for (const period of AUTOMATION_PERIODS) {
        const option = element("option", "", t[period]);
        option.value = period;
        repeat.append(option);
      }
      repeat.value = item.repeat || "daily";
      fields.push(field(t.when, when), field(t.repeat, repeat));
    }
    const consent = element("input");
    consent.type = "checkbox";
    consent.required = true;
    const consentLabel = element("label", "wf-consent");
    consentLabel.append(consent, element("span", "", t.automationConsent));
    fields.push(consentLabel);
    let saving = false;
    showEditor(t.automate + " · " + item.name, fields, t.enable, async () => {
      if (saving || !consent.checked) return;
      const time = new Date(when.value).getTime();
      if (!isCommit && (!Number.isFinite(time) || time <= Date.now())) {
        when.setCustomValidity(t.past);
        when.reportValidity();
        return;
      }
      saving = true;
      const automation = { id: newId(), name: item.name, prompt: item.prompt, repeat: isCommit ? "commit" : repeat.value };
      if (!isCommit) automation.time = time;
      if (item.usage) automation.usage = true;
      try {
        await saveAutomations(project, (items) => [...items, automation]);
        render(true);
      } catch {
        status.textContent = t.storageError;
      } finally {
        saving = false;
      }
    });
  }

  render();
  dialog.addEventListener("close", cleanup, { once: true });
  document.body.append(dialog);
  activeDialog = cleanup;
  activeProject = project;
  dialog.showModal();
  return cleanup;
}

function newId() {
  return "wf-" + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2));
}

export function watchWorkflows({ project, language, insert, run, getHead }) {
  if (!project) return () => {};
  installStyles();
  const canAutomate = typeof run === "function" && !!navigator.locks?.request;
  let stopped = false;
  let pending = false;
  let lastHeadPoll = -Infinity;
  let storageFailed = false;
  let acknowledgedFailure;
  const notice = element("aside", "wf-notice");
  notice.hidden = true;
  const status = element("span");
  status.setAttribute("role", "status");
  const action = button("", () => {
    acknowledgedFailure = latestFailure();
    showNotice();
    openWorkflows({ project, language, insert, run, getHead });
  }, "wf-primary");
  notice.append(status, action);
  document.body.append(notice);

  function latestFailure() {
    return readAutomations(project).filter((item) => item.last?.status === "failed")
      .sort((a, b) => b.last.time - a.last.time)[0];
  }

  function showNotice() {
    const lang = currentLanguage(language);
    const t = COPY[lang];
    const due = dueReminders(read(project), lang);
    const failure = latestFailure();
    const failureVisible = failure && (failure.id !== acknowledgedFailure?.id || failure.last.time !== acknowledgedFailure.last.time);
    const reminder = due.length ? t.due + " · " + (due.length === 1 ? due[0].item.name : due.length) : "";
    const message = (storageFailed && t.storageError) || (failureVisible && `${t.failed} · ${failure.name}`) || reminder;
    notice.hidden = !message;
    if (status.textContent !== message) status.textContent = message;
    if (action.textContent !== t.title) action.textContent = t.title;
  }

  async function checkAutomations() {
    if (!canAutomate || pending || stopped) return;
    const items = readAutomations(project);
    const now = Date.now();
    const shouldPollHead = typeof getHead === "function" && now - lastHeadPoll >= HEAD_POLL_MS &&
      items.some((item) => item.repeat === "commit");
    if (!shouldPollHead && !items.some((item) => item.repeat !== "commit" && item.time <= now)) return;
    pending = true;
    try {
      await navigator.locks.request(autoKey(project) + ":run", { ifAvailable: true }, async (lock) => {
        if (!lock || stopped) return;
        let head;
        if (shouldPollHead) {
          lastHeadPoll = Date.now();
          try {
            head = await getHead();
          } catch {
            head = undefined;
          }
        }
        if (stopped) return;
        let claim;
        await saveAutomations(project, (current) => {
          if (stopped) return null;
          const change = claimWorkflowAutomation(current, Date.now(), head);
          claim = change.claim;
          return change.updated;
        });
        storageFailed = false;
        if (!claim) return;
        let outcome = "skipped";
        if (!stopped) {
          try {
            const result = await run(claim.prompt, claim.usage ? { usage: true } : undefined);
            outcome = ["completed", "skipped"].includes(result?.status) ? result.status : "failed";
          } catch {
            outcome = "failed";
          }
        }
        await saveAutomations(project, (current) => {
          if (!current.some((item) => item.id === claim.id && item.last?.time === claim.time)) return null;
          return current.map((item) => item.id === claim.id ? { ...item, last: { time: claim.time, status: outcome } } : item);
        });
      });
    } catch {
      storageFailed = true;
    } finally {
      pending = false;
      if (!stopped) showNotice();
    }
  }

  function check() {
    showNotice();
    void checkAutomations();
  }

  function changed(event) {
    if (event.detail === project || event.key === storageKey(project) || event.key === autoKey(project) ||
      (event.type === "storage" && event.key === null)) check();
  }

  check();
  const timer = window.setInterval(check, 1000);
  window.addEventListener(CHANGED, changed);
  window.addEventListener("storage", changed);
  document.addEventListener("visibilitychange", check);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener("storage", changed);
    document.removeEventListener("visibilitychange", check);
    notice.remove();
    if (activeProject === project) activeDialog?.();
  };
}

function installStyles() {
  if (document.getElementById("tokenwise-workflow-css")) return;
  const style = element("style");
  style.id = "tokenwise-workflow-css";
  style.textContent = `
    .wf-dialog { width:min(680px, calc(100vw - 32px)); max-height:calc(100dvh - 32px); padding:0; overflow:auto; border:1px solid var(--line2); border-radius:18px; background:var(--s1); color:var(--text); box-shadow:0 24px 80px var(--shadow); }
    .wf-dialog::backdrop { background:rgba(0,0,0,.56); }
    .wf-header { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; padding:20px 22px 16px; border-bottom:1px solid var(--line); background:linear-gradient(135deg,var(--accent-soft),transparent 70%); }
    .wf-dialog h2,.wf-dialog h3,.wf-dialog h4,.wf-dialog p { margin:0; }
    .wf-dialog h2 { font-size:23px; letter-spacing:-.03em; }
    .wf-dialog h3 { font-size:15px; }
    .wf-dialog h4 { font-size:14px; overflow-wrap:anywhere; }
    .wf-dialog .wf-muted { color:var(--muted); font-size:13px; overflow-wrap:anywhere; }
    .wf-body { display:grid; gap:20px; padding:18px 22px 22px; }
    .wf-section { display:grid; gap:8px; min-width:0; }
    .wf-section-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
    .wf-card { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:12px; padding:12px; background:var(--s2); border:1px solid var(--line); border-radius:11px; }
    .wf-actions { display:flex; flex-wrap:wrap; gap:6px; }
    .wf-card .wf-actions { justify-content:flex-end; max-width:235px; }
    .wf-dialog button,.wf-notice button { min-height:36px; padding:5px 9px; border:1px solid var(--line2); border-radius:7px; background:var(--s1); font-size:12px; }
    .wf-dialog button:hover,.wf-notice button:hover { background:var(--s3); }
    .wf-dialog .wf-primary,.wf-notice .wf-primary { border-color:var(--accent); background:var(--accent-soft); color:var(--text); font-weight:600; }
    .wf-dialog .wf-close { flex:none; width:36px; padding:0; font-size:22px; line-height:1; }
    .wf-dialog .wf-danger { color:var(--bad); }
    .wf-dialog :focus-visible,.wf-notice :focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
    .wf-form { display:grid; gap:14px; }
    .wf-field { display:grid; gap:6px; font-size:13px; font-weight:600; }
    .wf-field input,.wf-field textarea,.wf-field select { width:100%; min-width:0; padding:9px; color:var(--text); background:var(--s2); border:1px solid var(--line2); border-radius:8px; font:inherit; font-weight:400; }
    .wf-field textarea { resize:vertical; }
    .wf-consent { display:flex; align-items:flex-start; gap:8px; color:var(--text); font-size:13px; }
    .wf-consent input { margin:2px 0 0; accent-color:var(--accent); }
    .wf-dialog .wf-error:not(:empty) { padding:12px 22px 0; color:var(--bad); }
    .wf-notice { position:fixed; z-index:25; top:calc(64px + env(safe-area-inset-top)); right:16px; display:flex; align-items:center; gap:9px; max-width:calc(100vw - 32px); padding:8px 10px 8px 14px; background:var(--s1); border:1px solid var(--accent); border-radius:var(--r-3); box-shadow:0 10px 25px var(--shadow); font-size:13px; }
    .wf-notice span { overflow-wrap:anywhere; }
    .wf-notice[hidden] { display:none; }
    @media (max-width:540px) {
      .wf-header,.wf-body { padding-left:14px; padding-right:14px; }
      .wf-card { grid-template-columns:minmax(0,1fr); gap:8px; }
      .wf-card .wf-actions { justify-content:flex-start; max-width:none; }
    }
  `;
  document.head.append(style);
}
