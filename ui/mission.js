const ROLES = ['lead','code','quick','review','research','images'];
const DEFAULT_NAMES = {lead:'Atlas',code:'Leo',quick:'Nova',review:'Mira',research:'Sage',images:'Pixel'};
const roleOf = j => ROLES.includes(j?.profileRole) ? j.profileRole : ROLES.includes(j?.role) ? j.role : 'code';
const avatar = (h, role, active=false) => h('img',{src:'/bots/'+(ROLES.includes(role)?role:'lead')+'.svg'+(active?'#thinking':''),alt:'',width:38,height:38});
const btn = (h, text, fn, cls='', attrs={}) => h('button',{type:'button',class:cls,onclick:fn,...attrs},text);
const date = s => s ? new Date(s).toLocaleString(document.documentElement.lang||undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '';
const byTime = (a,b) => String(b.time || '').localeCompare(String(a.time || ''));
const tokenCount = j => (Number(j?.tokens?.input)||0)+(Number(j?.tokens?.output)||0);

// Role names come from the user's team profiles, so a renamed lead is never shown as "Atlas".
async function loadNames(api) {
  try {
    const {profiles} = await api('profiles');
    return Object.fromEntries(ROLES.map(r => [r, profiles?.[r]?.name || DEFAULT_NAMES[r]]));
  } catch { return {...DEFAULT_NAMES}; }
}
export function statusName(t, status) {
  if (!status) return t('hub.mission.ready');
  const key = 'state.' + status;
  const label = t(key);
  return label === key ? status : label;
}
// Which quick actions a task offers, based on state the server already exposes.
export function taskActions(j) {
  const actions = [];
  if (j.status === 'running') actions.push('stop');
  else if (j.status === 'done' && j.write && j.files?.length) actions.push('apply', 'discard');
  else if (j.status === 'merged' && j.applySnapshot) actions.push('undo');
  if (['failed','discarded','undone'].includes(j.status) && j.role !== 'playtest' && j.task) actions.push('retry');
  return actions;
}

function watch({api,current,state}, draw) {
  let timer, signature, stopped = false;
  async function refresh() {
    clearTimeout(timer);
    if(stopped || !current()) return;
    try {
      const data=await api('state'); if(stopped || !current()) return;
      const next=JSON.stringify([data.chats,data.jobs]);
      if(next!==signature) {signature=next;draw(data);}
    } catch { if(stopped || !current()) return; }
    if(!stopped && current()) timer=setTimeout(refresh,2500);
  }
  const initial=state() || {}; signature=JSON.stringify([initial.chats,initial.jobs]); draw(initial);
  timer=setTimeout(refresh,500);
  return {refresh, stop:() => {stopped=true;clearTimeout(timer);}};
}

// A chat stays in view while it runs, has changes to review or a failed worker; the rest is history.
export const needsView = (chat, jobs) => chat?.status==='running' || jobs.some(j=>j.status==='running' || j.status==='failed' || taskActions(j)[0]==='apply');

export function mountMission({h,api,t,content,current,job,openChat,insert,jobAction,state,notices,more}) {
  const root=h('div',{class:'mission','data-panel':'mission'}), news=h('div',{class:'mission-news'}), map=h('div',{class:'mission-map'});
  const notice=h('p',{class:'hub-note mission-notice',role:'status'});
  let names={...DEFAULT_NAMES}, last=state() || {}, watcher, earlier=false;
  const seen=new Set((last.notices?.items || []).filter(n=>!n.read).map(n=>n.at+n.title)); // keep their "new" mark while this view is open
  const busy=new Set();
  const nameOf = j => j?.profileName || names[roleOf(j)];
  root.append(notice,news,map);
  content.append(root);

  // Notifications: what is new stays open, the rest folds away. Opening Activity marks them read.
  function drawNews() {
    const items=(last.notices?.items || []).map(n=>({...n,read:n.read && !seen.has(n.at+n.title)})), fresh=items.filter(n=>!n.read), old=items.filter(n=>n.read);
    const line=n=>{
      const kept=n.status && n.status!=='sent' ? ' · '+t('bell.status.'+n.status) : '';
      return h('div',{class:'news-item'+(n.read?'':' unread'),title:n.subtitle||null},h('span',{class:'news-dot','aria-hidden':'true'}),
        h('div',{},h('strong',{},n.title),n.message?h('span',{},n.message):null),h('time',{},date(n.at)+kept));
    };
    news.replaceChildren(...fresh.map(line),...(old.length?[h('details',{},h('summary',{},t('bell.earlier',{n:old.length})),old.map(line))]:[]));
  }

  async function run(key, work, done) {
    if(busy.has(key)) return;
    busy.add(key); notice.textContent=''; draw(last);
    try { await work(); if(current()) notice.textContent=done||''; }
    catch(e) { if(current()) notice.textContent=e.message; }
    finally { busy.delete(key); if(current()) {draw(last); watcher?.refresh();} }
  }
  function actionButtons(j) {
    const id=j.id, off=busy.has(id);
    const make=(name,label,fn)=>btn(h,label,fn,'mission-action',{'data-action':name,disabled:off||null});
    const handlers={
      stop:()=>make('stop',t('hub.mission.stop'),()=>{
        if(confirm(t('hub.mission.confirmStop'))) run(id,()=>jobAction('discard',id),t('hub.mission.stopped'));
      }),
      apply:()=>make('apply',t('hub.mission.apply'),()=>{
        if(confirm(t('hub.mission.confirmApply',{n:j.files.length}))) run(id,()=>jobAction('merge',id),t('hub.mission.applied'));
      }),
      discard:()=>make('discard',t('hub.mission.discard'),()=>{
        if(confirm(t('hub.mission.confirmDiscard'))) run(id,()=>jobAction('discard',id),t('hub.mission.discarded'));
      }),
      undo:()=>make('undo',t('hub.mission.undo'),()=>run(id,()=>jobAction('undo',id),t('hub.mission.undoneText'))),
      retry:()=>make('retry',t('hub.mission.retry'),()=>{
        if(!confirm(t('hub.mission.confirmRetry'))) return;
        run(id,()=>api('delegate',{task:j.task,write:!!j.write,title:j.title,agent:j.agent,model:j.model,effort:j.effort,singleModel:true,...(j.role?{role:j.role}:{})}),t('hub.mission.retried'));
      }),
    };
    return taskActions(j).map(name=>handlers[name]());
  }
  function workerCard(j) {
    const live=j.status==='running', title=j.title||j.task||t('hub.mission.task'), [first,...rest]=actionButtons(j);
    const bad=j.status==='failed'||j.test?.status==='fail';
    return h('div',{class:'mission-task','data-job-id':j.id,'data-status':j.status},
      h('button',{type:'button',class:'mission-worker','data-action':'open',onclick:()=>job(j.id),'aria-label':t('hub.mission.open')+': '+title},
        avatar(h,roleOf(j),live),
        h('span',{class:'mission-worker-body'},h('strong',{},title),h('span',{},nameOf(j))),
        h('span',{class:'mission-badge'+(live?' is-live':bad?' bad':'')},j.test?.status==='fail'?t('hub.arena.testsFailed'):first?.dataset.action==='apply'?t('hub.mission.toReview'):statusName(t,j.status))),
      first||null,rest.length?more(title,rest):null);
  }
  function group(chat, workers) {
    const live=chat?.status==='running', name=chat?.turns?.at(-1)?.leadName||names.lead;
    const head=[avatar(h,'lead',live),h('span',{class:'mission-worker-body'},h('strong',{},chat?.title || t('hub.mission.independent')),live?h('span',{},t('hub.mission.leadWorking',{name})):null)];
    return h('section',{class:'mission-group','data-chat-id':chat?.id||null},
      h('div',{class:'mission-group-head'},
        chat?h('button',{type:'button',class:'mission-worker','data-action':'open-chat',onclick:()=>openChat(chat.id),'aria-label':t('hub.mission.openChat')+': '+(chat.title||'')},head):head,
        live?btn(h,t('hub.mission.stop'),()=>{
          if(confirm(t('hub.mission.confirmStopLead',{name}))) run('chat:'+chat.id,()=>api('stop/'+chat.id,{}),t('hub.mission.stopped'));
        },'mission-action',{'data-action':'stop-chat','aria-label':t('hub.mission.stopLead',{name}),disabled:busy.has('chat:'+chat.id)||null}):null),
      workers.length?h('div',{class:'mission-workers'},workers.slice().sort((a,b)=>String(b.created||'').localeCompare(String(a.created||''))).map(workerCard)):null);
  }
  function draw(data) {
    last=data; drawNews();
    const chats=data.chats || [], jobs=data.jobs || [];
    const ordered=[...chats].sort((a,b)=>String(b.turns?.at(-1)?.started || b.created || '').localeCompare(String(a.turns?.at(-1)?.started || a.created || '')));
    const unassigned=jobs.filter(j=>!j.parent || !chats.some(c=>c.id===j.parent));
    const groups=ordered.map(c=>({chat:c,jobs:jobs.filter(j=>j.parent===c.id)})).filter(g=>g.jobs.length || g.chat.turns?.length);
    if(unassigned.length) groups.push({chat:null,jobs:unassigned});
    const open=groups.filter(g=>needsView(g.chat,g.jobs)), rest=groups.filter(g=>!open.includes(g)), box=g=>group(g.chat,g.jobs);
    if(!groups.length) return map.replaceChildren(h('div',{class:'mission-empty'},h('img',{src:'/bots/lead.svg',width:48,height:48,alt:''}),h('strong',{},t('hub.mission.emptyTitle')),h('p',{},t('hub.mission.emptyBody')),btn(h,t('hub.mission.draft'),()=>insert(''),'primary',{'data-action':'draft'})));
    const history=rest.length?h('details',{class:'mission-earlier',open:earlier||null,ontoggle:e=>{earlier=e.currentTarget.open}},h('summary',{},t('hub.mission.earlier',{n:rest.length})),h('div',{class:'mission-map'},rest.map(box))):null;
    map.replaceChildren(...open.map(box),...(open.length?[]:[h('p',{class:'mission-calm'},t('hub.mission.calm'))]),...(history?[history]:[]));
  }
  loadNames(api).then(n=>{names=n; if(current()) draw(last);});
  watcher=watch({api,current,state}, draw);
  notices?.markRead();
}

export function mountRoom({h,api,t,content,current,job,openChat,sendToLead,activeChat,state}) {
  let data=state() || {}, selected=activeChat?.() || '', signature='', selectSig='', names={...DEFAULT_NAMES}, sending=false;
  const root=h('div',{class:'mission room','data-panel':'room'}), select=h('select',{'aria-label':t('hub.room.filter')}), feed=h('div',{class:'room-feed','aria-live':'polite'});
  const message=h('textarea',{rows:2,maxlength:4000,'aria-label':t('hub.room.messageLabel'),placeholder:t('hub.room.messagePlaceholder',{name:names.lead}),class:'room-message'});
  const send=btn(h,t('hub.room.send',{name:names.lead}),()=>submit(),'primary',{'data-action':'send-to-lead'});
  const sendStatus=h('p',{class:'hub-note room-send-status',role:'status'});
  const target=h('small',{class:'room-target'});
  const composeBox=h('div',{class:'room-compose-box'},message,h('div',{class:'room-compose-bar'},target,send));
  root.append(h('div',{class:'room-toolbar'},select),
    feed,
    h('p',{class:'mission-footnote room-honesty'},t('hub.room.honesty')),
    h('div',{class:'room-compose'},composeBox,sendStatus));
  content.append(root);
  select.addEventListener('change',()=>{selected=select.value; signature='';render()});
  message.addEventListener('input',controls);
  message.addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();submit()}});
  const chatOf=id=>(data.chats||[]).find(c=>c.id===id);
  const leadBusy=()=>{const id=selected||activeChat?.();return !!(id&&chatOf(id)?.status==='running');};
  function controls() {
    const busy=leadBusy();
    send.disabled=sending||busy||!message.value.trim();
    const id=selected||activeChat?.(), chat=chatOf(id);
    target.textContent=busy?t('hub.room.leadBusy',{name:names.lead}):chat?t('hub.room.sendingTo',{chat:chat.title||t('hub.room.untitled')}):t('hub.room.sendingNew');
  }
  async function submit() {
    const text=message.value.trim(); if(!text||send.disabled) return;
    sending=true; sendStatus.textContent=t('hub.room.sending'); controls();
    try {
      await sendToLead(text,selected||activeChat?.()||'');
      if(!current()) return;
      message.value=''; sendStatus.textContent=t('hub.room.sent',{name:names.lead});
    } catch(e) { if(current()) sendStatus.textContent=e.message; }
    finally { sending=false; if(current()) controls(); }
  }
  function render() {
    const chats=data.chats || [], jobs=data.jobs || [], lookup=new Map(jobs.map(j=>[j.id,j]));
    const nameOf=j=>j?.profileName||names[roleOf(j)];
    const previous=selected; if(selected && !chats.some(c=>c.id===selected)) selected='';
    const nextSelectSig=JSON.stringify([selected,chats.map(c=>[c.id,c.title||''])]);
    if(nextSelectSig!==selectSig) {
      selectSig=nextSelectSig;
      select.replaceChildren(h('option',{value:'',selected:!selected},t('hub.room.allChats')),...chats.map(c=>h('option',{value:c.id,selected:c.id===selected},c.title || t('hub.room.untitled'))));
    }
    controls();
    const events=[];
    for(const c of chats) {
      if(selected && c.id!==selected) continue;
      for(const turn of c.turns || []) {
        const lead=turn.leadName||names.lead;
        if(turn.user) events.push({time:turn.started,from:t('hub.you'),to:lead,role:'lead',text:turn.user,kind:t('hub.room.request'),type:'request',chat:c.id});
        if(turn.handoff) events.push({time:turn.started,from:turn.handoff.from,to:turn.agent,role:'lead',text:turn.handoff.reason || t('hub.room.leadHandedOff'),kind:t('hub.room.leadHandoff'),type:'lead-handoff',chat:c.id});
        if(turn.reply) events.push({time:turn.finished||turn.started,from:lead,to:t('hub.you'),role:'lead',text:turn.reply,kind:t('hub.room.reply'),type:'reply',chat:c.id});
      }
    }
    for(const j of jobs) {
      if(selected && j.parent!==selected) continue;
      const worker=nameOf(j), role=roleOf(j), lead=chats.find(c=>c.id===j.parent)?.turns?.at(-1)?.leadName||names.lead;
      if(j.task) events.push({time:j.created,from:lead,to:worker,role,text:j.task,kind:t('hub.room.task'),type:'task',chat:j.parent,job:j.id});
      for(const id of j.handoffFrom || []) { const source=lookup.get(id); events.push({time:j.created,from:source?nameOf(source):t('hub.mission.previousTask'),to:worker,role,text:t('hub.room.sharedContext'),kind:t('hub.room.handoff'),type:'handoff',chat:j.parent,job:j.id}); }
      if(j.movedFrom) events.push({time:j.created,from:j.movedFrom.agent||t('hub.room.previousWorker'),to:worker,role,text:j.movedFrom.reason||t('hub.room.movedTask'),kind:t('hub.room.workerHandoff'),type:'worker-handoff',chat:j.parent,job:j.id});
      if(j.status==='failed') events.push({time:j.finished||j.created,from:worker,to:lead,role,text:j.final||j.error||t('hub.room.failedText'),kind:t('hub.room.failed'),type:'failed',chat:j.parent,job:j.id});
      else if(j.final) events.push({time:j.finished||j.created,from:worker,to:lead,role,text:j.final,kind:t('hub.room.workerReply'),type:'worker-reply',chat:j.parent,job:j.id});
      if(j.status==='merged') events.push({time:j.finished||j.created,from:lead,to:worker,role:'lead',text:t('hub.room.appliedText'),kind:t('hub.room.applied'),type:'applied',chat:j.parent,job:j.id});
    }
    events.sort(byTime);
    const key=JSON.stringify([selected,events,names]); if(key===signature && previous===selected)return; signature=key;
    feed.replaceChildren(...(events.length?events.map(e=>h('article',{class:'room-event','data-type':e.type},avatar(h,e.role),h('div',{class:'room-event-body'},h('div',{class:'room-event-meta'},h('strong',{},e.from+' → '+e.to),h('span',{},e.kind),h('time',{},date(e.time))),h('p',{},e.text),h('div',{class:'room-links'},e.job?btn(h,t('hub.room.viewTask'),()=>job(e.job)):e.chat?btn(h,t('hub.mission.openChat'),()=>openChat(e.chat)):null)))):[h('div',{class:'mission-empty'},h('img',{src:'/bots/lead.svg',width:48,height:48,alt:''}),h('strong',{},t('hub.room.quietTitle')),h('p',{},t('hub.room.quietBody')))]));
  }
  loadNames(api).then(n=>{
    names=n; message.placeholder=t('hub.room.messagePlaceholder',{name:names.lead}); send.textContent=t('hub.room.send',{name:names.lead});
    if(current()) render();
  });
  watch({api,current,state}, next=>{data=next;render()});
}
