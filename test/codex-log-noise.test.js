import test from "node:test";
import assert from "node:assert/strict";
import { normalize } from "../src/events.js";

test("Codex's own model-list timeout is a log note, other stderr errors stay errors", () => {
  const kind = (line, agent = "codex") => normalize(agent, { stream: "err", line })[0].kind;
  assert.equal(kind("2026-11-17T10:59:04Z ERROR codex_models_manager::manager: failed to refresh available models: request timed out"), "meta");
  assert.equal(kind("2026-11-17T10:59:04Z ERROR codex_core::exec: failed to run command"), "error");
  assert.equal(kind("permission denied"), "error");
});
