// History controls belong to the finished turn. A restore always previews the affected paths first.
const labels={
  tr:["Yeni dal aç","Geri al","Bu mesaj dahil önceki yazışmalar yeni bir sohbete kopyalanır. Dosyalar aynı projede kalır.","Bu mesajdan önceye dön","Bu sohbette bu mesajdan itibaren uygulanan değişiklikler geri alınacak. Sohbet geçmişi kalacak.","Bu noktadan sonra uygulanmış değişiklik yok.","Bu dosyalar sonradan değişti veya yedekleri eksik. Hiçbir dosya geri alınmadı.","Vazgeç","Değişiklikleri geri al","Geri alınan görev sayısı"],
  en:["Branch chat","Rewind","Copy the conversation through this message into a new chat. Both chats share the same project files.","Return to before this message","Undo changes applied by this chat from this message onward. Keep conversation history.","No changes were applied after this point.","Files changed or snapshots are missing. Nothing was restored.","Cancel","Undo changes","Jobs restored"],
  es:["Crear rama","Retroceder","Copia la conversación hasta este mensaje. Ambos chats comparten los archivos.","Volver al estado previo","Deshaz los cambios aplicados por este chat desde este mensaje. Se conserva la conversación.","No hay cambios aplicados.","Hay archivos modificados o copias ausentes. No se restauró nada.","Cancelar","Deshacer cambios","Tareas restauradas"],
  fr:["Dupliquer ici","Revenir","Copier la conversation jusqu’ici. Les fichiers restent partagés.","Revenir avant ce message","Annuler les changements appliqués dans ce fil depuis ce message et conserver la conversation.","Aucun changement appliqué.","Fichiers modifiés ou copies manquantes. Aucun changement.","Annuler","Rétablir les fichiers","Tâches restaurées"],
  de:["Chat abzweigen","Zurücksetzen","Chat bis hier kopieren. Beide Chats nutzen dieselben Dateien.","Vor diese Nachricht zurückkehren","Änderungen dieses Chats ab dieser Nachricht rückgängig machen. Der Verlauf bleibt erhalten.","Keine angewandten Änderungen.","Dateien geändert oder Sicherungen fehlen. Nichts wiederhergestellt.","Abbrechen","Änderungen rückgängig machen","Wiederhergestellte Aufgaben"]
};
export function turnHistory({tb,c,i,h,api,refresh,openChat,toast,lang,project,running}) {
  const turn=c.turns[i];
  if(running || !turn?.started) {tb.history?.remove();tb.history=null;return;}
  const key=JSON.stringify([project,c.id,i,turn.started,lang]);
  if(tb.history?.dataset.key===key)return;
  tb.history?.remove();
  const [branch,rewind,hint,title,desc,empty,conflict,cancel,confirm,done]=labels[lang]||labels.en;
  const request=(action,args={})=>api("history",{project,chat:c.id,turn:i,started:turn.started,action,...args});
  const bar=tb.history=h("div",{class:"tw-history","data-key":key});
  function action(name,tip,run) {
    const button=h("button",{type:"button",title:tip,onclick:async()=>{
      if(button.disabled)return;
      button.disabled=true;
      try{await run()}catch(e){toast(e.message,true)}finally{button.disabled=false}
    }},name);
    bar.append(button);
  }
  action(branch,hint,async()=>{
    const result=await request("branch");
    await refresh();
    if(bar.isConnected) await openChat(result.id);
  });
  if(!turn.inherited)action(rewind,title,async()=>{
    const plan=await request("preview");
    if(!bar.isConnected)return;
    if(!plan.count)return toast(empty);
    const blocked=new Set(plan.blocked);
    const close=h("button",{type:"button",class:"btn",onclick:()=>dialog.close()},cancel);
    const error=h("p",{role:"alert"});
    const restore=h("button",{type:"button",class:"btn danger",onclick:async()=>{
      restore.disabled=true;
      try {
        const result=await request("restore",{revision:plan.revision,confirm:true});
        dialog.close();
        toast(done+" · "+result.restored);
        await refresh();
      }catch(e){error.textContent=e.message;}
    }},confirm);
    const dialog=h("dialog",{class:"tw-restore","aria-label":title,onkeydown:e=>e.stopPropagation()},
      h("h3",{},title),h("p",{},blocked.size?conflict:desc),
      h("ul",{},plan.files.map(file=>h("li",{class:blocked.has(file)?"conflict":""},file))),
      error,h("footer",{},close,blocked.size?null:restore));
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);
    dialog.showModal();close.focus();
  });
  tb.details.after(bar);
}
