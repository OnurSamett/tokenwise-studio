import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { deleteConnection, listConnections, runConnectedChat, saveConnection, testConnection } from "../src/connections.js";

test("provider connections keep credentials private and make only explicit, direct requests", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "tokenwise-connections-"));
  const homeVariable = process.platform === "win32" ? "USERPROFILE" : "HOME";
  const originalHome = process.env[homeVariable];
  process.env[homeVariable] = home;
  t.after(() => {
    if (originalHome === undefined) delete process.env[homeVariable];
    else process.env[homeVariable] = originalHome;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const requests = [];
  const key = "test-key-private";
  let behavior = "ok";
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, method: req.method, authorization: req.headers.authorization, body });
    res.setHeader("Content-Type", "application/json");
    if (behavior === "redirect") {
      res.writeHead(307, { Location: "/other" }).end();
    } else if (behavior === "error") {
      res.writeHead(401).end(JSON.stringify({ error: key }));
    } else if (req.url === "/v1/models") {
      res.end(JSON.stringify({ data: [{ id: "mock/chat" }] }));
    } else {
      res.end(JSON.stringify({ choices: [{ message: { content: `Answer ${key}` } }] }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/v1`;

  assert.deepEqual(await listConnections(), []);
  const input = { provider: "custom", name: "My API", base: `${base}/`, model: "mock/chat", key };
  const conn = await saveConnection(input);
  assert.deepEqual(conn, { id: conn.id, provider: "custom", name: "My API", base, model: "mock/chat" });
  assert.deepEqual(await listConnections(), [conn]);
  assert.deepEqual(requests, []);
  const vault = path.join(home, ".tokenwise-studio", "provider-credentials");
  const credential = path.join(vault, `${conn.id}.key`);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(vault).mode & 0o777, 0o700);
    assert.equal(fs.statSync(credential).mode & 0o777, 0o600);
    fs.chmodSync(credential, 0o644);
    assert.deepEqual(await listConnections(), [], "an unsafe file is skipped, not listed and not fatal");
    fs.chmodSync(credential, 0o600);
  }
  assert.equal(JSON.parse(fs.readFileSync(credential, "utf8")).key, key);

  assert.deepEqual(await testConnection(conn.id), { ok: true });
  assert.deepEqual(requests[0], { url: "/v1/models", method: "GET", authorization: `Bearer ${key}`, body: "" });
  const messages = [{ role: "user", content: "Question", tools: ["ignored"] }];
  assert.equal(await runConnectedChat(conn.id, { messages }), "Answer [redacted]");
  assert.deepEqual(requests[1], {
    url: "/v1/chat/completions",
    method: "POST",
    authorization: `Bearer ${key}`,
    body: JSON.stringify({ model: "mock/chat", messages: [{ role: "user", content: "Question" }], stream: false }),
  });
  await assert.rejects(runConnectedChat(conn.id, { messages: [{ role: "system", content: "No user prompt" }] }));
  assert.equal(requests.length, 2);

  const edited = await saveConnection({ ...conn, name: "Edited", key: "" });
  assert.equal(edited.name, "Edited");
  assert.equal(JSON.parse(fs.readFileSync(credential, "utf8")).key, key);
  await assert.rejects(saveConnection({ ...conn, base: "https://different.example" }), /Enter an API key/);
  await assert.rejects(saveConnection({ ...input, base: "http://different.example" }), /HTTPS API base URL/);
  await assert.rejects(saveConnection({ ...input, base: "https://user:password@different.example" }), /without credentials/);
  await assert.rejects(saveConnection({ ...input, base: "https://different.example/?key=query" }), /without a query/);
  await assert.rejects(saveConnection({ ...input, model: " " }), /model ID/);
  await assert.rejects(deleteConnection("../settings"), /Invalid provider connection ID/);

  const kimi = await saveConnection({ provider: "kimi", model: "my-kimi-model", key });
  const deepseek = await saveConnection({ provider: "deepseek", model: "my-deepseek-model", key });
  const custom = await saveConnection({ ...input, name: "Other API" });
  assert.equal(kimi.base, "https://api.moonshot.ai/v1");
  assert.equal(deepseek.base, "https://api.deepseek.com");
  assert.notEqual(custom.id, conn.id);

  behavior = "redirect";
  await assert.rejects(testConnection(conn.id), /endpoint redirects/);
  assert.equal(requests.at(-1).url, "/v1/models");
  assert.equal(requests.length, 3);
  behavior = "error";
  await assert.rejects(testConnection(conn.id), (err) => err.status === 401 && !err.message.includes(key));
  const aborted = AbortSignal.abort();
  await assert.rejects(runConnectedChat(conn.id, { messages, signal: aborted }), { name: "AbortError" });
  assert.equal(requests.length, 4);

  const unknownModel = await saveConnection({ ...custom, model: "not-listed" });
  behavior = "ok";
  await assert.rejects(testConnection(unknownModel.id), { status: 422 });
  assert.equal(await deleteConnection(conn.id), true);
  assert.equal(await deleteConnection(conn.id), false);
  await assert.rejects(testConnection(conn.id), { status: 404 });
  assert.deepEqual((await listConnections()).map((entry) => entry.id).sort(), [kimi.id, deepseek.id, custom.id].sort());
});
