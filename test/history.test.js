import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import {execFileSync} from "node:child_process";
import {historyAction} from "../src/history.js";
import {Jobs} from "../src/jobs.js";
import {Chats,buildPrompt} from "../src/orchestrator.js";
import {createSnapshot,captureFileStates} from "../src/snapshots.js";

function fixture(t){
  const repo=fs.mkdtempSync(path.join(os.tmpdir(),"tw-history-"));
  t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",["-C",repo,...args],{encoding:"utf8"});
  git("init","-q");
  git("config","user.name","Test");
  git("config","user.email","test@example.invalid");
  const write=text=>fs.writeFileSync(path.join(repo,"note.txt"),text);
  write("base");git("add","note.txt");git("commit","-qm","initial");
  const jobs=new Jobs(repo),chats=new Chats(jobs);
  const started="2025-01-01T00:00:00.000Z";
  chats.save({id:"source",title:"test",sessionId:"private-id",status:"idle",turns:[
    {started,finished:started,user:"password=hidden",reply:"first response",requestedMode:"plan-only",fullPermission:true},
    {started:"2025-01-02T00:00:00.000Z",user:"later"}
  ]});
  function merge(id){
    const before=createSnapshot(repo,id,["note.txt"]);
    write(id);git("add","note.txt");
    jobs.save({id,created:started,parent:"source",status:"merged",applied:["note.txt"],applySnapshot:before.ref,applyPost:captureFileStates(repo,["note.txt"])});
  }
  const act=(action,opts={})=>historyAction({repo,jobs,chats,busy:()=>false},{action,project:repo,chat:"source",turn:0,started,...opts});
  return {git,chats,merge,act,write};
}
test("history forks only public text through selected turn, without grants or provider state",t=>{
  const {act,chats}=fixture(t);
  const c=chats.get(act("branch").id);
  assert.equal(c.turns.length,1);
  assert.equal(c.turns[0].requestedMode,"plan-only");
  assert.match(buildPrompt(c,1,"codex","go"),/first response/);
  assert.doesNotMatch(JSON.stringify(c),/private-id|hidden|fullPermission|later/);
  assert.throws(()=>act("branch",{project:"other"}));
});
test("history reverses overlapping Studio merges with explicit confirmation",t=>{
  const {git,merge,act}=fixture(t);
  merge("one");merge("two");
  const p=act("preview");
  assert.equal(p.count,2);
  assert.deepEqual(p.blocked,[]);
  assert.throws(()=>act("restore",{revision:p.revision}));
  assert.throws(()=>act("restore",{revision:"old",confirm:true}));
  assert.equal(git("show",":note.txt"),"two");
  assert.equal(act("restore",{revision:p.revision,confirm:true}).restored,2);
  assert.equal(git("show",":note.txt"),"base");
  assert.equal(act("preview").count,0);
});
test("history rejects user edits between jobs or after preview",t=>{
  const {git,merge,act,write}=fixture(t);
  merge("one");
  const p=act("preview");
  write("manual");git("add","note.txt");
  assert.throws(()=>act("restore",{revision:p.revision,confirm:true}));
  merge("two");
  assert.deepEqual(act("preview").blocked,["note.txt"]);
  assert.equal(git("show",":note.txt"),"two");
});
