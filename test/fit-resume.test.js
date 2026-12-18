import test from "node:test";
import assert from "node:assert/strict";
import {automaticRoute,modelFit} from "../ui/auto-route.js";
import {resumeTurn} from "../src/resume.js";
import {spokenText} from "../ui/voice.js";
const request={message:"Birden fazla serviste kesintisiz veritabanı geçişini planla",model:"sol",astraAllowed:true,astraAvailable:true};
test("Astra suggestions are independent of permission and automatic premium routing",()=>{
  assert.equal(modelFit(request).model,"astra");
  assert.equal(automaticRoute(request).model,"sol");
  assert.equal(automaticRoute(request,{autoAstra:true}).model,"astra");
  for(const opts of [{astraAvailable:false},{astraAllowed:false},{message:"Mimariyi tasarla"},{images:["demo.png"]}])
    assert.notEqual(automaticRoute({...request,...opts},{autoAstra:true}).model,"astra");
  assert.equal(automaticRoute(request,{autoAstra:true},{codex:{fiveHour:{pct:91,resetsAt:Date.now()+30000}}}).model,"sol");
  assert.equal(modelFit({...request,freeMode:true}),null);
  assert.equal(modelFit({...request,model:"local"}),null);
});
test("a simple edit suggests a lighter model in the same family",()=>{
  for(const [model,expected] of [["sol","luna"],["opus","haiku"],["neon","hydrogen"]])
    assert.equal(modelFit({message:"Yazım hatasını düzelt",model}).model,expected);
  assert.equal(modelFit({message:"fix typo",model:"luna"}),null);
});
test("resume carries scoped progress, rejects duplicate or active requests and drops grants",()=>{
  const b={id:"x",project:"demo",resumeFrom:"2026",fullPermission:true};
  const ctx={repo:"demo",chats:{running:new Map(),get:()=>({status:"failed",turns:[{user:"edit",started:"2026",fullPermission:true}]})},jobs:{list:()=>[{parent:"x",id:"job1",created:"2027",status:"merged"},{parent:"else",id:"private",created:"2027"}]}};
  const r=resumeTurn(b,ctx);
  assert.equal(r.fullPermission,false);assert.equal(r.permissionMode,"ask");
  assert.match(r.resumeContext,/job1/);assert.doesNotMatch(r.resumeContext,/private/);
  assert.throws(()=>resumeTurn({...b,resumeFrom:"old"},ctx));
  ctx.chats.running.set("x",{});assert.throws(()=>resumeTurn(b,ctx));
});
test("voice omits code blocks and targets of links",()=>assert.equal(spokenText("Hello [there](https://example.org) ```test```"),"Hello there"));
