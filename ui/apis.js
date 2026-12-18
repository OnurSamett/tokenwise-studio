// Custom API connections (Kimi, DeepSeek, any compatible endpoint): list, edit, test, and a temporary text chat.
// Only user-composed content is sent to an external API; the chat lives in this view and is never stored.
export function mountApis({h,T,api,current,status,insert}) {
  const root=h("div",{class:"hub-stack apis"});
  const button=(title,handler,cls="")=>h("button",{type:"button",class:cls,onclick:handler},title);
  const note=text=>h("p",{class:"hub-note"},text);
  const field=(title,input)=>h("label",{},title,input);
  const row=(...nodes)=>h("div",{class:"hub-row"},nodes);
  const card=(...nodes)=>h("section",{},nodes);
  const input=(placeholder,value="",type="text")=>h("input",{type,value,placeholder,autocomplete:"off"});
  let view=0;
  const fail=e=>{status.textContent=e.message};
  async function list() {
    const seq=++view; status.textContent="";
    let data; try{data=await api("connections")}catch(e){if(current()&&seq===view)fail(e);return}
    if(!current()||seq!==view)return;
    root.replaceChildren(note(T(data.freeMode?"hub.apiChatsAreDisabled":"hub.textChatOnlyKeys")),
      ...data.items.map(c=>{
        const start=button(T("hub.chat"),()=>chat(c));start.disabled=data.freeMode;
        const test=button(T("hub.test"),async()=>{
          test.disabled=true;
          try{await api("check-connection/"+c.id,{});if(current())status.textContent=T("hub.modelAvailable")}
          catch(e){if(current())fail(e)}finally{test.disabled=false}
        });
        return card(row(h("strong",{},c.name),start,test,button(T("hub.edit"),()=>edit(c))),note(c.model+" · "+c.base));
      }),
      row(button(T("hub.addApi"),()=>edit({provider:"kimi"}))));
  }
  function edit(c) {
    const seq=++view;
    const preset={kimi:["Kimi","https://api.moonshot.ai/v1","kimi-k3.1-pro"],deepseek:["DeepSeek","https://api.deepseek.com","deepseek-v4-flash"],custom:[T("hub.connections.custom"),"",""]};
    const provider=h("select",{},Object.entries(preset).map(([value,[name]])=>h("option",{value,selected:value===c.provider},name)));
    const name=input(T("hub.name")),base=input("https://…/v1"),model=input(T("hub.connections.modelId")),key=input(c.id?T("hub.leaveBlankToKeep"):T("hub.apiKey"),"","password");
    const fill=()=>{[name.value,base.value,model.value]=preset[provider.value];base.readOnly=provider.value!=="custom"};
    provider.onchange=()=>{fill();key.value=""};fill();
    if(c.id){name.value=c.name;base.value=c.base;model.value=c.model}
    key.autocomplete="new-password";
    const here=()=>current()&&seq===view;
    const save=button(T("hub.save"),async()=>{
      save.disabled=true;
      try{await api("connections",{id:c.id,provider:provider.value,name:name.value.trim(),base:base.value.trim(),model:model.value.trim(),key:key.value.trim()||undefined});key.value="";if(here())list()}
      catch(e){if(here())fail(e)}finally{save.disabled=false}
    },"primary");
    status.textContent="";
    root.replaceChildren(card(field(T("hub.provider"),provider),field(T("hub.displayName"),name),field(T("hub.connections.apiUrl"),base),field(T("hub.connections.model"),model),field(T("hub.apiKey"),key),
      note(T("hub.storedOutsideTheProject")),
      row(button(T("hub.cancel"),list),c.id?button(T("hub.remove"),async()=>{
        if(!confirm(T("hub.removeThisConnection")))return;
        try{await api("remove-connection/"+c.id,{});if(here())list()}catch(e){if(here())fail(e)}
      },"danger"):null,save)));
    provider.focus();
  }
  function chat(c) {
    const seq=++view,here=()=>current()&&seq===view,history=[],log=h("div",{class:"hub-log","aria-live":"polite"}),box=h("textarea",{rows:4,placeholder:T("hub.message"),"aria-label":T("hub.message")});
    const send=button(T("hub.sendTo",{name:c.name}),async()=>{
      const text=box.value.trim();if(!text)return;
      const msg={role:"user",content:text};
      send.disabled=true;box.disabled=true;status.textContent=T("hub.waitingForReply");
      try{
        const {answer}=await api("ask-connection/"+c.id,{confirmed:true,messages:[...history,msg]});
        if(!here())return;
        history.push(msg,{role:"assistant",content:answer});box.value="";status.textContent="";
        log.append(card(h("b",{},T("hub.you")),h("p",{},text)),card(h("b",{},c.name),h("p",{},answer),button(T("hub.copyToStudioDraft"),()=>insert(answer))));
      }catch(e){if(here())fail(e)}finally{send.disabled=false;box.disabled=false;if(here())box.focus()}
    },"primary");
    status.textContent="";
    root.replaceChildren(h("strong",{},c.model+" · "+c.base),note(T("hub.sendsThisTemporaryConversation")),log,box,row(button(T("hub.back"),list),send));
    box.focus();
  }
  list();
  return root;
}
