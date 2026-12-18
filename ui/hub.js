import { mountMission, mountRoom } from "./mission.js";
import { mountIntelligence } from "./intelligence.js";
import { mountArena } from "./arena.js";
import { mountBackground } from "./background.js";
import { mountLocalRoom } from "./local-room.js";
import { openWorkflows } from "./workflows.js";
import { t } from "./i18n.js";
// Activity: what is happening and what waits for the user. Everything that is set once lives in Settings instead.
export function createHub({h,api,openChat,state,language,drawer,insert,job,jobAction,sendToLead,activeChat,notices,connected=()=>true}) {
  const T = (key,vars)=>t(key,vars,language());
  const button = (title,handler,cls="")=>h("button",{type:"button",class:cls,onclick:handler},title);
  const note = text=>h("p",{class:"hub-note"},text);
  const row = (...nodes)=>h("div",{class:"hub-row"},nodes);
  const input = (placeholder,value="",type="text")=>h("input",{type,value,placeholder,autocomplete:"off"});
  const card = (...nodes)=>h("section",{},nodes);
  const tabs = ["mission","room","intelligence","board","background","arena","local"];
  const groups = [
    {key:"activity",tabs:["mission","room","intelligence"]},
    {key:"board",tabs:["board"]},
    {key:"background",tabs:["background"]},
    {key:"arena",tabs:["arena"]},
    {key:"local",tabs:["local"]},
  ];
  // The local team is listed once a local model is connected; the command palette opens it either way.
  const shownGroups = tab=>groups.filter(g=>g.key!=="local"||tab==="local"||connected("local"));
  // Secondary actions of a card sit behind one "…" so every card shows a single action.
  function more(label,items) {
    const list=items.filter(Boolean);
    if(!list.length) return null;
    const box=h("details",{class:"hub-more"},h("summary",{"aria-label":T("hub.more")+": "+label,title:T("hub.more")},"…"),h("div",{class:"hub-menu"},list));
    const outside=e=>{if(!box.contains(e.target)||!box.isConnected)box.open=false};
    box.addEventListener("toggle",()=>document[box.open?"addEventListener":"removeEventListener"]("pointerdown",outside));
    box.addEventListener("click",e=>{if(e.target.closest(".hub-menu button"))box.open=false});
    box.addEventListener("keydown",e=>{if(e.key==="Escape"&&box.open){e.preventDefault();e.stopPropagation();box.open=false;box.firstChild.focus()}});
    return box;
  }
  const groupFor = key=>groups.find(g=>g.tabs.includes(key)) || groups[0];
  const groupName = key=>T("hub.group."+key);
  const segName = key=>T("hub.seg."+key);
  const icons={
    mission:"M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v5H3zM14 15h7v5h-7z",
    room:"M3 4h17v12H9l-6 5zM7 8h9M7 12h6",
    local:"M3 4h18v13H3zM12 17v4m-5 0h10M7 9l2 2-2 2m5 0h4",
    board:"M4 4h16v16H4zM9 4v16M15 4v16",
    arena:"M4 19L19 4m-5 0h5v5M5 4l5 5m4 5 5 5m-5 0h5v-5",
    background:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v6l4 2"
  };
  function svgIcon(dPath){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
    const path=document.createElementNS(svg.namespaceURI,"path");path.setAttribute("d",dPath);svg.append(path);return svg;
  }
  const tabIcon = key=>svgIcon(icons[key]);
  const closeIcon = ()=>svgIcon("M6 6l12 12M18 6L6 18");
  const panels={intelligence:ctx=>mountIntelligence({...ctx,language}),mission:mountMission,room:mountRoom,arena:mountArena,background:mountBackground};
  let modal, headerEl, pageEl, titleText, segWrap, closeBtn, content, status, generation=0, currentGroupKey=null, renderedLang=null;
  function buildDialog(tab) {
    const d=h("dialog",{class:"tw-hub","aria-label":T("hub.group.activity"),onkeydown:e=>e.stopPropagation()});
    headerEl=h("header",{},
      shownGroups(tab).map(g=>h("button",{type:"button","data-group":g.key,"data-tab":g.tabs[0],onclick:()=>open(g.tabs[0])},
        tabIcon(g.tabs[0]),h("span",{class:"hub-nav-label"},groupName(g.key)))));
    titleText=h("h2",{class:"hub-heading"});
    segWrap=h("div",{class:"hub-seg",role:"tablist",hidden:true});
    closeBtn=h("button",{type:"button",class:"hub-x","aria-label":T("hub.close"),onclick:()=>d.close()},closeIcon());
    status=h("div",{class:"hub-status",role:"status"});
    content=h("div",{class:"hub-body"});
    pageEl=h("div",{class:"hub-page"},
      h("div",{class:"hub-title"},titleText,segWrap,closeBtn),
      status,content);
    d.append(headerEl,pageEl);
    d.onclose=()=>{
      if(d===modal) {
        generation++;
        modal=null;
        currentGroupKey=null;
      }
      d.remove();
    };
    document.body.append(d);
    d.showModal();
    renderedLang=language();
    return d;
  }
  function syncNavLabels() {
    renderedLang=language();
    for(const g of groups) {
      const labelEl=headerEl.querySelector(`button[data-group="${g.key}"] .hub-nav-label`);
      if(labelEl) labelEl.textContent=groupName(g.key);
    }
    closeBtn.setAttribute("aria-label",T("hub.close"));
    currentGroupKey=null;
  }
  function renderSegments(group, tab) {
    if(group.tabs.length<=1) {
      segWrap.hidden=true;
      segWrap.replaceChildren();
      currentGroupKey=group.key;
      return null;
    }
    segWrap.hidden=false;
    segWrap.setAttribute("aria-label",groupName(group.key));
    if(currentGroupKey!==group.key || !segWrap.childElementCount) {
      currentGroupKey=group.key;
      segWrap.replaceChildren(...group.tabs.map((k,idx)=>h("button",{
        type:"button",
        role:"tab",
        "data-tab":k,
        "aria-selected":String(k===tab),
        tabindex:k===tab?"0":"-1",
        class:k===tab?"active":"",
        onclick:()=>open(k),
        onkeydown:e=>{
          const count=group.tabs.length;
          let next=-1;
          if(e.key==="ArrowRight") next=(idx+1)%count;
          else if(e.key==="ArrowLeft") next=(idx-1+count)%count;
          else if(e.key==="Home") next=0;
          else if(e.key==="End") next=count-1;
          if(next<0) return;
          e.preventDefault();
          const targetTab=group.tabs[next];
          open(targetTab);
          segWrap.querySelector(`[data-tab="${targetTab}"]`)?.focus({preventScroll:true});
        },
      },segName(k))));
    } else {
      for(const btn of segWrap.querySelectorAll('[role="tab"]')) {
        const on=btn.dataset.tab===tab;
        btn.classList.toggle("active",on);
        btn.setAttribute("aria-selected",String(on));
        btn.tabIndex=on?0:-1;
      }
    }
    return segWrap.querySelector(`[data-tab="${tab}"]`);
  }
  function open(tab="mission") {
    const key=tabs.includes(tab)?tab:"mission";
    const group=groupFor(key);
    document.body.classList.remove("side-open");
    const wasOpen=!!(modal && modal.open);
    const activeBefore=document.activeElement;
    const focusInSeg=wasOpen && segWrap.contains(activeBefore);
    const focusInNav=wasOpen && headerEl.contains(activeBefore);
    const focusInContent=wasOpen && content.contains(activeBefore);
    const d=wasOpen ? modal : (modal=buildDialog(key));
    if(wasOpen && renderedLang!==language()) syncNavLabels();
    d.dataset.tab=key;
    for(const btn of headerEl.querySelectorAll("button[data-group]")) {
      const on=btn.dataset.group===group.key;
      btn.classList.toggle("active",on);
      if(on) btn.setAttribute("aria-current","page");
      else btn.removeAttribute("aria-current");
    }
    titleText.textContent=groupName(group.key);
    const activeSeg=renderSegments(group,key);
    const activeNav=headerEl.querySelector(`button[data-group="${group.key}"]`);
    status.textContent="";
    content.replaceChildren();
    pageEl.scrollTop=0;
    const seq=++generation;
    const current=()=>seq===generation && d.open;
    if(!wasOpen) (activeNav || activeSeg)?.focus({preventScroll:true});
    else if(focusInSeg) activeSeg?.focus({preventScroll:true});
    else if(focusInNav) activeNav?.focus({preventScroll:true});
    else if(focusInContent) (activeSeg || activeNav)?.focus({preventScroll:true});
    if(innerWidth<=700) activeNav?.scrollIntoView({inline:"center",block:"nearest"});
    // The project is read at call time: the hub may open before the first state refresh has finished.
    const project=()=>state().repo||"";
    const scoped=path=>path.startsWith("background-");
    const launchWorkflows=()=>{
      const repo=project();
      if(!repo) return;
      d.close();
      openWorkflows({
        project:repo,
        language,
        insert,
        getHead:async()=>(await api("head")).head,
        run:async(message,{usage=false}={})=>{
          const created=await api("scheduled-plan",{message,project:repo,usage});
          if(!created.id) return {status:"skipped"};
          while(project()===repo) {
            await new Promise(resolve=>setTimeout(resolve,2500));
            const item=(state().chats||[]).find(c=>c.id===created.id);
            if(!item) {
              const snap=await api("state");
              if(!(snap.chats||[]).some(c=>c.id===created.id)) return {status:"failed"};
            } else if(item.status!=="running") return {status:item.status==="idle"?"completed":"failed"};
          }
          return {status:"failed"};
        },
      });
    };
    const context={h,t:T,current,content,openTab:open,state,project,notices,more,
      api:(path,body)=>{
        if(body && scoped(path)) {
          if(!project()) return Promise.reject(new Error(T("hub.projectLoading")));
          return api(path,{...body,project:project()});
        }
        return api(path,body);
      },
      openChat:id=>{d.close();openChat(id)},job:id=>{d.close();job(id)},
      jobAction:(what,id)=>jobAction(what,id),sendToLead:(text,id)=>sendToLead(text,id,{beforeAsk:()=>d.close()}),activeChat,
      openWorkflows:launchWorkflows,
      drawer:go,insert:text=>{d.close();insert(text)}};
    Promise.resolve().then(()=>panels[key]?panels[key](context):({board,local:room})[key](current))
      .catch(e=>{if(current())status.textContent=e.message});
    return d;
  }
  function room(current) {
    const roomApi = async (path, body) => {
      const result = await api(path, body);
      return path.startsWith("local-room") ? result.room : result;
    };
    return mountLocalRoom({h, api:roomApi, t:T, content, current, insert:text=>{modal?.close();insert(text);}});
  }
  function go(kind,id) {modal?.close();drawer(kind,id);}
  function board(current) {
    const s=state(),key="tw.todo.v1:"+s.repo,ready=!!s.repo;
    let todo=[];
    try{if(ready)todo=JSON.parse(localStorage.getItem(key)||"[]").filter(x=>typeof x==="string")}catch{}
    const title=input(T("hub.addATask"));
    title.maxLength=4000;
    const save=()=>{try{localStorage.setItem(key,JSON.stringify(todo));return true}catch{status.textContent=T("hub.storageUnavailable");return false}};
    const add=()=>{if(!ready||!title.value.trim())return;todo.unshift(title.value.trim());if(save()){title.value="";draw()}};
    title.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing)add()};
    const grid=h("div",{class:"hub-grid"});
    const addButton=button(T("hub.add"),add,"primary");
    title.disabled=addButton.disabled=!ready;
    content.append(row(title,addButton),...(ready?[]:[note(T("hub.projectLoading"))]),grid);
    function draw(){
      const jobs=state().jobs.slice().reverse();
      const lanes=[todo,[],[],[]];
      for (const j of jobs) {
        if(j.status==="running"||j.test?.status==="running") lanes[1].push(j);
        else if(j.status==="failed"||j.status==="done"&&(j.write&&j.files?.length||j.test?.status==="fail")) lanes[2].push(j);
        else if(["done","merged"].includes(j.status)) lanes[3].push(j);
      }
      const names=[T("hub.toDo"),T("hub.running"),T("hub.needsAttention"),T("hub.done")];
      grid.replaceChildren(...lanes.map((items,i)=>h("div",{},h("h4",{},names[i]+" · "+items.length),
        items.map((item,n)=>i===0?card(h("p",{},item),row(
          button(T("hub.draft"),()=>{modal?.close();insert(item)}),
          more(item,[button(T("hub.remove"),()=>{todo.splice(n,1);if(save())draw()},"danger")]))):
          h("button",{type:"button",class:"hub-ticket",onclick:()=>{modal?.close();job(item.id)}},
            h("b",{},item.title||item.id),h("small",{},item.profileName||item.agent," · ",item.model||""),
            item.status==="failed"||item.test?.status==="fail"?h("small",{class:"bad"},T("hub.failed")):null)))));
    }
    draw();
    let previous=JSON.stringify(s.jobs.map(j=>[j.id,j.status,j.test?.status]));
    const timer=setInterval(()=>{
      if(!current()){clearInterval(timer);return}
      const next=JSON.stringify(state().jobs.map(j=>[j.id,j.status,j.test?.status]));
      if(previous!==next){previous=next;draw()}
    },1500);
  }
  return open;
}
