import { automaticRoute, budgetSuggestion } from "./auto-route.js";
import { t } from "./i18n.js";

export const reasonKey = reason => "hub.mode.reason." + (reason === "multi-scope" ? "multiScope" : reason === "read-summary" ? "readSummary" : reason === "small-edit" ? "smallEdit" : reason);
// `auto()` says whether Auto is on (the autoModel setting); this module only routes and shows the permission choice.
export function taskModes({h, settings, language, refresh, families, usage, isPlan, setPlan, busy, auto}) {
  const get = id => document.getElementById(id);
  const T = (key, vars) => t(key, vars, language());
  let full=false, review=false;
  const permBtn=get("task-permission"), reason=get("route-reason");
  const isLocked=()=>settings()?.permissionMode==="plan-only";
  const baseMode=()=>settings()?.permissionMode==="full-auto" && !auto() ? "ask" : settings()?.permissionMode || "ask";
  const mode=()=>isLocked() || isPlan() ? "plan-only" : full ? "full" : review ? "ask" : baseMode();
  const label=value=>({
    "plan-only":T("hub.mode.planOnly"),
    "ask":T("hub.mode.askToApply"),
    "full-auto":"Full Auto",
    "full":T("hub.mode.fullPermission"),
    "auto-apply":T("hub.mode.autoApplyGlobal")
  })[value];
  function render(route, model) {
    if(isLocked() || isPlan()) full=false;
    const permission=mode();
    permBtn.dataset.permission=permission;
    permBtn.textContent=label(permission);
    permBtn.disabled=busy() || !settings();
    permBtn.hidden=false;
    reason.textContent=auto() && route ? T(reasonKey(route.reason)) : "";
    if(auto() && route && ["local","free","auto"].includes(route.model)) reason.textContent=T("hub.mode.providerControlsEffort");
    if(route?.budget)reason.textContent=T("hub.mode.budgetUsed",{pct:route.budget.pct});
    // Manual turns are never changed. When the quota is high, only suggest a cheaper model.
    const tip=!auto() && model ? budgetSuggestion(model,settings()||{},usage()) : null;
    if(tip)reason.textContent=T("hub.mode.budgetSuggest",{pct:tip.pct,model:tip.model[0].toUpperCase()+tip.model.slice(1)});
    reason.dataset.kind=tip?"budget-suggestion":route?.budget?"budget-applied":"";
    reason.title=reason.textContent;
  }
  // The permission choices open as a popover anchored to the button (no backdrop, no modal).
  let pop=null;
  const closePerm=({refocus=false}={})=>{
    if(!pop)return;
    pop.remove();pop=null;
    permBtn.setAttribute("aria-expanded","false");
    document.removeEventListener("mousedown",outside,true);
    if(refocus)permBtn.focus();
  };
  const outside=e=>{if(pop&&!pop.contains(e.target)&&!permBtn.contains(e.target))closePerm()};
  permBtn.setAttribute("aria-haspopup","menu");permBtn.setAttribute("aria-expanded","false");
  permBtn.onclick=()=>{
    if(pop)return closePerm({refocus:true});
    const choice=(value,details,disabled=false)=>h("button",{type:"button",disabled,role:"menuitemradio",
      "aria-checked":String(mode()===value),onclick:()=>{
        full=value==="full"; review=value==="ask";
        setPlan(value==="plan-only");
        closePerm({refocus:true});refresh();
      }},h("strong",{},label(value)),h("small",{},details));
    const base=baseMode();
    pop=h("div",{class:"cpop permpop",role:"menu","aria-label":T("hub.mode.taskPermissions"),
      onkeydown:e=>{
        e.stopPropagation();
        const items=[...pop.querySelectorAll("button:not(:disabled)")],i=items.indexOf(document.activeElement);
        if(e.key==="Escape"){e.preventDefault();closePerm({refocus:true})}
        else if(e.key==="ArrowDown"){e.preventDefault();items[(i+1)%items.length]?.focus()}
        else if(e.key==="ArrowUp"){e.preventDefault();items[(i-1+items.length)%items.length]?.focus()}
        else if(e.key==="Tab")closePerm();
      }},
      choice("plan-only",T("hub.mode.readAndPlanWithout")),
      !isLocked() && base !== "ask" ? choice("ask",T("hub.mode.reviewChangesBeforeYou")) : null,
      !isLocked() ? choice(base,base==="full-auto" ? T("mode.routine") : base==="auto-apply"
        ? T("hub.mode.autoApplyIsEnabled")
        : T("hub.mode.reviewChangesBeforeYou")) : null,
      base!=="auto-apply" && base!=="full-auto" ? choice("full",isLocked()
        ? T("hub.mode.planOnlyIsEnforced")
        : T("hub.mode.forTheNextMessage"),isLocked()) : null);
    const composer=permBtn.closest(".composer");
    composer.append(pop);
    permBtn.setAttribute("aria-expanded","true");
    const c=composer.getBoundingClientRect(),r=permBtn.getBoundingClientRect();
    pop.style.left=Math.max(0,Math.min(r.left-c.left-4,c.width-pop.offsetWidth))+"px";
    const above=c.top-16, below=innerHeight-c.bottom-16;
    if(pop.offsetHeight>above && below>above) pop.style.top="calc(100% + 8px)";
    else pop.style.bottom="calc(100% + 8px)";
    pop.style.maxHeight=Math.max(above,below)+"px";
    (pop.querySelector("[aria-checked=true]")||pop.querySelector("button"))?.focus();
    document.addEventListener("mousedown",outside,true);
  };
  return {
    render,
    choose(value){full=value==="full";review=value==="ask";setPlan(value==="plan-only");refresh()},
    restore(turn){
      full=false;
      review=turn?.requestedMode==="ask";
      setPlan(turn?.requestedMode==="plan-only");
      refresh();
    },
    route(message, images, model, effort) {
      return auto() && (message.trim() || images.length)
        ? automaticRoute({message,images,model,effort,geminiModels:families(),freeMode:!!settings()?.freeMode,astraAllowed:settings()?.astraAllowed,astraAvailable:settings()?.astraAvailable},settings()||{},usage()) : null;
    },
    flags:()=>({...(auto()?{fullAuto:true}:{}),...(mode()==="full"?{fullPermission:true}:{}),
      ...(mode()==="plan-only"?{permissionMode:"plan-only"}:review?{permissionMode:"ask"}:{})}),
    reset({newChat=false}={}){full=false;if(newChat)review=false;closePerm()},
  };
}
