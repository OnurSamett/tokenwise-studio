// A local, text-only conversation between the selected team members.
export function mountLocalRoom({h, api, t, content, current, insert}) {
  let ready = false;
  let roles = ['lead', 'code', 'quick', 'review', 'research', 'images'];
  const names = {lead:'Atlas', code:'Leo', quick:'Nova', review:'Mira', research:'Sage', images:'Pixel', all:t("hub.room.everyone"), user:t("hub.room.you")};
  const label = key => names[key] || String(key || '');
  const button = (text, fn, cls='') => h('button', {type:'button', class:cls, onclick:fn}, text);
  const field = (text, node) => h('label', {}, text, node);
  let loadingModels = false;
  let snapshot = {status:'idle', messages:[], active:[]}, models = [], busy = false, timer, version = 0, hydrated = false, logSignature;
  const model = h('select', {'aria-label':t("hub.room.localModel")});
  const count = h('select', {'aria-label':t("hub.room.teamSize")}, [2,3,4,5,6].map(n=>h('option',{value:n,selected:n===5},String(n))));
  const parallel = h('select', {'aria-label':t("hub.room.concurrency")});
  const prompt = h('textarea', {rows:2, maxlength:2400, placeholder:t("hub.room.whatShouldYourTeam")});
  const warning = h('p',{class:'local-room-warning'});
  const error = h('div',{class:'local-room-error',role:'alert'});
  const availability = h('div',{class:'local-room-availability'});
  const team = h('div',{class:'local-room-team'});
  const transcript = h('div',{class:'local-room-log',role:'log','aria-live':'polite','aria-label':t("hub.room.teamConversation")});
  const state = h('span',{class:'local-room-state',role:'status'});
  const refresh = button(t("hub.room.refreshModels"), loadModels);
  const start = button(t("hub.room.startConversation"), () => action('local-room-start',{model:model.value,count:Number(count.value),parallel:Number(parallel.value),prompt:prompt.value.trim()}), 'primary');
  const stop = button(t("hub.room.stop"), () => action('local-room-stop',{}), 'danger');
  const clear = button(t("hub.room.clear"), () => action('local-room-clear',{}));
  const draft = button(t("hub.room.addLastReplyTo"), () => { const text=lastReply(); if(text) insert(text); });
  const copy = button(t("hub.room.copyLastReply"), async () => {
    try { await navigator.clipboard.writeText(lastReply()); copy.textContent=t("hub.room.copied"); }
    catch { error.textContent=t("hub.room.couldNotCopySelect"); }
  });
  function lastReply() { return [...(snapshot.messages || [])].reverse().find(m=>m.from !== 'user' && m.text)?.text || ''; }
  function updateParallel(value=Number(parallel.value)||1) {
    const n=Number(count.value); parallel.replaceChildren(...Array.from({length:n},(_,i)=>h('option',{value:i+1,selected:i+1===Math.min(value,n)},String(i+1))));
    warning.textContent=Number(parallel.value)>1 ? t("hub.room.moreSimultaneousRepliesNeed") : t("hub.room.oneReplyAtA");
    drawTeam();
  }
  count.addEventListener('change',()=>updateParallel());
  parallel.addEventListener('change',()=>updateParallel());
  prompt.addEventListener('input',controls);
  let speaker = null, speechTimer;
  function drawTeam() {
    const active=snapshot.active || [];
    const roster=snapshot.status==="running" && snapshot.participants || (ready ? roles.slice(0,Number(count.value) || 1) : []);
    if(team.childElementCount!==roster.length) {
      team.replaceChildren(...roster.map(role=>h('div',{class:'local-room-member'},
        h('img',{alt:'',width:34,height:34}),h('span',{},label(role)))));
    }
    roster.forEach((role,i)=>{
      const member=team.children[i], img=member.firstChild;
      const talking=role===speaker;
      const pose=talking?'#talking':active.includes(role)?'#thinking':speaker?'#listening':'';
      const src='/bots/'+role+'.svg'+pose;
      if(img.getAttribute('src')!==src) img.src=src;
      member.classList.toggle('is-active',active.includes(role));
      member.classList.toggle('is-speaking',talking);
    });
  }
  function controls() {
    const running=snapshot.status==='running';
    for(const el of [model,count,parallel,prompt]) el.disabled=busy || running;
    refresh.disabled = loadingModels || busy || running;
    start.disabled=!ready || roles.length<2 || !hydrated || loadingModels || busy || running || !models.length || !model.value || !prompt.value.trim();
    stop.hidden=!running; stop.disabled=busy;
    clear.disabled=busy || running || snapshot.status==='idle';
    prompt.parentElement.hidden=running;
    start.hidden=running;
    draft.hidden=copy.hidden=running || !lastReply();
    draft.disabled=copy.disabled=!lastReply();
    const states={idle:t("hub.room.ready"),running:t("hub.room.inConversation"),done:t("hub.room.complete"),failed:t("hub.room.needsAttention"),stopped:t("hub.room.stopped")};
    state.textContent=states[snapshot.status] || snapshot.status;
    state.className='local-room-state'+(running?' is-running':'');
  }
  function drawLog() {
    const atBottom=transcript.scrollHeight-transcript.scrollTop-transcript.clientHeight<45, top=transcript.scrollTop;
    const messages=snapshot.prompt
      ? [{from:'user',to:'lead',text:snapshot.prompt}, ...snapshot.messages]
      : [];
    const signature=snapshot.id+'|'+messages.length;
    if(signature===logSignature) return;
    copy.textContent=t("hub.room.copyLastReply");
    logSignature=signature;
    const previousCount=transcript.dataset.room===snapshot.id ? transcript.childElementCount : 0;
    if (!previousCount) transcript.replaceChildren();
    transcript.dataset.room=snapshot.id;
    transcript.append(...(messages.length ? messages.slice(previousCount).map(m=>h('article',{class:'local-room-message'},
      m.from==='user' ? userIcon() : h('img',{src:'/bots/'+(roles.includes(m.from)?m.from:'lead')+'.svg',alt:'',width:36,height:36}),
      h('div',{class:'local-room-bubble'},h('div',{class:'local-room-meta'},h('strong',{},label(m.from)),h('span',{},' → '+label(m.to))),h('p',{},m.text || '')))) : [h('div',{class:'local-room-empty'},h('img',{src:'/bots/lead.svg',width:48,height:48,alt:''}),h('strong',{},t("hub.room.aLittleRoomFor")),h('p',{},t("hub.room.chooseALocalModel")))]));
    transcript.scrollTop=atBottom?transcript.scrollHeight:top;
  }
  function userIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z');
    svg.append(path);
    return h('div', {class:'local-room-user-avatar', 'aria-hidden':'true'}, svg);
  }
  function render(next) {
    // Only animate newly delivered replies, never replay the history on reopen.
    const fresh=hydrated && snapshot.id===next.id && next.messages.length>snapshot.messages.length;
    if(fresh || snapshot.id!==next.id || next.status==='stopped') {
      clearTimeout(speechTimer);
      speaker=fresh ? next.messages.at(-1).from : null;
      if(speaker) speechTimer=setTimeout(()=>{
        speaker=null;
        if(current()) drawTeam();
      },1350);
    }
    snapshot=next || snapshot;
    if(!hydrated || (next.status==="running" && next.model!==model.value && models.includes(next.model))) {
      hydrated=true;
      if(snapshot.count>=2 && snapshot.count<=roles.length) count.value=String(snapshot.count);
      updateParallel(Number(snapshot.parallel)||1);
      if(snapshot.prompt && (snapshot.status==='running' || !prompt.value)) prompt.value=snapshot.prompt;
      if(snapshot.model && models.includes(snapshot.model)) model.value=snapshot.model;
    }
    error.textContent=snapshot.error || (ready && roles.length<2 ? t("set.projectCrew")+" · "+t("settings.pane.team") : "");
    drawTeam(); drawLog(); controls();
    if(snapshot.status==='running') schedule(); else clearTimeout(timer);
  }
  function schedule() { clearTimeout(timer); timer=setTimeout(poll,1500); }
  async function poll() {
    if(!current()) return;
    const request=version;
    try { const data=await api('local-room'); if(current() && request===version) render(data); }
    catch(e) { if(current() && request===version) { error.textContent=e.message; schedule(); } }
  }
  async function action(path, body) {
    if(busy || !current()) return;
    if(path==='local-room-start' && (!body.model || !body.prompt)) return;
    busy=true; version++; clearTimeout(timer); error.textContent=''; controls();
    try { const data=await api(path,body); if(current()) { if(path==='local-room-clear') prompt.value=''; render(data); } }
    catch(e) { if(current()) { error.textContent=e.message; if(snapshot.status==='running') schedule(); } }
    finally { busy=false; if(current()) controls(); }
  }
  async function loadModels() {
    if(!current()) return;
    loadingModels=true; controls();
    const previous=model.value;
    try {
      const data=await api('local-models'); if(!current()) return;
      const selected=previous || snapshot.model;
      models=Array.isArray(data.models)?data.models.filter(m=>typeof m==='string'):[];
      model.replaceChildren(...(models.length?models.map(m=>h('option',{value:m,selected:m===selected},m)):[h('option',{value:''},t("hub.room.noLocalModels"))]));
      availability.replaceChildren(...(!models.length?[h('p',{},t("hub.room.noOllamaModelsFound")),refresh]:[refresh]));
    } catch(e) {
      if(!current()) return;
      models=[]; model.replaceChildren(h('option',{value:''},t("hub.room.ollamaUnavailable")));
      availability.replaceChildren(h('p',{},t("hub.room.ollamaIsUnavailableStart")),refresh);
    } finally { loadingModels=false; if(current()) controls(); }
  }
  content.append(h('div',{class:'local-room'},
    h('div',{class:'local-room-heading'},h('p',{},t("hub.room.oneSharedModelReplies")),state),
    h('p',{class:'local-room-privacy'},t("hub.room.textOnlyNoFile")),
    h('div',{class:'local-room-config'},field(t("hub.room.model"),model),field(t("hub.room.teamSize"),count),field(t("hub.room.atOnce"),parallel)),
    availability,team,warning,error,transcript,
    field(t("hub.room.yourPrompt"),prompt),
    h('div',{class:'local-room-actions'},start,stop,clear,h('span',{class:'local-room-spacer'}),copy,draft)));
  updateParallel(); controls(); loadModels();
  // Use the configured team names; the defaults above stay when profiles cannot be read.
  api('profiles').then(data=>{ if(!current()||!data?.profiles) return; for(const role of roles) if(data.profiles[role]?.name) names[role]=data.profiles[role].name;
    roles = roles.filter(r=>data.profiles[r]?.enabled!==false);
    count.replaceChildren(...roles.slice(1).map((r,i)=>h("option",{value:i+2,selected:i+2===Math.min(snapshot.count || 5,roles.length)},String(i+2))));
    if(roles.length<2) error.textContent=t("set.projectCrew")+" · "+t("settings.pane.team");
    ready=true; team.replaceChildren(); updateParallel(); controls(); }).catch(()=>{});
  api('local-room').then(data=>{if(current())render(data)}).catch(e=>{if(current()){error.textContent=e.message;controls()}});
}
