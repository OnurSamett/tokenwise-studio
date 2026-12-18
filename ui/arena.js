// Arena brings the existing model shootout flow into the Studio hub.
// Picking a winner is done by the existing "shootout-review" drawer, which applies the diff through the normal apply flow.
export const tokenTotal = (j) => {
  const tokens = j?.tokens;
  if (tokens && (tokens.input || tokens.output)) return (Number(tokens.input) || 0) + (Number(tokens.output) || 0);
  return Number(j?.usage?.total) || 0;
};

// One label per candidate, reusing the dictionary keys of the shootout drawer.
export function candidateLabel(t, so, j) {
  if (so.status === "picked") {
    if (j.status === "merged") return t("shootout.pickedBadge");
    if (j.status === "undone") return t("state.undone");
    if (j.status === "failed") return t("state.failed");
    return t("state.discarded");
  }
  if (so.status === "expired" && j.status !== "failed") return t("shootout.status.expired");
  if (j.status === "done") return j.test?.status === "fail" ? t("hub.arena.testsFailed") : t("shootout.status.ready");
  const key = "state." + j.status;
  const label = t(key);
  return label === key ? String(j.status || "") : label;
}

export function mountArena({ h, api, t, content, current, job, drawer, state }) {
  const button = (label, onClick, cls = "") => h("button", { type: "button", class: cls, onclick: onClick }, label);
  const row = (...children) => h("div", { class: "hub-row" }, children);
  const card = (attrs, ...children) => h("section", attrs, children);
  const note = (text) => h("p", { class: "hub-note" }, text);
  const isCurrent = () => typeof current !== "function" || current();
  let snapshot = typeof state === "function" ? state() : state || {};
  let signature = "";
  let timer;
  const runs = h("div", { class: "arena-runs" });
  const status = h("p", { class: "hub-note", role: "status" });

  function jobCard(so, j) {
    const failed = j.status === "failed" || j.test?.status === "fail";
    const tokens = tokenTotal(j);
    const files = Array.isArray(j.files) ? j.files.length : 0;
    return h("button", { type: "button", class: "hub-ticket arena-candidate", "data-job-id": j.id, "data-status": j.status, title: t("hub.arena.viewDiff"), onclick: () => job(j.id) },
      row(h("strong", {}, j.profileName || j.agent || t("hub.arena.model")), h("small", {}, j.model || "")),
      h("small", { class: failed ? "bad" : "", "data-role": "state" }, candidateLabel(t, so, j)),
      h("small", { "data-role": "usage" },
        `${t("hub.arena.filesChanged")}: ${files} · ${t("hub.arena.usage")}: ${tokens > 0 ? t("shootout.tokensValue", { tokens: tokens.toLocaleString() }) : "—"}`));
  }

  function draw() {
    if (!isCurrent()) return;
    const s = snapshot || {};
    const allJobs = Array.isArray(s.jobs) ? s.jobs : [];
    const shootouts = Array.isArray(s.shootouts) ? s.shootouts : [];
    if (!shootouts.length) {
      runs.replaceChildren(h("div", { class: "hub-empty arena-empty" },
        h("img", { src: "/bots/code.svg", width: 48, height: 48, alt: "" }),
        h("strong", {}, t("hub.arena.noneTitle")),
        note(t("hub.arena.noneBody"))));
      return;
    }
    runs.replaceChildren(...shootouts.map((so) => {
      const candidates = allJobs.filter((j) => j.shootout === so.id);
      const ready = so.readyCount ?? candidates.filter((j) => j.status === "done").length;
      const total = so.totalCount ?? candidates.length;
      const key = "shootout.status." + so.status;
      const label = t(key) === key ? String(so.status || "") : t(key);
      const open = button(so.status === "picked" ? t("hub.arena.reviewResult") : t("hub.arena.compareAndPick"),
        () => drawer("shootout-review", so.id), so.status === "ready" ? "primary" : "");
      return card({ class: "arena-run", "data-shootout-id": so.id, "data-status": so.status },
        row(h("h3", {}, so.title || t("hub.arena.defaultTitle")),
          h("small", {}, `${label} · ${t("hub.arena.readyCount", { ready, total })}`), open),
        note(so.created ? new Date(so.created).toLocaleString() : ""),
        h("div", { class: "hub-grid" }, candidates.map((j) => jobCard(so, j))));
    }));
  }

  const running = () => {
    const s = snapshot || {};
    return (s.shootouts || []).some((so) => so.status === "running" || so.runningCount > 0)
      || (s.jobs || []).some((j) => j.shootout && j.status === "running");
  };
  const sig = (s) => JSON.stringify([s.shootouts, (s.jobs || []).filter((j) => j.shootout).map((j) => [j.id, j.status, j.tokens, j.files?.length, j.test?.status])]);

  async function load() {
    clearTimeout(timer);
    if (!isCurrent()) return;
    try {
      const next = await api("state");
      if (!isCurrent()) return;
      snapshot = next;
      status.textContent = "";
      const nextSig = sig(next);
      if (nextSig !== signature) { signature = nextSig; draw(); }
    } catch (e) {
      if (isCurrent()) status.textContent = e.message;
    }
    // Poll quickly while a comparison is running, and slowly otherwise so new runs show up.
    if (isCurrent()) timer = setTimeout(() => load(), running() ? 2000 : 8000);
  }

  content.replaceChildren(
    row(h("div", { class: "arena-intro-copy" }, note(t("hub.arena.intro") + " " + t("hub.arena.noAuto"))),
      button(t("hub.arena.run"), () => drawer("shootout"), "primary")), status, runs);
  signature = sig(snapshot);
  draw();
  timer = setTimeout(() => load(), running() ? 1000 : 3000);
}
