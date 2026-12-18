const ROLES=["lead","quick","code","research","review","images"];

// Project notes and role memory in one place. Notes live in the user's Studio data folder; role memory lives in the project's team profiles.
export async function mountMemory({h,api,t,content,current,project,drawer}) {
  let [data,{profiles,legacyProfiles}]=await Promise.all([api("project-memory"),api("profiles")]);
  if(!current())return;
  const names={all:t("hub.memory.allAgents"),...Object.fromEntries(Object.entries(profiles).map(([id,p])=>[id,p.name]))};
  const legacy=h("section",{class:"memory-legacy",hidden:!legacyProfiles,"data-legacy":legacyProfiles?"present":"none"});
  // Old in-repo profiles are never applied by themselves: a cloned project could have planted them. Everything is shown as text.
  function drawLegacy(){
    const review=h("button",{type:"button","data-action":"review-legacy",onclick:async()=>{
      review.disabled=true;
      try{
        const old=await api("legacy-profiles");if(!current())return;
        const confirmBox=h("input",{type:"checkbox",name:"confirmLegacy"});
        const go=h("button",{type:"button",class:"primary","data-action":"import-legacy",disabled:true,onclick:async()=>{
          go.disabled=true;
          try{
            const next=await api("import-legacy-profiles",{confirmed:true,hash:old.hash});if(!current())return;
            profiles=next.profiles;for(const [id,p] of Object.entries(profiles))names[id]=p.name;
            legacy.replaceChildren(h("p",{class:"hub-note",role:"status"},t("hub.memory.legacy.done")));render();
          }catch(e){if(current()){go.disabled=!confirmBox.checked;notice.textContent=e.message}}
        }},t("hub.memory.legacy.import"));
        confirmBox.addEventListener("input",()=>{go.disabled=!confirmBox.checked||!writable()});
        legacy.replaceChildren(h("p",{class:"hub-note"},t("hub.memory.legacy.note")),h("p",{class:"hub-note bad"},t("hub.memory.legacy.warn")),
          h("pre",{class:"memory-legacy-text","data-role":"legacy-text"},old.text),
          h("label",{class:"memory-legacy-confirm"},confirmBox,t("hub.memory.legacy.confirm")),
          h("div",{class:"hub-row"},go,h("button",{type:"button",onclick:drawLegacy},t("hub.memory.legacy.hide"))));
      }catch(e){if(current()){review.disabled=false;notice.textContent=e.message}}
    }},t("hub.memory.legacy.review"));
    legacy.replaceChildren(h("p",{class:"hub-note"},t("hub.memory.legacy.note")),h("div",{class:"hub-row"},review));
  }
  if(legacyProfiles)drawLegacy();
  const scope=h("select",{name:"scope"},Object.entries(names).map(([value,name])=>h("option",{value},name)));
  const text=h("textarea",{rows:3,maxlength:600,name:"note",placeholder:t("hub.memory.placeholder")});
  const list=h("div",{class:"pref-list memory-groups"}),notice=h("small",{role:"status",class:"memory-status"});
  const waiting=h("p",{class:"hub-note memory-waiting",role:"status"},t("hub.projectLoading"));
  const button=(title,onclick,cls="",attrs={})=>h("button",{type:"button",class:cls,onclick,...attrs},title);
  const save=button(t("hub.memory.remember"),()=>change({action:"save",text:text.value,scope:scope.value,id:editing}),"primary",{"data-action":"save-note"});
  const cancel=button(t("hub.cancel"),()=>edit());
  let editing, pending=false;
  // Writes stay disabled until the project is known, so nothing is ever saved under an empty project.
  const writable=()=>!!project();
  const controls=()=>{
    const ok=writable()&&!pending;
    save.disabled=!ok;
    for(const b of content.querySelectorAll(".memory-write"))b.disabled=!ok;
    waiting.hidden=writable();
  };
  function edit(item){
    editing=item?.id; text.value=item?.text||""; scope.value=item?.scope||"all";
    save.textContent=item?t("hub.memory.saveChanges"):t("hub.memory.remember");
    cancel.hidden=!item;
    if(item)text.focus();
  }
  async function change(body){
    if(pending || !current() || !writable())return;
    if(body.action==="remove"&&!confirm(t("hub.memory.confirmForget")))return;
    pending=true;controls();
    try {
      data=await api("project-memory",{...body,revision:data.revision});
      if(!current())return;
      if(body.action==="save" || (editing && editing===body.id))edit();
      render();notice.textContent=t("hub.memory.saved");
    } catch(e){if(current())notice.textContent=e.message}
    finally{pending=false;if(current())controls()}
  }
  function noteCard(item){
    return h("div",{class:"memory-note","data-note-id":item.id,"data-enabled":String(!!item.enabled)},
      h("p",{class:"pref-text"},item.text),
      h("div",{class:"hub-row"},h("small",{},item.enabled?t("hub.memory.active"):t("hub.memory.paused")),
        button(t("hub.edit"),()=>edit(item),"memory-write",{"data-action":"edit-note"}),
        button(item.enabled?t("hub.memory.pause"):t("hub.memory.resume"),()=>change({action:"toggle",id:item.id}),"memory-write",{"data-action":"toggle-note"}),
        button(t("hub.memory.forget"),()=>change({action:"remove",id:item.id}),"memory-write danger",{"data-action":"forget-note"})));
  }
  function render(){
    const groups=["all",...ROLES.filter(r=>profiles[r])].map(id=>{
      const notes=data.items.filter(i=>i.scope===id),role=id==="all"?"":(profiles[id]?.memory||"");
      if(!notes.length&&!role)return null;
      return h("section",{class:"memory-group","data-scope":id},
        h("div",{class:"hub-row"},id!=="all"?h("img",{src:"/bots/"+id+".svg",width:30,alt:""}):null,h("strong",{},names[id])),
        role?h("div",{class:"memory-role"},h("small",{},t("hub.memory.roleMemory")),h("p",{class:"pref-text"},role),
          button(t("hub.memory.editRole"),()=>drawer("team"),"",{"data-action":"edit-role"})):null,
        notes.length?h("div",{class:"memory-notes"},h("small",{},t("hub.memory.projectNotes")),...notes.map(noteCard)):null);
    }).filter(Boolean);
    list.replaceChildren(...(groups.length?groups:[h("p",{class:"hub-note memory-empty"},t("hub.memory.empty"))]));
    controls();
  }
  content.append(h("p",{class:"hub-note"},t("hub.memory.intro")),
    h("section",{class:"memory-storage"},
      h("p",{class:"hub-note","data-storage":"notes"},t("hub.memory.storageNotes")),
      h("p",{class:"hub-note","data-storage":"role"},t("hub.memory.storageRole")),
      h("p",{class:"hub-note","data-storage":"personas"},t("hub.memory.storagePersonas"))),
    legacy,
    waiting,
    h("section",{class:"pref-list memory-form"},h("label",{},t("hub.memory.who"),scope),
      h("label",{},t("hub.memory.preference"),text),h("div",{class:"hub-row"},save,cancel,notice)),list);
  edit();render();
  // The project may still be loading when the hub opens; enable writes as soon as it is known.
  if(!writable()){
    const timer=setInterval(()=>{if(!current()||writable()){clearInterval(timer);if(current())controls();}},400);
  }
}

// What the last 14 days would have cost on one other model, at stored API prices. Part of the Usage screen.
export async function mountSavings({h,api,t:T,content,usage,state}) {
  const rates=await api("rates");
  const note=text=>h("p",{class:"hub-note"},text);
  const row=(...nodes)=>h("div",{class:"hub-row"},nodes);
  const card=(...nodes)=>h("section",{},nodes);
  const model=h("select",{},Object.keys(rates).map(k=>h("option",{value:k,selected:k==="codex:sol"},k)));
  const area=h("div",{class:"hub-stack"}),rows=usage.byModel.filter(r=>r.input+r.output+r.cached>0);
  const usd=v=>{
    const n=Number(v)||0;
    const rounded=Math.abs(n)<0.005?0:n;
    return (rounded<0?"-$":"$")+Math.abs(rounded).toFixed(2);
  };
  const tok=n=>h("span",{class:"hub-num"},T("shootout.tokensValue",{tokens:n.toLocaleString()}));
  const amt=v=>h("span",{class:"hub-num"},usd(v));
  content.append(h("label",{},T("hub.compare14DaysAgainst"),model),area,note(T("hub.estimatesUseStoredApi")));
  if(usage.byProfile.length)content.append(card(h("strong",{},T("hub.tokensByProfile")),
    usage.byProfile.map(r=>row(h("b",{},r.name),tok(r.total)))));
  const moved=state().jobs.filter(j=>j.movedFrom?.reason).slice(-5).reverse();
  if(moved.length)content.append(card(h("strong",{},T("hub.recentSwitches")),
    moved.map(j=>note(j.movedFrom.agent+" → "+j.agent+" · "+j.movedFrom.reason))));
  function calc(){
    const [a,b,c]=rates[model.value];
    const eligible=rows.filter(r=>r.cost>0||r.agent==="local"||r.agent==="free");
    const base=r=> (r.input*a+r.cached*b+r.output*c)/1e6;
    const ref=eligible.reduce((n,r)=>n+base(r),0),cost=eligible.reduce((n,r)=>n+r.cost,0);
    area.replaceChildren(note(T("hub.inputCachedOutput")+" · $"+[a,b,c].join(" / $")),
      eligible.length?card(row(h("b",{},T("hub.recordedEquivalent")),amt(cost)),row(h("b",{},model.value),amt(ref)),
        row(h("strong",{},T("hub.estimatedDifference")),amt(ref-cost))):note(T("hub.noComparableUsageYet")),
      ...rows.map(r=>card(row(h("b",{},r.agent+" · "+r.model),tok(r.total)),
        note(eligible.includes(r)?usd(r.cost)+" → "+usd(base(r)):T("hub.noPrice")))));
  }
  model.onchange=calc;calc();
}
