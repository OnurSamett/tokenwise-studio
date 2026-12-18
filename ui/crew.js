import { watchWorkflows } from "./workflows.js";
import { t } from "./i18n.js";

const roles = {
  lead: ["Lead", "Lider"], code: ["Engineering", "Yazılım"],
  quick: ["Quick tasks", "Hızlı işler"], review: ["Review", "İnceleme"],
  research: ["Research", "Araştırma"], images: ["Images", "Görsel"],
};
const workerRoles = Object.keys(roles).filter(role => role !== "lead");
const avatarNames = {
  lead: ["Sprout", "Filiz"], code: ["Headphones", "Kulaklık"],
  quick: ["Cat", "Kedi"], review: ["Glasses", "Gözlük"],
  research: ["Rabbit", "Tavşan"], images: ["Beret", "Bere"],
};
const idleAfterMs = 60_000;
const resultForMs = 12_000;
const customKey = project => `tw-crew-personas:${project}`;
const isWorker = role => workerRoles.includes(role);
const nameIsValid = name => typeof name === "string" && Boolean(name.trim()) &&
  name.length <= 60 && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(name);

function loadPersonas(project) {
  try {
    const stored = JSON.parse(localStorage.getItem(customKey(project)) || "[]");
    return Array.isArray(stored) ? stored.filter(p => p && typeof p.id === "string" &&
      nameIsValid(p.name) && isWorker(p.role) && Object.hasOwn(avatarNames, p.avatar) &&
      typeof p.instructions === "string" && typeof p.memory === "string") : [];
  } catch {
    return [];
  }
}

const style = `
  .crew-editor select {display:block;width:100%;margin-top:5px;padding:9px 12px;border:1px solid var(--line2);border-radius:9px;background:var(--bg);color:inherit;font:inherit}
  .crew-editor .crew-delete {margin-right:auto;color:var(--bad)}
  #crew .crew-list {display:block;width:100%;height:auto;padding:0;border:0;background:none;border-radius:var(--r-2);text-align:left}
  .crew-row {display:flex;align-items:center;gap:5px;height:32px;padding:0 10px 0 4px;border-radius:var(--r-2);font-size:var(--fs-ui);color:var(--text)}
  .crew-row:hover {background:var(--s2)}
  .crew-row .crew-bot {width:24px;height:24px}
  .crew-row .crew-name {flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .crew-row small {flex:none;color:var(--muted);font-size:var(--fs-sm)}
  @media (prefers-reduced-motion:no-preference) {
    .crew-bot img {transform-origin:50% 91%;transition:scale .28s,rotate .28s}
    .crew-row:hover .crew-bot img {scale:1.16;rotate:-7deg}
    /* The SVGs animate their own mood; the page only lifts on hover and hops once when something finishes. */
    .crew-bot[data-mood=happy] img {animation:mochi-hop .72s ease-in-out 1}
  }
`;

export function createCrew({h, api, insert, toast, configure, changed, run, getHead}) {
  const nav = document.querySelector("#crew");
  document.head.append(h("style", {}, style));
  let project, language, profiles, stop, editor, signature, loading, state;
  let personas = [], openedAt = Date.now();
  const label = (en,tr) => language === "tr" ? tr : en;
  const T = (key,vars) => t(key,vars,language);
  const button = (onclick, ...kids) => h("button", {type:"button", onclick}, kids);
  // Status -> mood of the character's own animation (the SVG reads it from the URL fragment).
  const moods = {running:"thinking", talking:"talking", sleeping:"sleeping", failed:"failed", review:"happy", done:"happy"};
  const happyMs = 5000;
  const happySince = new Map();
  let leadMood = "";
  // The picture is only reloaded when its mood really changes, so a running animation is not restarted.
  function paint(bot) {
    const img = bot.firstChild, base = bot.dataset.base || "", follows = bot.dataset.avatar === "lead" && bot.dataset.follow, mood = follows && (leadMood === "talking" || (leadMood && !base)) ? leadMood : base;
    const src = "/bots/" + bot.dataset.avatar + ".svg" + (mood ? "#" + mood : "");
    if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    if (bot.dataset.mood !== mood) bot.dataset.mood = mood;
  }
  function baseMood(status, key) {
    if (status === "done" || status === "review") {
      if (!happySince.has(key)) happySince.set(key, Date.now());
      return Date.now() - happySince.get(key) < happyMs ? "happy" : "";
    }
    return moods[status] || "";
  }
  const avatar = (role,status="",key=role,follow=false) => {
    if (!Object.hasOwn(roles,role)) return null;
    const bot = h("span",{class:"crew-bot", "data-state":status, "data-avatar":role, "aria-hidden":"true"}, h("img",{src:"/bots/"+role+".svg",alt:""}));
    bot.dataset.base = baseMood(status, key);
    if (follow) bot.dataset.follow = "1";
    paint(bot);
    if (bot.dataset.base === "happy") {
      const left = happyMs - (Date.now() - happySince.get(key));
      setTimeout(() => { bot.dataset.base = ""; if (bot.isConnected) paint(bot); }, Math.max(0, left));
    }
    return bot;
  };
  // The lead listens while the user is typing and talks while its reply is being written.
  const setLeadMood = mood => {
    if (mood === leadMood) return;
    leadMood = mood;
    for (const bot of document.querySelectorAll('.crew-bot[data-avatar="lead"]')) paint(bot);
  };
  const options = () => ({project, language, insert, run, getHead});
  // Addressing a teammate prepares an editable request in the current chat.
  // Only replace the prefix we inserted, leaving the user's draft intact.
  let lastAddress = "";
  function address(role, persona) {
    if (!persona && !profiles) return load();
    const input = document.querySelector("#input");
    const draft = input.value.startsWith(lastAddress) ? input.value.slice(lastAddress.length) : input.value;
    const name = persona?.name ?? profiles[role].name;
    if (persona) {
      const recipient = `${JSON.stringify(name)} (role="${role}")`;
      lastAddress = [
        label(`Delegate this task to ${recipient}.`, `Bu görevi ${recipient} profiline devret.`),
        (persona.instructions || persona.memory) && label("Pass these persona notes to the worker.", "Bu profil notlarını görevi üstlenen ajana aktar."),
        persona.instructions && label("Role instructions\n", "Rol talimatları\n") + persona.instructions,
        persona.memory && label("Project memory\n", "Proje hafızası\n") + persona.memory,
        label("Task", "Görev"),
      ].filter(Boolean).join("\n\n") + "\n";
    } else {
      lastAddress = role === "lead" ? name + ", " :
        label("Delegate to "+name+" ("+role+"). ",name+" ("+label(...roles[role])+") görev alsın. ");
    }
    input.value = "";
    insert(lastAddress + draft);
    input.setSelectionRange(input.value.length,input.value.length);
  }
  function savePersonas(update) {
    const next = update(loadPersonas(project));
    localStorage.setItem(customKey(project), JSON.stringify(next));
    personas = next;
    render();
  }
  function edit(role, persona) {
    if (role && !profiles) return load();
    const custom = !role;
    const p = custom ? persona : profiles[role];
    const currentAvatar = p?.avatar ?? role ?? "lead";
    const preview = h("span", {}, avatar(currentAvatar));
    const name = h("input", {required:true, maxlength:60, value:p?.name ?? ""});
    const instructions = h("textarea", {maxlength:4000, rows:custom ? 3 : 4}, p?.instructions ?? "");
    const memory = h("textarea", {maxlength:4000, rows:custom ? 3 : 4}, p?.memory ?? "");
    const select = (keys, labels, selected) => h("select", {}, keys.map(key =>
      h("option", {value:key, selected:key === selected}, label(...labels[key]))));
    const roleChoice = custom ? select(workerRoles, roles, p?.role ?? "code") : null;
    const avatarChoice = custom ? select(Object.keys(avatarNames), avatarNames, currentAvatar) : null;
    if (avatarChoice) avatarChoice.onchange = () => preview.replaceChildren(avatar(avatarChoice.value));
    const error = h("div", {role:"alert"});
    const save = h("button", {type:"submit", class:"crew-primary"}, label("Save profile","Profili kaydet"));
    const remove = persona && button(() => {
      if (!confirm(label(`Delete the profile “${persona.name}”?`, `“${persona.name}” profili silinsin mi?`))) return;
      try {
        savePersonas(items => items.filter(item => item.id !== persona.id));
        dialog.close();
        toast(label("Profile deleted","Profil silindi"));
      } catch {
        error.textContent = label("Could not update profiles in this browser.", "Bu tarayıcıda profiller güncellenemedi.");
      }
    }, label("Delete","Sil"));
    if (remove) remove.className = "crew-delete";
    const title = custom ? (persona ? label("Edit agent","Ajanı düzenle") : label("Add agent","Ajan ekle")) : label(...roles[role]);
    const dialog = editor = h("dialog", {class:"crew-editor", "aria-labelledby":"crew-title", onkeydown:e=>e.stopPropagation()},
      h("form", {}, h("h2",{id:"crew-title"},preview,title),
        h("label",{},label("Name","Ad"),name),
        custom && h("label",{},label("Role","Rol"),roleChoice),
        custom && h("label",{},label("Avatar","Avatar"),avatarChoice),
        h("label",{},label("Role instructions","Rol talimatları"),instructions),
        h("label",{},label("Project memory","Proje hafızası"),memory),
        h("small",{},custom ? label(
          "Stored in this browser for this project. Selecting this agent adds its instructions and memory to the message draft for you to review before sending.",
          "Bu proje için tarayıcıda saklanır. Ajanı seçince talimatları ve hafızası taslağa eklenir. Göndermeden önce taslağı gözden geçirebilirsin."
        ) : label("These notes are included in model prompts. Keep secrets out.","Bu notlar modele gönderilir. Gizli bilgi ekleme.")),
        error,h("footer",{},remove,button(()=>dialog.close(),label("Cancel","Vazgeç")),save)));
    dialog.querySelector("form").onsubmit = async e => {
      e.preventDefault();
      const fields = {name:name.value.trim(), instructions:instructions.value.trim(), memory:memory.value.trim()};
      if (!nameIsValid(fields.name)) {
        error.textContent = label("Enter a name on one line.", "Adı tek satırda gir.");
        name.focus();
        return;
      }
      save.disabled = true;
      try {
        if (custom) {
          const entry = {...fields, enabled:persona?.enabled !== false, id:persona?.id ?? crypto.randomUUID(), role:roleChoice.value, avatar:avatarChoice.value};
          savePersonas(items => persona ? items.map(item => item.id === persona.id ? entry : item) : [...items, entry]);
        } else {
          const data = await api("profiles",{project,profiles:{[role]:fields}});
          if (dialog !== editor || !dialog.open) return;
          profiles = data.profiles;
          render();
        }
        dialog.close();
        toast(label("Profile saved","Profil kaydedildi"));
      } catch (err) {
        error.textContent = custom ? label("Could not update profiles in this browser.", "Bu tarayıcıda profiller güncellenemedi.") : err.message;
        save.disabled = false;
      }
    };
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }
  function handoff(job, sourceChat, currentChat) {
    if (!workerRoles.some(enabled)) return configure();
    const recipient = h("select",{style:"display:block;width:100%;padding:9px;margin-top:6px;font:inherit"},
      workerRoles.filter(enabled).map(role=>h("option",{
        value:role, selected:role==="review"
      },[profiles?.[role]?.name,label(...roles[role])].filter(Boolean).join(" · "))));
    const note = h("textarea",{rows:4,maxlength:4000,placeholder:label("What should they check or change?","Neyi kontrol etsin veya değiştirsin?")});
    const dialog = editor = h("dialog",{class:"crew-editor","aria-labelledby":"pass-title",onkeydown:e=>e.stopPropagation()},
      h("form",{}, h("h2",{id:"pass-title"},label("Hand off task","Görevi devret")),
        h("p",{style:"overflow-wrap:anywhere"},job.title),
        h("label",{},label("Recipient","Alıcı"),recipient),
        h("label",{},label("Message","Mesaj"),note),
        h("small",{},label("Review the draft before sending. The recipient gets the completed result and any available diff.","Göndermeden önce taslağı incele. Alıcıya sonuç ve varsa değişikliklerin özeti aktarılır.")),
        h("footer",{},button(()=>dialog.close(),label("Cancel","Vazgeç")),h("button",{type:"submit",class:"crew-primary"},label("Add to draft","Taslağa ekle")))));
    dialog.onclose = ()=>dialog.remove();
    dialog.querySelector("form").onsubmit = e=>{
      e.preventDefault();
      dialog.close();
      if (sourceChat !== currentChat()) return toast(label("Chat changed. Reopen the task.","Sohbet değişti. Görevi yeniden aç."),true);
      const target = recipient.value;
      const name = profiles?.[target]?.name || label(...roles[target]);
      const brief = note.value.trim() || (target==="review" ? label("Review and report findings.","İncele ve bulguları bildir.") : "");
      const detail = "role=" + target + ", handoff_from=" + JSON.stringify([job.id]);
      insert([label("Hand off to "+name+" ("+detail+").",name+" adlı ajana devret ("+detail+")."),brief].filter(Boolean).join(" "));
    };
    document.body.append(dialog);
    dialog.showModal();
  }
  function activity() {
    const now = Date.now();
    const statuses = Object.fromEntries(Object.keys(roles).map(role => [role, {at:openedAt, state:""}]));
    const update = (role, status, finished) => {
      if (!Object.hasOwn(statuses, role) || statuses[role].state === "running") return;
      if (status === "running") {
        statuses[role] = {state:"running", at:now};
        return;
      }
      const at = Date.parse(finished);
      if (!Number.isFinite(at) || at < statuses[role].at) return;
      statuses[role] = {state:now - at < resultForMs ? status : "", at};
    };
    for (const job of state.jobs) {
      const status = job.status === "done" && job.write && job.files?.length ? "review" : job.status;
      update(job.profileRole || job.role, status, job.finished);
    }
    for (const chat of state.chats) {
      update("lead", chat.status === "idle" ? "done" : chat.status, chat.turns?.at(-1)?.finished);
    }
    return Object.fromEntries(Object.entries(statuses).map(([role, {at, state}]) =>
      [role, now - at >= idleAfterMs ? "sleeping" : state]));
  }
  /** Everyone in the team, for the team screen: the six roles first, then the agents added in this browser. */
  const enabled = role => role === "lead" || (!!profiles && profiles[role]?.enabled !== false);
  let saving = false;
  async function toggle(m) {
    if (saving || !profiles || m.key === "lead") return;
    const target = project;
    saving = true;
    changed?.();
    try {
      if (m.persona) savePersonas(items => items.map(p => p.id === m.key ? {...p, enabled:p.enabled === false} : p));
      else {
        const data = await api("profiles", {project, profiles:{[m.role]:{enabled:!enabled(m.role)}}});
        if (project === target) profiles = data.profiles;
      }
    } catch (e) { toast(e.message,true); }
    finally { saving = false; signature = null; render(); }
  }
  function roster(all=false) {
    const statuses = state ? activity() : {};
    return [...Object.keys(roles).map(role => ({key:role, role, avatar:role, name:profiles?.[role]?.name ?? T("crew.role."+role), roleLabel:T("crew.role."+role), status:statuses[role] || ""})),
      ...personas.map(persona => ({key:persona.id, role:persona.role, persona, avatar:persona.avatar, name:persona.name, roleLabel:T("crew.role."+persona.role), status:""}))].map(m => ({...m, enabled:enabled(m.role) && m.persona?.enabled !== false,
        locked:!profiles || saving || (!!m.persona && !enabled(m.role))})).filter(m => all || m.enabled);
  }
  function render() {
    const members = roster(), key = JSON.stringify([language, members]);
    if (signature === key) return;
    signature = key;
    // One line per teammate, one button: the moods say who is busy, a click opens the team screen.
    const list = button(configure, members.map(m => h("span", {class:"crew-row"},
      avatar(m.avatar, m.status, m.key, true), h("span", {class:"crew-name"}, m.name), h("small", {}, m.roleLabel))));
    list.className = "crew-list";
    const busy = members.filter(m => m.status === "running").map(m => m.name);
    list.setAttribute("aria-label", T("crew.open") + (busy.length ? " · " + T("crew.busy", {names:busy.join(", ")}) : ""));
    const focused = nav.contains(document.activeElement);
    nav.replaceChildren(list);
    if (focused) list.focus();
    changed?.();
  }
  function sync(next, lang) {
    if (!next.repo) return;
    state = next;
    if (project !== state.repo || language !== lang) {
      if (project !== state.repo) {
        openedAt = Date.now();
        lastAddress = "";
      }
      stop?.(); editor?.close();
      project = state.repo; language = lang; profiles = null; signature = null;
      personas = loadPersonas(project);
      stop = watchWorkflows(options());
      load();
    }
    render();
  }
  async function load() {
    const request = loading = api("profiles");
    try {
      const data = await request;
      if (loading === request) { profiles = data.profiles; render(); }
    } catch (e) { if (loading === request) toast(e.message,true); }
  }
  window.addEventListener("storage", event => {
    if (!project || (event.key !== null && event.key !== customKey(project))) return;
    personas = loadPersonas(project);
    render();
  });
  return {sync, avatar, handoff, setLeadMood, roster, enabled, toggle, address, edit};
}

// A completed change can be under review while its tests are running or failing.
export function taskGroups(jobs, chatId) {
  const all = jobs.slice().reverse();
  return {
    all,
    chat: chatId ? all.filter(j => j.parent === chatId) : [],
    review: all.filter(j => j.write && j.status === "done" && j.files?.length),
    running: all.filter(j => j.status === "running" || j.test?.status === "running"),
    failed: all.filter(j => j.status === "failed" || (j.status === "done" && j.test?.status === "fail")),
  };
}
