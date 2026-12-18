const CLAUDE = new Set(["haiku", "sonnet", "opus"]);
const CODEX = new Set(["luna", "terra", "sol", "astra"]);
const GEMINI = new Set(["hydrogen", "neon", "argon"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh"]);

const READ_ACTION = /\b(?:summari[sz]\w*|summary|recap|translate\w*|proofread\w*|read(?!\s+me\b)|list (?:the )?files|dosyalari listele|listele|ozet\w*|cevir\w*|tercume\w*|oku(?:yun|yup)?)\b/;
const CHANGE_ACTION = /\b(?:implement|create|add|build|fix|rework|refactor|rewrite|write|update|change|migrate|optimi[sz]e|remove|replace|ekle\w*|olustur\w*|uygula\w*|duzelt\w*|yenile\w*|degistir\w*|gelistir\w*|tasi(?:yin|yip)?|kaldir\w*|guncelle\w*)\b/;
const SMALL_EDIT = /\b(?:typos?|misspell\w*|spell(?:ing|check)\w*|punctuation|gram(?:mar|matical)|yazim (?:hata\w*|yanlis\w*)|imla\w*|noktalama\w*|harf hata\w*)\b/;
const DOCS = /\b(?:readme|docs|documentation|document this|changelog|release notes|dokuman\w*|belgele\w*|surum not\w*)\b/;
const DOCS_ACTION = /\b(?:writ\w*|edit\w*|draft\w*|update\w*|add\w*|creat\w*|fix\w*|duzenle\w*|guncelle\w*|yaz\w*|ekle\w*|duzelt\w*)\b/;
const ARCHITECTURE = /\b(?:architect\w*|system design|redesign\w*|major refactor|mimari\w*|sistem tasarim\w*|yeniden tasarla\w*|kapsamli refaktor\w*)\b/;
const RISK = /\b(?:data loss|zero downtime|production rollout|rollback|security audit|breaking change\w*|database migrat\w*|schema migrat\w*|risky migrat\w*|veri kayb\w*|kesintisiz|guvenlik denetim\w*|veritabani (?:gecis\w*|migrasyon\w*|goc\w*)|geri al(?:ma|im)\w*|geriye uyum\w*)\b/;
const DEBUG = /\b(?:root caus\w*|deadlocks?|race condition\w*|regression\w*|debug\w*|memory leak\w*|intermittent\w*|(?:investigate|diagnose) (?:the )?(?:crash|failure|error)\w*|kok neden\w*|yaris durum\w*|bellek sizint\w*|kilitlen\w*|aralikli (?:hata\w*|cok\w*)|hata ayikla\w*|neden (?:cok\w*|bozul\w*))\b/;
const MULTI_SCOPE = /\b(?:across (?:the )?(?:entire|multiple|several)\b|multi[- ](?:service|repo|module|stage)\w*|(?:front[- ]?end|client)\s*(?:,|and|&|ve)\s*(?:back[- ]?end|server)|(?:istemci|on yuz)\w*\s*(?:,|ve)\s*(?:sunucu|arka yuz)\w*|(?:birden (?:cok|fazla)|bircok) (?:servis|modul|repo)\w*|tum (?:repoda|servislerde|modullerde)\b|uctan uca)\b/;

function classify(text, hasImages) {
  const isChange = CHANGE_ACTION.test(text);
  if(!hasImages && !isChange && /^(?:merhaba|selam|hello|hi|tesekkurler|thanks|(?:what is )?\d+\s*[+*/-]\s*\d+)[?!. ]*$/.test(text.trim()))
    return {tier:"light",reason:"read-summary"};
  const isDiagnosis = DEBUG.test(text) && /\b(?:find|diagnose|investigate|identify|trace|bul|arastir|tespit)\w*\b/.test(text);
  if (!hasImages && READ_ACTION.test(text) && !isChange && !isDiagnosis) {
    return { tier: "light", reason: "read-summary" };
  }

  const hasImplementation = text.split(/[;,\n]|[.!?](?=\s)|\b(?:and|then|also|ve|ardindan|ayrica)\b/)
    .some((part) => CHANGE_ACTION.test(part) && !SMALL_EDIT.test(part) && !DOCS.test(part));
  const docsOnly = !hasImplementation && DOCS.test(text) && DOCS_ACTION.test(text);
  if (!hasImages && docsOnly) return { tier: "light", reason: "documentation" };
  if (MULTI_SCOPE.test(text)) return { tier: "heavy", reason: "multi-scope" };
  if (RISK.test(text)) return { tier: "heavy", reason: "risk" };
  if (ARCHITECTURE.test(text)) return { tier: "heavy", reason: "architecture" };
  if (DEBUG.test(text) && !(SMALL_EDIT.test(text) && /\bdebug (?:log|message)\w*\b/.test(text))) {
    return { tier: "heavy", reason: "debugging" };
  }
  if (hasImages) return { tier: "standard", reason: "attachments" };
  if (!hasImplementation && SMALL_EDIT.test(text)) return { tier: "light", reason: "small-edit" };
  return { tier: "standard", reason: isChange ? "implementation" : "default" };
}

function selectModel(model, tier, hasImages, freeMode) {
  if (freeMode) {
    const freeSelection = model === "free" || model === "local" || model === "auto"
      || /^openrouter:(?:[^\s]+:free|openrouter\/free)$/i.test(model);
    return freeSelection ? model : "free";
  }
  if (CLAUDE.has(model)) {
    if (tier === "light") return "haiku";
    return tier === "heavy" && model === "opus" ? "opus" : "sonnet";
  }
  if (CODEX.has(model)) {
    if (tier === "light") return "luna";
    if (tier === "heavy") return model === "astra" ? "astra" : "sol";
    return hasImages || model === "terra" ? "terra" : "sol";
  }
  if (GEMINI.has(model)) return tier === "heavy" ? "neon" : "hydrogen";
  return model;
}

/** Recommend a model and effort for one task without changing the selected provider or settings. */
export function routeTask({ message, model = "auto", effort, images = [], freeMode = false, geminiModels = [] } = {}) {
  const text = typeof message === "string"
    ? message.normalize("NFKD").toLowerCase().replace(/\p{Mark}/gu, "").replace(/ı/g, "i")
    : "";
  const hasImages = Array.isArray(images) && images.length > 0;
  const { tier, reason } = classify(text, hasImages);
  let destination = selectModel(typeof model === "string" && model.trim() ? model.trim() : "auto", tier, hasImages, freeMode);
  if (GEMINI.has(destination) && geminiModels.length && !geminiModels.includes(destination)) {
    const order=tier==="heavy" ? ["argon","carbon","hydrogen"] : ["carbon","neon","argon"];
    destination=order.find(m=>geminiModels.includes(m)) || destination;
  }
  const initialEffort = EFFORTS.has(effort) ? effort : "medium";
  const canUseExtraEffort = CLAUDE.has(destination) || CODEX.has(destination);
  const routedEffort = {
    light: "low",
    standard: reason === "default" ? initialEffort : "medium",
    heavy: initialEffort === "xhigh" && canUseExtraEffort ? "xhigh" : "high",
  }[tier];
  return { model: destination, effort: routedEffort, tier, reason };
}

// Ignore past windows and old logs without an explicit reset time.
export function quotaUsed(provider, data, now=Date.now()) {
  const info=data?.[provider];
  const valid=[info?.fiveHour,info?.week].filter(w=>Number.isFinite(w?.pct) &&
    (w.resetsAt ? w.resetsAt>now : info.updated && now-info.updated<5*3600000));
  return valid.length ? Math.max(...valid.map(w=>w.pct)) : null;
}

// One step cheaper. Full Auto only picks sonnet or sol for ordinary tasks, so opus can only appear in a manual choice.
export const BUDGET_STEPS = Object.freeze({ sonnet: "haiku", sol: "terra" });
export const MANUAL_STEPS = Object.freeze({ opus: "sonnet", ...BUDGET_STEPS });
const providerOf = (model) => CLAUDE.has(model) ? "claude" : CODEX.has(model) ? "codex" : null;

export function budgetRoute(route, {smartBudget=false,smartThreshold=80}={}, usage) {
  if(!route || !smartBudget || route.tier==="heavy" || route.reason==="attachments")return route;
  const provider=providerOf(route.model);
  if(!provider)return route;
  const pct=quotaUsed(provider,usage);
  if(pct===null || pct<smartThreshold)return route;
  const model=BUDGET_STEPS[route.model] || route.model;
  const effort=route.effort==="low"?"low":"medium";
  if(model===route.model && effort===route.effort)return route;
  return {...route,model,effort,budget:{pct,original:route.model,effort:route.effort}};
}

/** A cheaper model to suggest for a manually chosen model. This only suggests; it never changes the user's choice. */
export function budgetSuggestion(model, {smartBudget=false,smartThreshold=80}={}, usage) {
  if(!smartBudget)return null;
  const provider=providerOf(model), cheaper=MANUAL_STEPS[model];
  if(!provider || !cheaper)return null;
  const pct=quotaUsed(provider,usage);
  return pct!==null && pct>=smartThreshold ? {model:cheaper,pct,from:model} : null;
}

// Keep advice independent from authorization. A difficult task needs more than one
// signal before it warrants automatically spending a frontier-model allowance.
export function modelFit({message="",model,images=[],freeMode=false,effort,geminiModels=[],astraAvailable=false}={}) {
  if(freeMode || images.length || !message.trim() || !(CODEX.has(model)||CLAUDE.has(model)||GEMINI.has(model))) return null;
  const route=routeTask({message,model,effort,geminiModels});
  const text=message.normalize("NFKD").toLowerCase().replace(/\p{Mark}/gu,"").replace(/ı/g,"i");
  const signals=[RISK,ARCHITECTURE,DEBUG,MULTI_SCOPE,/\b(?:still failing|failed twice|multiple attempts|hala (?:olmuyor|bozuk)|tekrar basarisiz|iki kez)\b/].filter(re=>re.test(text)).length;
  if(route.tier==="heavy" && signals>=2 && astraAvailable && CODEX.has(model) && model!=="astra" && !/\bastra\b/.test(text))
    return {kind:"deep",model:"astra",effort:"high",reason:route.reason};
  if(route.tier==="light" && !images.length && !signals && route.model!==model && message.length<1200)
    return {kind:"save",model:route.model,effort:"low",reason:route.reason};
  return null;
}

export function automaticRoute(task, settings={}, usage) {
  const route=routeTask(task);
  if(settings.autoAstra && task.astraAvailable && task.astraAllowed && route.tier==="heavy" && route.model==="sol"){
    const used=quotaUsed("codex",usage);
    const tooHigh=used!==null && used>=Math.min(settings.smartBudget ? settings.smartThreshold ?? 80 : 80,settings.limitThreshold ?? 90);
    if(!tooHigh && modelFit(task)?.kind==="deep") return {...route,model:"astra",premium:true};
  }
  return budgetRoute(route,settings,usage);
}
