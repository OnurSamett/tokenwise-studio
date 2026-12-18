// The observed completion rate describes worker execution, not correctness of an answer.
const roles = ["code","quick","review","research","images","playtest"];
const names = ["Leo","Nova","Mira","Sage","Pixel","Playtest"];
const valid = n => Number.isFinite(n) && n >= 0;
export function agentStats(jobs, since = 0) {
  const groups = new Map();
  for (const job of jobs) {
    if (!["merged","done","failed","undone"].includes(job.status)) continue;
    const end = Date.parse(job.finished), start = Date.parse(job.created);
    if (since && !(end >= since)) continue;
    const role = job.profileRole || job.role || (job.write ? "code" : "quick");
    const model = job.modelUsed || job.model || "—";
    const name = job.profileName || names[roles.indexOf(role)] || role;
    const agent = job.provider || job.agent;
    const key = JSON.stringify([role,name,agent,model]);
    let r = groups.get(key);
    if (!r) {
      r={role,name,model,agent,count:0,completed:0,times:[],tokens:0,metered:0,cost:0,priced:0};
      groups.set(key,r);
    }
    r.count++;
    if (job.status === "merged" || (job.status === "done" && !["fail","timeout","error"].includes(job.test?.status))) {
      r.completed++;
      if (end >= start) r.times.push(end-start);
    }
    if (valid(job.tokens?.input) && valid(job.tokens?.output)) {
      r.tokens+=job.tokens.input+job.tokens.output;
      r.metered++;
    }
    if (valid(job.cost)) { r.cost+=job.cost; r.priced++; }
  }
  return [...groups.values()].map(r=>{
    const times=r.times.sort((a,b)=>a-b), i=Math.floor(times.length/2);
    const median=times.length ? (times[i]+times[Math.floor((times.length-1)/2)])/2 : null;
    return {...r,median,rate:r.completed/r.count};
  }).sort((a,b)=>b.count-a.count || b.rate-a.rate);
}

export function mountIntelligence({h,content,state,language,current}) {
  const L=(en,tr,es,de,fr)=>({en,tr,es,de,fr})[language()] || en;
  const num=(value,digits=0)=>value.toLocaleString(language(),{maximumFractionDigits:digits});
  const list=h("div",{class:"agent-metrics"});
  const period=h("select",{"aria-label":L("Date range","Tarih aralığı","Fechas","Zeitraum","Période"),onchange:()=>draw()},
    ...[[0,L("All time","Tüm zamanlar","Todo","Gesamt","Depuis le début")],[7,L("Last 7 days","Son 7 gün","Últimos 7 días","Letzte 7 Tage","7 derniers jours")],[30,L("Last 30 days","Son 30 gün","Últimos 30 días","Letzte 30 Tage","30 derniers jours")]].map(([n,text])=>h("option",{value:String(n)},text)));
  const metric=(title,value)=>h("div",{},h("small",{},title),h("b",{},value));
  let previous;
  function draw() {
    const rows=agentStats(state().jobs || [], Number(period.value) ? Date.now()-Number(period.value)*86400000 : 0);
    const signature=JSON.stringify(rows);
    if(signature===previous) return;
    previous=signature;
    const cards=rows.map(r=>{
      const seconds=r.median/1000;
      const elapsed=r.median==null?"—": seconds>=60 ? num(seconds/60,1)+L(" min"," dk") : num(seconds,1)+L(" s"," sn");
      return h("section",{class:"agent-metric"},
        h("div",{class:"agent-metric-title"},
          h("img",{alt:"",src:"/bots/"+(roles.slice(0,5).includes(r.role)?r.role:"lead")+".svg",width:36,height:36}),
          h("div",{},h("strong",{},r.name),h("small",{},[r.agent,r.model].filter(Boolean).join(" · "))),
          h("span",{},r.completed+" / "+r.count+L(" completed"," tamamlandı"," completados"," abgeschlossen"," terminés"))),
        h("progress",{max:1,value:r.rate,"aria-label":L("Completion","Tamamlanma","Finalización","Abschlussrate","Réussite")}),
        h("div",{class:"agent-values"},
          metric(L("Completion","Tamamlanma","Finalización","Abschlussrate","Réussite"),num(r.rate*100)+"%"),
          metric(L("Median time","Ortanca süre","Mediana","Medianzeit","Durée médiane"),elapsed),
          metric("Token",r.metered ? num(r.tokens)+(r.metered<r.count?"*":"") : "—"),
          metric(L("Reported cost","Bildirilen maliyet","Coste indicado","Gemeldete Kosten","Coût déclaré"),r.priced ? "$"+num(r.cost,5)+(r.priced<r.count?"*":"") : "—")));
    });
    list.replaceChildren(...(rows.length?cards:[h("p",{class:"hub-note"},L("No completed runs in this period. Finish a worker task to see results.","Bu aralıkta sonuç yok. Bir alt ajan görevi tamamladığında veriler burada görünecek.","No hay tareas finalizadas en este periodo.","Keine abgeschlossenen Aufgaben in diesem Zeitraum.","Aucune tâche terminée sur cette période."))]));
  }
  content.append(h("div",{class:"agent-metric-title"},h("strong",{},L("By teammate and model","Ajan ve modele göre","Por agente y modelo","Nach Agent und Modell","Par agent et modèle")),period),list,
    h("p",{class:"hub-note"},L("Completion excludes failed tests, failed runs and undone changes from successes. Median time covers successes only. * Partial totals. — No data. Reported cost may differ from your bill.","Başarısız işler, testi geçemeyenler ve geri alınanlar tamamlanmış sayılmaz. Ortanca süre yalnızca tamamlanan işler içindir. * Eksik verili toplam. — Veri yok. Bildirilen tutar faturandan farklı olabilir.","Se excluyen fallos, pruebas fallidas y cambios revertidos de los éxitos. Mediana de éxitos. * Totales parciales. — Sin datos. El coste puede diferir de la factura.","Fehler, fehlgeschlagene Tests und zurückgenommene Änderungen zählen nicht als Erfolg. Median nur für Erfolge. * Teilbeträge. — Keine Daten. Kosten können von der Rechnung abweichen.","Les échecs, tests ratés et changements annulés sont exclus des réussites. Médiane des réussites. * Totaux partiels. — Sans données. Coût indicatif.")));
  draw();
  if(current){
    const timer=setInterval(()=>{if(!current()||!list.isConnected)clearInterval(timer);else draw()},3000);
  }
}
