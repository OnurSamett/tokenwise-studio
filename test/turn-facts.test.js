import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { turnFacts, recoveredErrors, isDenied } from "../ui/turn-facts.js";

const kinds = (x) => turnFacts(x).map((f) => f.kind);
const job = (o) => ({ id: "j", status: "done", write: true, files: ["a.js"], ...o });
const page = fs.readFileSync(new URL("../ui/index.html", import.meta.url), "utf8");

test("a failed or stopped turn is never only in Details", () => {
  assert.deepEqual(turnFacts({ last: true, status: "failed", replied: true, errors: ["boom"] })[0], { kind: "failed", text: "boom" });
  assert.deepEqual(kinds({ last: true, status: "failed" }), ["failed"], "a failure without a message still shows");
  assert.deepEqual(kinds({ last: false, status: "idle", replied: false, errors: ["boom"] }), ["failed"], "an older turn that never answered");
  assert.deepEqual(kinds({ last: true, status: "stopped", replied: true }), ["stopped"]);
  assert.deepEqual(kinds({ last: true, running: true, status: "running", errors: ["retrying"] }), [], "a running turn may still recover");
});

test("skipped commands, failed jobs and failed tests are said out loud", () => {
  assert.ok(isDenied("This command requires approval"));
  assert.deepEqual(kinds({ last: true, status: "idle", replied: true, errors: ["Permission denied: npm publish"] }), ["denied"]);
  assert.deepEqual(kinds({ replied: true, jobs: [job({ status: "failed" })] }), ["job-failed"]);
  for (const status of ["fail", "timeout", "error"]) {
    const facts = turnFacts({ replied: true, jobs: [job({ test: { status } })] });
    assert.deepEqual(facts.map((f) => f.kind), ["tests-failed", "review"]);
    assert.equal(facts[1].canApply, false, "no one-click apply after " + status);
  }
  assert.deepEqual(kinds({ replied: true, jobs: [job({ write: false, files: [], playtest: { verdict: "fail" } })] }), ["playtest-failed"]);
});

test("changes that are not applied stay visible until they are applied or discarded", () => {
  const [f] = turnFacts({ replied: true, jobs: [job({ test: { status: "pass" } })] });
  assert.deepEqual([f.kind, f.files, f.tested, f.canApply], ["review", ["a.js"], true, true]);
  assert.equal(turnFacts({ replied: true, jobs: [job(), job({ id: "k" })] })[0].canApply, false, "several jobs go through review");
  assert.deepEqual(kinds({ replied: true, jobs: [job({ status: "merged" }), job({ status: "discarded" })] }), []);
  assert.deepEqual(kinds({ replied: true, jobs: [job({ shootout: "s" })], inCompare: () => true }), [], "comparison candidates have their own row");
});

test("recovered errors are counted on the Details line", () => {
  const errors = ["file not found", "command not allowed"], facts = turnFacts({ last: true, status: "idle", replied: true, errors });
  assert.equal(recoveredErrors(errors, facts), 1);
  assert.equal(recoveredErrors(["x"], [{ kind: "failed" }]), 0, "already shown in full");
});

test("the page draws facts outside the collapsed Details", () => {
  assert.match(page, /replies, facts, details\)/);
  for (const kind of ["failed", "stopped", "denied", "review", "tests-failed"]) assert.ok(page.includes(`f.kind === "${kind}"`), kind);
  assert.match(page, /tr\.fullPermission \? h\("span", \{ class: "full" \}/, "a Full Permission turn is marked on the visible line");
});
