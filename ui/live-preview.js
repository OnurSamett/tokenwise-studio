// Only stylesheet paths inside the project. The file API also checks the real path.
export function localSheet(path, href) {
  const raw = String(href || "").split(/[?#]/)[0];
  if (!/\.css$/i.test(raw) || /[\\:%\x00-\x1f]/.test(raw) || raw.startsWith("//")) return null;
  const parts = raw.startsWith("/") ? [] : path.split("/").slice(0,-1);
  for (const part of raw.split("/")) {
    if (part === "..") { if (!parts.length) return null; parts.pop(); }
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

// Send only a structural path, never page copy, form values, or project-defined instructions.
export function elementPath(node) {
  const parts=[];
  while (node && node.localName !== "body") {
    const name = node.localName;
    if (!/^[a-z][a-z0-9-]*$/i.test(name)) return "";
    if (node.id && /^[A-Za-z][\w-]{0,63}$/.test(node.id) && node.ownerDocument.querySelectorAll("#"+node.id).length===1) {
      parts.unshift("#"+node.id);
      break;
    }
    let index=1;
    for(let p=node.previousElementSibling;p;p=p.previousElementSibling) if(p.localName===name) index++;
    parts.unshift(name+":nth-of-type("+index+")");
    if(parts.length>32) return "";
    node=node.parentElement;
  }
  return parts.join(" > ");
}

const labels = {
  tr:["Görsel düzenle","Değiştirmek istediğin öğeyi seç","Seçilen öğe","İstenen değişiklik"],
  en:["Visual edit","Select an element to change","Selected element","Requested change"],
  fr:["Modifier","Sélectionnez un élément","Élément sélectionné","Modification souhaitée"],
  de:["Bearbeiten","Element auswählen","Ausgewähltes Element","Gewünschte Änderung"],
  es:["Editar","Elige un elemento","Elemento seleccionado","Cambio deseado"],
};

export function filePreview({h,api,path,content,insert,t,lang,repo,currentRepo}) {
  const [edit,hint,target,change] = labels[lang] || labels.en;
  // The parent can inspect the DOM. The frame cannot run scripts, submit forms, navigate or load network resources.
  const frame=h("iframe",{sandbox:"allow-same-origin",title:path,referrerpolicy:"no-referrer"});
  const note=h("span",{role:"status"},t("hub.preview.scriptsOff"));
  let picking=false, live=true, pending=false, previous="", sheets=[], version=0;
  const current=()=>frame.isConnected && (!currentRepo || currentRepo()===repo);
  const liveBtn=h("button",{type:"button","aria-pressed":"true",onclick:()=>{
    live=!live;
    liveBtn.setAttribute("aria-pressed",String(live));
    if(live) refresh();
  }},t("hub.preview.live"));
  const choose=h("button",{type:"button","aria-pressed":"false",onclick:()=>toggle(!picking)},edit);
  function toggle(active) {
    picking=active;
    choose.setAttribute("aria-pressed",String(active));
    frame.contentDocument?.documentElement.toggleAttribute("data-picking",active);
    note.textContent=active ? hint : t("hub.preview.scriptsOff");
  }
  function paint(html,styles) {
    const doc=frame.contentDocument;
    const top=doc.documentElement.scrollTop;
    // Parse in inert template content and move sanitized nodes, never reparse project markup as srcdoc.
    const template=doc.createElement("template");
    template.innerHTML=html;
    const root=template.content;
    root.querySelectorAll("meta,base,script,noscript,template,iframe,object,embed,frame,portal,animate,animateTransform,set,foreignObject").forEach(el=>el.remove());
    const next=[];
    for(const link of root.querySelectorAll("link")){
      const key=link.relList?.contains("stylesheet") && localSheet(path,link.getAttribute("href"));
      if(!key || next.length>=8){link.remove();continue;}
      next.push(key);
      const style=doc.createElement("style");
      style.textContent=styles.get(key)||"";
      if(link.media) style.media=link.media;
      link.replaceWith(style);
    }
    sheets=[...new Set(next)];
    for(const el of root.querySelectorAll("*")){
      for(const attr of [...el.attributes]){
        if(/^on|^(href|name|action|formaction|srcset|autofocus|contenteditable|ping|download|target|poster|background|srcdoc)$/i.test(attr.localName) ||
          (attr.localName==="src" && !/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(attr.value))) el.removeAttributeNode(attr);
      }
    }
    doc.body.replaceChildren(root);
    doc.documentElement.scrollTop=top;
  }
  const read=async p=>{
    const r=await api("file?path="+encodeURIComponent(p));
    if(typeof r.content!=="string" || r.truncated) throw new Error(t("ws.previewFallbackPlain"));
    return r.content;
  };
  async function refresh(){
    if(pending || !current() || document.hidden || !live || picking) return;
    pending=true;
    const v=++version;
    try {
      const html=await read(path);
      if(!current() || !live || picking) return;
      if(html!==content) {content=html;previous="";paint(html,new Map());}
      const data=await Promise.all(sheets.map(async p=>[p,await read(p).catch(()=>"")]));
      if(!current() || !live || picking || v!==version) return;
      const signature=JSON.stringify(data);
      if(data.length && signature!==previous) paint(html,new Map(data));
      previous=signature;
      note.textContent=t("hub.preview.scriptsOff");
    }catch(e){if(current() && !picking)note.textContent=e.message;}
    finally{pending=false;}
  }
  frame.addEventListener("load",()=>{
    if(!current())return;
    const doc=frame.contentDocument;
    const select=e=>{
      e.preventDefault();
      if(!current() || !picking || !e.isTrusted) return;
      const selector=elementPath(e.target);
      if(!selector)return;
      toggle(false);
      insert(JSON.stringify(path)+" · "+target+" · "+selector+"\n"+change+" — ");
    };
    doc.addEventListener("click",select,true);
    doc.addEventListener("keydown",e=>{
      if(e.key==="Escape") {toggle(false);choose.focus();}
      else if(picking && e.key==="Enter")select(e);
    },true);
    doc.addEventListener("submit",e=>e.preventDefault(),true);
    paint(content,new Map());
    toggle(picking);
    refresh();
    const timer=setInterval(()=>{if(!current())clearInterval(timer);else refresh();},2000);
  },{once:true});
  frame.srcdoc=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><style>
    html[data-picking] body *{cursor:crosshair!important}
    html[data-picking] body :is(:hover:not(:has(:hover)),:focus-visible){outline:2px solid #6659ee!important;outline-offset:-2px!important;box-shadow:inset 0 0 0 9999px #7867f622!important}
    </style><body></body>`;
  return [h("div",{class:"preview-actions visual-toolbar"},liveBtn,choose,note),h("div",{class:"tw-live visual-stage"},frame)];
}
