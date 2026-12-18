// Settings is the one home of every option: these tests fail when a stored setting has none.
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS } from "../src/settings.js";
import { SUPPORTED_LANGUAGES, DICT, t } from "../ui/i18n.js";
import { PANES, OPTIONS, INTERNAL_KEYS, searchOptions, fold, createControls } from "../ui/settings.js";
import { applyChoice, teamChoice } from "../ui/team.js";

const tr = (k, v) => t(k, v, "tr"), en = (k, v) => t(k, v, "en");

test("every stored setting has exactly one home in Settings", () => {
  const homes = OPTIONS.flatMap((x) => x.keys);
  assert.deepEqual(Object.keys(DEFAULTS).filter((k) => !homes.includes(k) && !INTERNAL_KEYS.includes(k)), [], "settings without a home");
  assert.deepEqual(homes.filter((k) => !Object.hasOwn(DEFAULTS, k)), [], "options for settings that do not exist");
  assert.deepEqual(homes.filter((k, i) => homes.indexOf(k) !== i), [], "settings with two homes");
});

test("every option sits in a known category and has a control", () => {
  const controls = createControls({ h: () => null, T: en });
  for (const opt of OPTIONS) {
    assert.ok(PANES.includes(opt.pane), opt.id);
    assert.equal(typeof controls[opt.id], "function", `${opt.id} cannot be drawn`);
  }
  assert.deepEqual(Object.keys(controls).filter((id) => !OPTIONS.some((x) => x.id === id)), []);
  for (const pane of PANES) assert.ok(OPTIONS.some((x) => x.pane === pane && !x.adv), `${pane} shows nothing until Advanced is opened`);
});

test("option texts exist in all five languages and help stays short", () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    for (const opt of OPTIONS) for (const key of [opt.title, opt.help, ...(opt.more || []), "settings.pane." + opt.pane].filter(Boolean)) {
      assert.ok(Object.hasOwn(DICT[lang], key), `${lang} is missing ${key}`);
      if (key === opt.help) assert.ok(DICT[lang][key].length <= 110, `${lang} ${key} is longer than one line`);
    }
  }
});

test("search finds every option by its own title, across categories", () => {
  for (const T of [en, tr]) for (const opt of OPTIONS) {
    assert.ok(searchOptions(T(opt.title), T).some((x) => x.id === opt.id), `${opt.id} is not found by "${T(opt.title)}"`);
  }
  assert.deepEqual(searchOptions("  ", en), []);
  assert.deepEqual(searchOptions("zzzz", en), []);
});

test("search ignores case, accents and the Turkish dotless i", () => {
  assert.equal(fold("SINIR İzinler Ağ"), "sinir izinler ag");
  const ids = (q) => searchOptions(q, tr).map((x) => x.id);
  assert.ok(ids("bildirim").includes("notifyLevel"));
  assert.ok(ids("IZIN").includes("permissionMode"));
  assert.ok(ids("ucretsiz").includes("freeMode"));
});

test("choosing how the team is picked changes roles and mode, never what is allowed", () => {
  const team = { mode: "auto", preset: null, roles: { code: { agent: "codex", model: "sol", effort: "high" } }, allow: { free: false, astra: false } };
  const presets = { cheap: { research: { agent: "gemini", model: "hydrogen", effort: "low" } } };
  const cheap = applyChoice(team, "cheap", presets, (id) => id === "claude");
  assert.equal(teamChoice(cheap), "cheap");
  assert.deepEqual(cheap.roles.research, { agent: "claude", model: "haiku", effort: "low" }, "falls back to a connected service");
  assert.deepEqual(cheap.allow, team.allow);
  assert.equal(teamChoice(applyChoice(cheap, "custom", presets)), "custom");
  assert.equal(teamChoice(applyChoice(cheap, "auto", presets)), "auto");
  assert.equal(team.mode, "auto", "the original is not changed");
});
