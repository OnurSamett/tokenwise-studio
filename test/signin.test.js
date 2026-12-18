import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { shellQuote, signinCommand, startSignin, SIGNIN_SERVICES } from "../src/signin.js";
import { doctor, clearDoctorCache, codexSignedIn } from "../src/doctor.js";
import { orchAvailable } from "../src/orchestrator.js";
import { DEFAULTS, loadSettings, saveSettings } from "../src/settings.js";
import { handler, initServer } from "../src/ui.js";

function withEnv(vars, fn) {
  const prev = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const done = () => { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } clearDoctorCache(); };
  try { const r = fn(); if (r?.then) return r.finally(done); done(); return r; } catch (e) { done(); throw e; }
}
// A bin dir with fake CLIs, in a path that has a space and a Turkish letter, like the real project folders.
function fakeBin(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tw bin ğ-"));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), "#!/bin/sh\n" + body + "\n", { mode: 0o755 });
  return dir;
}
async function call(method, urlPath, body) {
  const req = new PassThrough();
  req.method = method; req.url = urlPath;
  req.headers = { host: "127.0.0.1:4790", "sec-fetch-site": "same-origin", ...(method === "POST" ? { "x-tokenwise": "1" } : {}) };
  let status = 200; const chunks = [];
  const res = { writeHead(c) { status = c; }, end(d) { if (d) chunks.push(Buffer.from(d)); } };
  const p = handler(req, res);
  if (method === "POST") req.end(JSON.stringify(body ?? {})); else req.end();
  await p;
  const text = Buffer.concat(chunks).toString();
  return { status, body: text ? JSON.parse(text) : null };
}

test("shellQuote keeps spaces, quotes and non-ASCII letters in one word", () => {
  assert.equal(shellQuote("claude"), "claude");
  assert.equal(shellQuote("/Users/a b/önemli projeler/bin/claude"), "'/Users/a b/önemli projeler/bin/claude'");
  assert.equal(shellQuote("it's"), `'it'\\''s'`);
  assert.equal(shellQuote("a;rm -rf ~"), "'a;rm -rf ~'");
});

test("sign-in commands come from a fixed allow-list; unknown ids and prototype names are refused", () => {
  const bin = fakeBin({ claude: "exit 0", codex: "exit 0" });
  withEnv({ PATH: bin + ":" + process.env.PATH }, () => {
    const c = signinCommand("claude");
    assert.equal(c.command, `${shellQuote(path.join(bin, "claude"))} auth login`);
    assert.equal(signinCommand("codex").command, `${shellQuote(path.join(bin, "codex"))} login`);
    assert.match(signinCommand("cursor").command, / login$/);
    for (const bad of ["free", "local", "constructor", "__proto__", "../x", "claude; id", "", null, undefined, 5]) assert.equal(signinCommand(bad), null, String(bad));
    assert.deepEqual(SIGNIN_SERVICES, ["claude", "codex", "gemini", "cursor"]);
  });
  fs.rmSync(bin, { recursive: true, force: true });
});

test("startSignin: macOS runs the fixed command, other systems return it, tests refuse without a runner", () => {
  const bin = fakeBin({ codex: "exit 0" });
  withEnv({ PATH: bin + ":" + process.env.PATH, TOKENWISE_TEST: "1" }, () => {
    assert.throws(() => startSignin("codex", { platform: "darwin" }), (e) => e.status === 403);
    const ran = [];
    const r = startSignin("codex", { platform: "darwin", runner: (cmd) => { ran.push(cmd); return true; } });
    assert.equal(r.opened, true);
    assert.deepEqual(ran, [`${shellQuote(path.join(bin, "codex"))} login`]);
    assert.equal(startSignin("codex", { platform: "darwin", runner: () => false }).opened, false);
    const linux = startSignin("codex", { platform: "linux" });
    assert.equal(linux.opened, false);
    assert.equal(linux.command, ran[0]);
    assert.throws(() => startSignin("nope", { platform: "darwin", runner: () => true }), (e) => e.status === 400);
  });
  fs.rmSync(bin, { recursive: true, force: true });
});

test("POST /api/signin/<id>: protected like other POSTs, unknown id is 400, runner gets only the fixed command", async () => {
  const bin = fakeBin({ claude: "exit 0" });
  await withEnv({ PATH: bin + ":" + process.env.PATH }, async () => {
    const seen = [];
    initServer({ repo: fs.mkdtempSync(path.join(os.tmpdir(), "tw-si-")), signinRunner: (cmd) => { seen.push(cmd); return true; } });
    // no x-tokenwise header
    const req = new PassThrough(); req.method = "POST"; req.url = "/api/signin/claude"; req.headers = { host: "127.0.0.1:4790" };
    let code = 0; const res = { writeHead(c) { code = c; }, end() {} };
    const p = handler(req, res); req.end("{}"); await p;
    assert.equal(code, 403);
    assert.equal((await call("POST", "/api/signin/nonsense", {})).status, 400);
    const ok = await call("POST", "/api/signin/claude", { command: "rm -rf /", bin: "/bin/sh" });
    if (process.platform === "darwin") {
      assert.equal(ok.status, 200);
      assert.deepEqual(seen, [`${shellQuote(path.join(bin, "claude"))} auth login`]);
      assert.equal(ok.body.opened, true);
    } else assert.equal(ok.body.opened, false);
    assert.ok(!JSON.stringify(ok.body).includes("rm -rf"));
  });
  fs.rmSync(bin, { recursive: true, force: true });
});

test("a signed-out Codex ('Not logged in') is not connected", () => {
  assert.equal(codexSignedIn({ code: 0, out: "Logged in using ChatGPT" }), true);
  assert.equal(codexSignedIn({ code: 1, out: "Not logged in" }), false);
  assert.equal(codexSignedIn({ code: 0, out: "Not logged in" }), false);
  assert.equal(codexSignedIn(null), false);
});

test("doctor: fresh bypasses the 60 s cache for one service only", async () => {
  const flag = path.join(os.tmpdir(), "tw-flag-" + process.pid);
  const bin = fakeBin({ codex: `if [ "$1" = login ]; then if [ -f '${flag}' ]; then echo "Logged in using ChatGPT"; else echo "Not logged in"; exit 1; fi; fi` });
  await withEnv({ PATH: bin + ":" + process.env.PATH }, async () => {
    fs.rmSync(flag, { force: true });
    clearDoctorCache();
    assert.equal(doctor("codex").codex.signedIn, false);
    fs.writeFileSync(flag, "1");
    assert.equal(doctor("codex").codex.signedIn, false, "cached");
    assert.equal(doctor("codex", { fresh: true }).codex.signedIn, true);
    assert.equal(doctor("codex").codex.signedIn, true);
    // the HTTP route (sync in tests; the worker path is exercised by the real-server run)
    fs.rmSync(flag); clearDoctorCache(); doctor("codex"); fs.writeFileSync(flag, "1");
    initServer({ repo: fs.mkdtempSync(path.join(os.tmpdir(), "tw-si-")) });
    assert.equal((await call("GET", "/api/doctor")).body.codex.signedIn, false, "still cached");
    const r = await call("GET", "/api/doctor?fresh=codex");
    assert.deepEqual(Object.keys(r.body), ["codex"]);
    assert.equal(r.body.codex.signedIn, true);
    assert.equal((await call("GET", "/api/doctor?fresh=bogus")).status, 400);
  });
  fs.rmSync(bin, { recursive: true, force: true });
});

test("Local can run as orchestrator when Ollama is installed and the model is pulled (it read a field the doctor never set)", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tw-home-"));
  const bin = fakeBin({ ollama: `if [ "$1" = list ]; then printf 'NAME ID SIZE\\ngpt-oss:20b abc 13GB\\n'; fi` });
  withEnv({ HOME: home, PATH: bin + ":" + process.env.PATH, TOKENWISE_LOCAL_MODEL: undefined }, () => {
    clearDoctorCache();
    assert.equal(doctor("local").local.signedIn, true);
    assert.equal(orchAvailable("local", home), true);
    fs.writeFileSync(path.join(bin, "ollama"), "#!/bin/sh\nif [ \"$1\" = list ]; then printf 'NAME ID SIZE\\nother:1b abc 1GB\\n'; fi\n");
    clearDoctorCache();
    assert.equal(orchAvailable("local", home), false);
  });
  fs.rmSync(bin, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true });
});

test("autoModel setting: boolean, default true, validated", () => {
  assert.equal(DEFAULTS.autoModel, true);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tw-home-"));
  withEnv({ HOME: home }, () => {
    assert.equal(loadSettings().autoModel, true);
    assert.equal(saveSettings({ autoModel: false }).autoModel, false);
    assert.equal(loadSettings().autoModel, false);
    assert.equal(saveSettings({ autoModel: true }).autoModel, true);
    assert.throws(() => saveSettings({ autoModel: "yes" }), /autoModel must be true or false/);
  });
  fs.rmSync(home, { recursive: true, force: true });
});
