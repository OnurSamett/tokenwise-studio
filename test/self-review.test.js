import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentStats } from "../ui/intelligence.js";
import { createOrchestratorTools } from "../src/mcp.js";
import { saveSettings } from "../src/settings.js";
import { saveProfiles } from "../src/profiles.js";

test("worker metrics report actual provider coverage, speed and outcomes",()=>{
  const base={profileRole:"code",profileName:"Alice",agent:"codex",model:"sol",created:"2026-01-01T00:00:00Z",finished:"2026-01-01T00:00:04Z"};
  const jobs=[{...base,status:"merged",cost:0,tokens:{input:10,output:3}},{...base,status:"done",finished:"2026-01-01T00:00:02Z"},
    {...base,status:"failed"},{...base,status:"done",test:{status:"fail"}},{...base,status:"running"},{...base,status:"discarded"}];
  const [r]=agentStats(jobs);
  assert.equal(r.median,3000);assert.equal(r.rate,.5);assert.equal(r.priced,1);assert.equal(r.tokens,13);assert.equal(r.metered,1);
  assert.deepEqual(agentStats(jobs,Date.parse("2026-01-02")),[]);
});

test("guarded approval checks independent verdict, one-shot claim, selected reviewer and turn expiry",async t=>{
  const previous=process.env.HOME;
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"review-"));
  process.env.HOME=home;
  t.after(()=>{process.env.HOME=previous;fs.rmSync(home,{recursive:true,force:true})});
  const started=new Date().toISOString();
  fs.mkdirSync(path.join(home,"chats"));
  const chat=status=>fs.writeFileSync(path.join(home,"chats","demo.json"),JSON.stringify({status,turns:[{started,guardedApply:true}]}));
  chat("running");
  let starts=0,merges=0,verdict="APPROVE",expire=false;
  const jobs={home,repo:home,get:id=>({id,parent:"demo",created:started,agent:"local",model:"qwen",role:"code"}),
    file:id=>path.join(home,id),routinePatch:()=>"+ change",diff:()=>"+ change",
    start:spec=>{assert.equal(spec.write,false);assert.equal(spec.role,"review");assert.equal(spec.noFallback,true);assert.equal(spec.agent,"local");starts++;return {id:"review"}},
    wait:async()=>{if(expire)chat("idle");return {status:"done",final:verdict}},
    merge:id=>{merges++;return {id,status:"merged"}}};
  saveSettings({permissionMode:"full-auto",turnBudget:0,selfReview:true});
  const tools=createOrchestratorTools({jobs,parent:"demo",permissionMode:"auto-apply",applySince:started});
  const merge=async id=>(await tools.callTool("job_merge",{id})).isError;
  assert.equal(await merge("one"),false);
  verdict="HOLD";
  assert.equal(await merge("two"),true);
  assert.equal(await merge("two"),true);
  saveProfiles(home,{review:{enabled:false}});
  assert.equal(await merge("three"),true);
  assert.equal(starts,2);
  saveProfiles(home,{review:{enabled:true}});
  expire=true; verdict="APPROVE";
  assert.equal(await merge("four"),true);
  assert.equal(starts,3);assert.equal(merges,1);
});
