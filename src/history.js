// History is a view over actual Studio merges. It never resets HEAD or undoes another chat's jobs.
import {createHash, randomUUID} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "./process.js";
import {captureFileStates, SNAPSHOT_PREFIX} from "./snapshots.js";

const digest = data => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const clean = str => typeof str !== "string" ? "" : str
  .replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?-----END [^\n]*PRIVATE KEY-----/g, "[redacted]")
  .replace(/\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|Bearer\s+[^\s"']+)/gi, "[redacted]")
  .replace(/(["']?\b[\w-]*(?:api[_-]?key|password|secret|token)\b["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,]+)/gi, "$1[redacted]");

// No session IDs, uploads, tool events, hidden thinking, worker permissions or usage counters.
function fork(chats,c,i) {
  const id = randomUUID();
  const turns = c.turns.slice(0,i+1).map(t=>({
    user:clean(t.user), reply:clean(t.reply), started:t.started, finished:t.finished,
    agent:t.agent, model:t.model, effort:t.effort, inherited:true,
    ...(["ask","plan-only"].includes(t.requestedMode) ? {requestedMode:t.requestedMode} : {})
  }));
  const branch = {id, title:"⑂ "+clean(c.title).slice(0,68), created:new Date().toISOString(),
    forkedFrom:{id:c.id,turn:i}, turns, status:"idle", cost:0};
  const events = [];
  turns.forEach((t,turn)=>{
    events.push({t:Date.parse(t.started),turn,stream:"user",line:t.user});
    if(t.reply) events.push({t:Date.parse(t.finished),turn,stream:"out",agent:t.agent,
      line:JSON.stringify({type:"free.message",text:t.reply})});
  });
  const log=chats.f(id,"jsonl");
  fs.writeFileSync(log,events.map(e=>JSON.stringify(e)).join("\n")+"\n",{flag:"wx",mode:0o600});
  try { chats.save(branch); } catch(e) { fs.unlinkSync(log); throw e; }
  return {id};
}

function checkPath(repo,file) {
  if(!file || path.isAbsolute(file) || file==="__proto__" || /[\\\x00-\x1f]/.test(file) ||
     file.split("/").some(p=>!p || /^(?:\.{1,2}|\.git|\.tokenwise-studio)$/i.test(p))) throw Error("Unsafe history path");
  let at=repo;
  for(const part of file.split("/").slice(0,-1)) {
    at=path.join(at,part);
    const st=fs.lstatSync(at,{throwIfNoEntry:false});
    if(st && !st.isDirectory()) throw Error("Unsafe history path");
  }
  const leaf=fs.lstatSync(path.join(repo,file),{throwIfNoEntry:false});
  if(leaf && (!leaf.isFile() || leaf.nlink!==1)) throw Error("Unsupported restore target");
}

function preview(repo,jobs,c,turn) {
  const applied = jobs.list().filter(j=>j.parent===c.id && j.status==="merged" &&
    j.created>=turn.started && (j.applied?.length || j.files?.length))
    .sort((a,b)=>String(b.applySnapshot).localeCompare(String(a.applySnapshot)));
  const files=[...new Set(applied.flatMap(j=>j.applied?.length ? j.applied : j.files))];
  if (!files.length) return {files, count:0};
  files.forEach(f=>checkPath(repo,f));
  const latest=captureFileStates(repo,files), seen=new Map(), blocked=new Set();
  const git=(...args)=>execFileSync("git",["-C",repo,"--literal-pathspecs",...args],{encoding:"utf8",stdio:"pipe"}).trim();
  // Compare earlier overlapping edits with the pre-apply tree of the next edit. If a user edited
  // a file between two jobs the whole request waits for manual review, before any writes.
  const refs=[];
  for(const j of applied) {
    const ref=j.applySnapshot || "";
    try {
      if(!fs.lstatSync(jobs.file(j.id,"job")).isFile() || digest(jobs.get(j.id))!==digest(j)) throw Error();
      if(!j.applied?.length || !ref.startsWith(SNAPSHOT_PREFIX) ||
          !new RegExp("^\\d{17}-"+j.id+"(?:-\\d+)?$").test(ref.slice(SNAPSHOT_PREFIX.length))) throw Error();
      const [commit,...parents]=git("rev-list","--no-walk","--parents",ref).split(/\s+/);
      if(!parents.length) throw Error();
      refs.push([ref,commit,j.applied,j.applyPost]);
      for(const f of j.applied) {
        const after=j.applyPost?.[f], newer=seen.get(f);
        if(!after) blocked.add(f);
        else if(!newer) {
          if(digest(latest[f])!==digest(after)) blocked.add(f);
        } else {
          const expected=after.index ? after.index.mode+" blob "+after.index.sha : "";
          if(digest(after.head)!==digest(latest[f].head) || newer.some(tree=>git("ls-tree",tree,"--",f).split("\t")[0]!==expected)) blocked.add(f);
        }
        seen.set(f,[commit,parents.at(-1)]);
      }
    } catch { for(const f of j.applied?.length ? j.applied : j.files) blocked.add(f); }
  }
  return {files, count:applied.length, blocked:[...blocked], ids:applied.map(j=>j.id),
    revision:digest([repo,c.id,turn.started,refs,latest])};
}

export function historyAction({repo,jobs,chats,busy},b) {
  if(!b || b.project!==repo || typeof b.chat!=="string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(b.chat)) throw Error("Invalid chat or project");
  if(!fs.lstatSync(chats.f(b.chat,"json")).isFile()) throw Error("Invalid chat file");
  const c=chats.get(b.chat), t=c.turns[b.turn];
  if(c.id!==b.chat || !Number.isInteger(b.turn) || !t || !Number.isFinite(Date.parse(t.started)) ||
     b.started!==t.started || (b.turn===c.turns.length-1 && c.status==="running")) throw Error("Turn changed or still running");
  if(b.action==="branch") return fork(chats,c,b.turn);
  if(t.inherited || !["preview","restore"].includes(b.action)) throw Error("Invalid checkpoint");
  const plan=preview(repo,jobs,c,t);
  if(b.action==="preview") return plan;
  if(!plan.count || plan.blocked.length || !b.revision || b.revision!==plan.revision || b.confirm!==true) throw Error("Review changed files again before restoring");
  if(busy()) throw Error("Wait for active tasks to finish");
  let restored=0;
  try {
    for (const id of plan.ids) { jobs.undo(id); restored++; }
  } catch(e) {throw Error("Stopped after "+restored+"/"+plan.count+" restores. "+e.message);}
  return {restored};
}
