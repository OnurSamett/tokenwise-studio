// The composer may hide everything else, but a mode that is not the default must always be on screen.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { taskModes } from "../ui/task-modes.js";

function setup(settings) {
  const el = () => ({ dataset: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  const nodes = { "task-permission": el(), "route-reason": el() };
  let plan = false;
  const had = globalThis.document;
  globalThis.document = { getElementById: (id) => nodes[id] };
  const modes = taskModes({ h: el, settings: () => settings, language: () => "en", refresh: () => modes.render(null, "opus"), families: () => [], usage: () => ({}), isPlan: () => plan, setPlan: (v) => { plan = v; }, busy: () => false, auto: () => false });
  globalThis.document = had;
  modes.render(null, "opus");
  return { modes, chip: nodes["task-permission"] };
}

test("Ask, Review and automatic modes are always visible", () => {
  const { modes, chip } = setup({ permissionMode: "ask" });
  assert.equal(chip.textContent, "Review");
  for (const [mode, text] of [["plan-only", "Ask"], ["full", "Full Permission"]]) {
    modes.choose(mode);
    assert.equal(chip.hidden, false, mode);
    assert.equal(chip.dataset.permission, mode);
    assert.match(chip.textContent, new RegExp(text, "i"));
  }
  modes.choose("ask");
  assert.equal(chip.hidden, false);
  for (const permissionMode of ["auto-apply", "plan-only"]) {
    const { chip: c } = setup({ permissionMode });
    assert.deepEqual([c.hidden, c.dataset.permission], [false, permissionMode]);
  }
});

test("the plan-only lock beats Full Permission, and Full Permission lasts one message", () => {
  const locked = setup({ permissionMode: "plan-only" });
  locked.modes.choose("full");
  assert.equal(locked.chip.dataset.permission, "plan-only");
  assert.deepEqual(locked.modes.flags(), { permissionMode: "plan-only" });
  const { modes } = setup({ permissionMode: "ask" });
  modes.choose("full");
  assert.deepEqual(modes.flags(), { fullPermission: true });
  modes.reset();
  assert.deepEqual(modes.flags(), {});
});

test("nothing in the page hides the permission chip, and risky modes keep the warning colour", () => {
  const page = fs.readFileSync(new URL("../ui/index.html", import.meta.url), "utf8");
  assert.match(page, /<button[^>]*id="task-permission"/);
  assert.ok(!/\$\("#task-permission"\)/.test(page), "only ui/task-modes.js controls the chip");
  assert.match(page, /#task-permission:is\(\[data-permission=full\], \[data-permission=auto-apply\]\) \{ color: var\(--warn\)/);
  const rules = page.match(/[^{}\n]*#task-permission[^{}]*\{[^}]*\}/g).filter((r) => /display:\s*none/.test(r));
  assert.ok(rules.every((r) => r.includes("#task-permission[hidden]")), rules.join("\n"));
});

test("restoring a chat keeps only its explicit read or review restriction", () => {
  const {modes}=setup({permissionMode:"auto-apply"});
  for(const permissionMode of ["ask","plan-only"]){
    modes.restore({requestedMode:permissionMode});
    modes.reset();
    assert.deepEqual(modes.flags(),{permissionMode});
  }
  modes.restore({fullPermission:true});
  assert.deepEqual(modes.flags(),{});
  const locked=setup({permissionMode:"plan-only"});
  locked.modes.restore({requestedMode:"ask"});
  assert.deepEqual(locked.modes.flags(),{permissionMode:"plan-only"});
});
