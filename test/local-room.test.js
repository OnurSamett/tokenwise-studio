import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { LocalRoom } from "../src/local-room.js";

const input = { model: "qwen3:8b", count: 6, prompt: "Bu soruyu Türkçe cevaplayın." };
const models = {
  models: [
    { name: input.model },
    { model: "gemma3:4b" },
    { name: input.model },
    { name: "qwen3:30b-cloud" },
    { name: "another:cloud" },
    { name: "remote-alias", remote_host: "https://example.test" },
  ],
};
const base = "http://127.0.0.1:11434/api/";
const response = (content) => Response.json({
  message: { content, thinking: "PRIVATE ONLY", tool_calls: [{ function: { name: "fake-tool" } }] },
});

async function until(condition) {
  for (let attempts = 0; attempts < 150; attempts++) {
    const result = condition();
    if (result) return result;
    await delay(3);
  }
  assert.fail("Room did not reach the expected state.");
}

test("the room sends real delivered messages between roles and stays within the chosen parallelism", async () => {
  const requests = [];
  let active = 0;
  let peak = 0;
  let modelChecked = false;
  const room = new LocalRoom({
    fetchImpl: async (url, options) => {
      assert.equal(options.redirect, "error");
      if (url === base + "tags") {
        assert.equal(options.method, "GET");
        return Response.json(models);
      }
      if (url === base + "show") {
        assert.equal(options.method, "POST");
        assert.deepEqual(JSON.parse(options.body), { model: input.model });
        modelChecked = true;
        return Response.json({});
      }
      assert.equal(url, base + "chat");
      assert.equal(options.method, "POST");
      assert.ok(modelChecked);
      const body = JSON.parse(options.body);
      assert.equal(body.model, input.model);
      assert.equal(body.stream, false);
      assert.equal(body.think, false);
      assert.equal(body.tools, undefined);
      assert.ok(body.options.num_ctx <= 8192 && body.options.num_predict <= 512);
      const [system, user] = body.messages.map(({ content }) => content);
      assert.match(system, /user's language/);
      assert.ok(user.includes(input.prompt));
      const role = /You are the (\w+) participant/.exec(system)[1];
      const text = `Actual message ${requests.length + 1} by ${role}`;
      requests.push({ role, user, text });
      peak = Math.max(peak, ++active);
      await delay(12);
      active--;
      return response(`<think>HIDDEN</think>${text}`);
    },
  });

  assert.deepEqual(await room.models(), { models: [input.model, "gemma3:4b"] });
  const started = await room.start({ ...input, parallel: 6 });
  assert.equal(started.status, "running");
  assert.deepEqual(started.messages, []);
  const done = await until(() => {
    const snapshot = room.snapshot();
    return snapshot.status !== "running" && snapshot;
  });
  assert.equal(done.status, "done", done.error);
  assert.deepEqual(done.active, []);
  assert.equal(peak, 6);
  assert.equal(requests.length, 13);
  assert.deepEqual(done.messages.map(({ text }) => text), requests.map(({ text }) => text));
  assert.deepEqual(done.messages[0], { from: "lead", to: "all", text: requests[0].text });
  const first = done.messages.slice(1, 6);
  const replies = done.messages.slice(6, 12);
  for (const answer of first) {
    assert.equal(answer.to, "lead");
    assert.ok(requests.find((request) => request.text === answer.text).user.includes(requests[0].text));
  }
  for (const answer of replies) {
    assert.notEqual(answer.to, answer.from);
    const received = done.messages.slice(0, 6).find((message) => message.from === answer.to);
    assert.ok(requests.find((request) => request.text === answer.text).user.includes(received.text));
  }
  assert.deepEqual(done.messages.at(-1), { from: "lead", to: "user", text: requests.at(-1).text });
  for (const message of [...first, ...replies]) assert.ok(requests.at(-1).user.includes(message.text));
  done.messages[0].text = "mutated snapshot";
  assert.equal(room.snapshot().messages[0].text, requests[0].text);
  assert.equal(room.clear().status, "idle");
});

test("the default is serial and a two-participant room replies to the lead", async () => {
  const requests = [];
  const room = new LocalRoom({
    fetchImpl: async (url, options) => {
      if (url.endsWith("/tags")) return Response.json(models);
      if (url.endsWith("/show")) return Response.json({});
      requests.push(JSON.parse(options.body));
      return response(`message ${requests.length}`);
    },
  });
  const started = await room.start({ ...input, count: 2 });
  assert.equal(started.parallel, 1);
  await until(() => room.snapshot().status === "done");
  assert.deepEqual(room.snapshot().messages.map(({ from, to }) => [from, to]), [
    ["lead", "all"], ["code", "lead"], ["lead", "code"], ["code", "lead"], ["lead", "user"],
  ]);
  assert.match(requests[3].messages[1].content, /"from":"lead","to":"all","text":"message 1"/);
});

test("duplicate starts and clear are locked during validation and stop isolates late results", async () => {
  let allowTags;
  const tagsReady = new Promise((resolve) => { allowTags = resolve; });
  let resolveChat;
  const chatReady = new Promise((resolve) => { resolveChat = resolve; });
  let tagsCount = 0;
  let chatCount = 0;
  let firstSignal;
  const room = new LocalRoom({
    fetchImpl: async (url, options) => {
      if (url.endsWith("/tags")) {
        if (++tagsCount === 1) await tagsReady;
        return Response.json(models);
      }
      if (url.endsWith("/show")) return Response.json({});
      if (++chatCount === 1) {
        firstSignal = options.signal;
        await chatReady;
        return response("old response");
      }
      return response("new response");
    },
  });

  const first = room.start({ ...input, count: 2 });
  assert.equal(room.busy, true);
  await assert.rejects(room.start(input), { status: 409 });
  assert.throws(() => room.clear(), { status: 409 });
  allowTags();
  await first;
  await until(() => firstSignal);
  assert.deepEqual(room.snapshot().active, ["lead"]);
  assert.equal(room.stop().status, "stopped");
  assert.ok(firstSignal.aborted);
  assert.equal(room.busy, false);
  assert.equal(room.clear().status, "idle");
  const second = await room.start({ ...input, count: 2 });
  resolveChat();
  await until(() => room.snapshot().status === "done");
  assert.equal(room.snapshot().id, second.id);
  assert.equal(room.snapshot().messages.length, 5);
  assert.ok(room.snapshot().messages.every(({ text }) => text === "new response"));
});

test("invalid rooms and Ollama errors never add made-up messages", async () => {
  const unavailable = new LocalRoom({ fetchImpl: async () => { throw new Error("private detail"); } });
  await assert.rejects(unavailable.models(), { status: 503 });
  await assert.rejects(unavailable.start(input), { status: 503 });
  assert.equal(unavailable.snapshot().status, "idle");

  const room = new LocalRoom({
    fetchImpl: async (url, options) => {
      if (url.endsWith("/tags")) return Response.json(models);
      if (url.endsWith("/show")) {
        const { model } = JSON.parse(options.body);
        return Response.json(model === "gemma3:4b" ? { remote_model: "cloud-model" } : {});
      }
      return response("<think>hidden</think>");
    },
  });
  await assert.rejects(room.start({ ...input, count: 1 }), { status: 400 });
  await assert.rejects(room.start({ ...input, parallel: 7 }), { status: 400 });
  await assert.rejects(room.start({ ...input, count: 2, parallel: 3 }), { status: 400 });
  await assert.rejects(room.start({ ...input, model: "gemma3:4b" }), { status: 422 });
  await assert.rejects(room.start({ ...input, model: "qwen3:30b-cloud" }), { status: 422 });
  await room.start(input);
  await until(() => room.snapshot().status === "failed");
  assert.match(room.snapshot().error, /public message/);
  assert.deepEqual(room.snapshot().messages, []);
  assert.deepEqual(room.snapshot().active, []);
});

test("local discussion skips unselected project roles even in the middle of the roster", async () => {
  const room = new LocalRoom({fetchImpl: async url => url === base+"tags" ? Response.json(models)
    : url === base+"show" ? Response.json({}) : response("ok")});
  const profiles = { code:{enabled:false}, research:{enabled:false} };
  await assert.rejects(room.start(input, profiles), /participants/);
  await room.start({...input,count:3},profiles);
  await until(()=>room.snapshot().status==="done");
  const state=room.snapshot();
  assert.deepEqual(state.participants,["lead","quick","review"]);
  assert.ok(!state.messages.some(m=>m.from==="code" || m.from==="research"));
});
