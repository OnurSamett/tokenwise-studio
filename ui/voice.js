// Speech is opt-in per conversation. Only read the exact turn that was sent with the toggle on.
export function spokenText(text) {
  return String(text||"").replace(/```[\s\S]*?(?:```|$)/g," ").replace(/!?\[([^\]]*)\]\([^)]+\)/g,"$1")
    .replace(/https?:\/\/\S+/g," ").replace(/[*#_`>]/g,"").replace(/\s+/g," ").trim().slice(0,3600);
}
export function voiceControls({dictation,t,lang,h,toast,icon}) {
  const synth=window.speechSynthesis, mic=document.getElementById("mic");
  let enabled=false, pending=null, current=null;
  const reads=h("button",{class:"voice-read",type:"button","aria-pressed":"false",onclick:()=>{
    enabled=!enabled;
    if (!enabled) {pending=null;stop()}
    draw();
  }});
  const close=h("button",{type:"button",onclick:()=>cancel()},icon("M6 6l12 12M6 18L18 6"));
  const status=h("span",{role:"status"});
  const strip=h("div",{class:"voice-strip",hidden:true},h("i",{"aria-hidden":"true"}),status,reads,close);
  document.getElementById("input").before(strip);
  reads.hidden=!synth || !window.SpeechSynthesisUtterance;
  function draw(){
    const active=dictation.isActive();
    strip.hidden=!active && !enabled && !current;
    strip.classList.toggle("live",active || !!current);
    status.textContent=t(active?"studio.listening":current?"studio.speaking":"studio.voice");
    reads.textContent=t("studio.readReplies");
    reads.setAttribute("aria-pressed",String(enabled));
    close.setAttribute("aria-label",t("hub.close"));
  }
  function stop(){if(current){current=null;synth.cancel()}draw()}
  function cancel(){pending=null;enabled=false;dictation.cancel();stop()}
  function speak(reply){
    const text=spokenText(reply);
    if(!text || !synth || dictation.isActive()) return;
    stop();
    const u=new SpeechSynthesisUtterance(text);
    u.lang=lang();
    const local=synth.getVoices().find(v=>v.localService && v.lang.split(/[-_]/)[0]===u.lang.split("-")[0]);
    if(local)u.voice=local;
    current=u;
    u.onend=()=>{if(current===u){current=null;draw()}};
    u.onerror=()=>{if(current===u){current=null;toast(t("studio.voiceError"),true);draw()}};
    synth.speak(u);draw();
  }
  new MutationObserver(draw).observe(mic,{attributes:true,attributeFilter:["aria-pressed"]});
  mic.addEventListener("click",stop,true);
  window.addEventListener("pagehide",cancel);
  draw();
  return {cancel,
    sent(chat){const turn=chat.turns.at(-1);pending=enabled && turn ? {id:chat.id,started:turn.started}:null},
    update(chat){
      if(!pending || chat?.id!==pending.id) return;
      const last=chat.turns.at(-1);
      if(last?.started!==pending.started || chat.status==="running")return;
      pending=null;
      if(chat.status==="idle" && enabled && !document.hidden) speak(last.reply);
    },
    attach(tb,turn){
      if(reads.hidden || !tb.history || !turn.reply || tb.history.querySelector(".listen-reply"))return;
      const title=t("studio.play");
      tb.history.append(h("button",{class:"listen-reply",type:"button",title,"aria-label":title,
        onclick:()=>{if(current)stop();else speak(turn.reply)}},icon("M10 5L5 9H2v6h3l5 4zM14 9q3 3 0 6M17 5q7 7 0 14")));
    }};
}
