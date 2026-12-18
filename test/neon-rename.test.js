// Google replaced Gemini Argon with Neon: saved Argon choices must keep working under the new name.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agySlug } from "../src/antigravity.js";
import { loadSettings } from "../src/settings.js";
import { loadTeam } from "../src/team.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "tw-neon-"));
function withEnv(key, value, fn) {
  const prev = process.env[key];
  process.env[key] = value;
  try { return fn(); } finally { if (prev === undefined) delete process.env[key]; else process.env[key] = prev; }
}
function fakeAgy(ids) {
  const file = path.join(tmp(), "agy");
  fs.writeFileSync(file, `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(ids.join("\n") + "\n")});\n`, { mode: 0o755 });
  return file;
}

test("argon resolves to neon, and neon to argon on an older Antigravity", () => {
  withEnv("TOKENWISE_AGY", fakeAgy(["gemini-4-neon-high", "gemini-4-hydrogen-medium", "gemini-pro-orchestrator-argon"]), () => {
    assert.equal(agySlug("argon", "high"), "gemini-4-neon-high");
    assert.equal(agySlug("neon", "high"), "gemini-4-neon-high");
    assert.throws(() => agySlug("carbon", "high"), /No Antigravity Gemini model/);
  });
  withEnv("TOKENWISE_AGY", fakeAgy(["gemini-4-argon-high", "gemini-4-hydrogen-medium"]), () => {
    assert.equal(agySlug("neon", "high"), "gemini-4-argon-high");
  });
});

test("saved argon settings and team roles load as neon", () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, ".tokenwise-studio"));
  fs.writeFileSync(path.join(home, ".tokenwise-studio", "settings.json"), JSON.stringify({ defaultModel: "argon" }));
  withEnv("HOME", home, () => assert.equal(loadSettings().defaultModel, "neon"));
  fs.writeFileSync(path.join(home, "team.json"), JSON.stringify({ mode: "manual", roles: { review: { agent: "gemini", model: "argon", effort: "high" } } }));
  assert.equal(loadTeam(home).roles.review.model, "neon");
});
