import assert from "node:assert/strict";
import test from "node:test";
import { routeTask } from "../ui/auto-route.js";

test("Turkish and English small edits and summaries use a light model and effort", () => {
  for (const [message, reason] of [
    ["Fix the typo in the debug log.", "small-edit"],
    ["Düğme etiketindeki YAZIM HATASINI düzelt.", "small-edit"],
    ["README'deki kurulum bölümünü güncelle.", "documentation"],
    ["Write a brief README.", "documentation"],
    ["Add rollback steps to the deployment docs.", "documentation"],
    ["Mimariyi üç maddede özetle.", "read-summary"],
    ["Summarize the schema migration plan.", "read-summary"],
    ["Read package.json and tell me the version.", "read-summary"],
  ]) {
    assert.deepEqual(routeTask({ message, model: "opus", effort: "high" }), {
      model: "haiku", effort: "low", tier: "light", reason,
    }, message);
  }
});

test("ordinary implementation stays in the chosen family with medium effort", () => {
  for (const [model, expected] of [
    ["haiku", "sonnet"], ["sonnet", "sonnet"], ["opus", "sonnet"],
    ["luna", "sol"], ["terra", "terra"], ["sol", "sol"], ["astra", "sol"],
    ["hydrogen", "hydrogen"], ["neon", "hydrogen"], ["argon", "hydrogen"],
  ]) {
    assert.deepEqual(routeTask({ message: "Ayarlar ekranına bir filtre ekle.", model, effort: "high" }), {
      model: expected, effort: "medium", tier: "standard", reason: "implementation",
    }, model);
  }
});

test("a documentation follow-up does not lower implementation work", () => {
  assert.deepEqual(routeTask({ message: "Add CSV export to Settings and update the README.", model: "luna" }), {
    model: "sol", effort: "medium", tier: "standard", reason: "implementation",
  });
});

test("complex work raises effort without adding premium Claude or Astra", () => {
  for (const [message, reason] of [
    ["Find the root cause of the crash.", "debugging"],
    ["Read the logs to diagnose the error.", "debugging"],
    ["Aralıklı çökmenin kök nedenini bul.", "debugging"],
    ["Design a new caching architecture.", "architecture"],
    ["Oturum yönetimi için yeni bir mimari tasarla.", "architecture"],
    ["Plan a database migration with zero downtime.", "risk"],
    ["Kesintisiz veritabanı geçişini planla.", "risk"],
    ["Refactor the frontend and backend together.", "multi-scope"],
    ["İstemciyi ve sunucuyu birlikte güncelle.", "multi-scope"],
  ]) {
    assert.deepEqual(routeTask({ message, model: "haiku", effort: "low" }), {
      model: "sonnet", effort: "high", tier: "heavy", reason,
    }, message);
  }

  const message = "Fix the race condition.";
  assert.equal(routeTask({ message, model: "opus" }).model, "opus");
  assert.equal(routeTask({ message, model: "terra" }).model, "sol");
  assert.equal(routeTask({ message, model: "astra" }).model, "astra");
  assert.equal(routeTask({ message, model: "hydrogen" }).model, "neon");
  assert.equal(routeTask({ message, model: "sol", effort: "xhigh" }).effort, "xhigh");
  assert.equal(routeTask({ message, model: "hydrogen", effort: "xhigh" }).effort, "high");
});

test("attachments raise small tasks to a vision-capable standard model", () => {
  const images = ["screenshot.png"];
  assert.deepEqual(routeTask({ message: "Fix the typo.", model: "luna", images }), {
    model: "terra", effort: "medium", tier: "standard", reason: "attachments",
  });
  assert.equal(routeTask({ message: "Debug the crash.", model: "luna", images }).tier, "heavy");
});

test("free mode and explicit model IDs are handled without picking a paid model", () => {
  const message = "Redesign the architecture.";
  for (const model of ["local", "free", "auto", "openrouter:example/model:free"]) {
    assert.equal(routeTask({ message, model, freeMode: true }).model, model);
  }
  for (const model of ["opus", "astra", "argon", "openrouter:example/paid-model", "provider:model"]) {
    assert.equal(routeTask({ message, model, freeMode: true }).model, "free");
  }
  for (const model of ["nvidia:example/model", "provider:model", "free", "local", "auto"]) {
    assert.equal(routeTask({ message, model }).model, model);
  }
});

test("an ambiguous request keeps its effort and uses the family's ordinary model", () => {
  assert.deepEqual(routeTask({ message: "Please take a look.", model: "sonnet", effort: "high" }), {
    model: "sonnet", effort: "high", tier: "standard", reason: "default",
  });
});

test("Gemini heavy tasks use Neon, or Argon on an older local CLI",()=>{
  const choices={model:"hydrogen",geminiModels:["neon","carbon","hydrogen"]};
  assert.equal(routeTask({...choices,message:"Mimariyi yeniden tasarla"}).model,"neon");
  assert.equal(routeTask({...choices,message:"Fix spelling"}).model,"hydrogen");
  assert.equal(routeTask({model:"hydrogen",geminiModels:["hydrogen","argon"],message:"Mimariyi yeniden tasarla"}).model,"argon");
});
