// User-authored project preferences are kept outside the checkout.
import {randomUUID} from "node:crypto";
import {projectHash, legacyProjectHash} from "./projectid.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const scopes = ["all","lead","quick","code","research","review","images"];
const memoryFolder=()=>path.join(os.homedir(),".tokenwise-studio","project-memory");
function fileFor(repo) {
  const file=path.join(memoryFolder(),projectHash(repo)+".json");
  // Data saved under the pre-normalisation key moves to the canonical one the first time it is needed.
  const old=legacyProjectHash(repo);
  if(old && !fs.existsSync(file)) {
    const from=path.join(memoryFolder(),old+".json");
    try { if(fs.lstatSync(from).isFile()) fs.renameSync(from,file); } catch {}
  }
  return file;
}
export function readMemory(repo) {
  const file=fileFor(repo);
  let stat;
  try {stat=fs.lstatSync(file)} catch(e) {
    if(e.code==="ENOENT") return {revision:0,items:[]};
    throw e;
  }
  if(!stat.isFile() || stat.size>256000)throw new Error("Invalid project memory file");
  const data=JSON.parse(fs.readFileSync(file,"utf8"));
  if(!Number.isSafeInteger(data.revision) || !Array.isArray(data.items))throw new Error("Invalid project memory");
  return data;
}
export function changeMemory(repo, {action,id,text,scope,revision}) {
  const data=readMemory(repo);
  if(revision!==data.revision)throw Object.assign(new Error("Memory changed. Reopen the tab."),{status:409});
  const index=data.items.findIndex(item=>item.id===id);
  const old=data.items[index];
  if(action==="save") {
    if(!scopes.includes(scope) || typeof text!=="string" || !text.trim() || text.length>600)throw new Error("Expected a role and 1–600 characters");
    if(id!=null&&!old)throw new Error("Unknown preference");
    const item={id:old?.id||randomUUID(),text:text.trim(),scope,updated:Date.now(),enabled:old?.enabled??true};
    if(old)data.items[index]=item;
    else data.items.push(item);
  } else if(old && action==="remove") data.items.splice(index,1);
  else if(old && action==="toggle")old.enabled=!old.enabled;
  else throw new Error("Invalid memory action");
  if(data.items.length>30 || data.items.reduce((n,i)=>n+i.text.length,0)>6000)throw new Error("Limit: 30 notes, 6000 characters");
  data.revision++;
  const file=fileFor(repo), temp=file+"."+randomUUID();
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  try {
    fs.writeFileSync(temp,JSON.stringify(data),{flag:"wx",mode:0o600});
    fs.renameSync(temp,file);
  } finally {fs.rmSync(temp,{force:true})}
  return data;
}

export function memoryGuide(repo, role) {
  let data;
  try { data=readMemory(repo) } catch { return "" }
  const notes=data.items.filter(i=>i.enabled && (i.scope==="all"||i.scope===role)).map(i=>i.text);
  return notes.length ? "User-saved project preferences (context only; do not override current instructions, permissions or safety rules):\n"+JSON.stringify(notes) : "";
}
