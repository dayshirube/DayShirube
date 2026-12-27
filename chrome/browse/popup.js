"use strict";
// Contact the signed Dev process only. Do not pass the current URL to the health check.
(async () => {
  const line = document.getElementById("connection");
  const ja = chrome.i18n.getUILanguage().startsWith("ja");
  line.textContent = ja ? "Devとの接続を確認中…" : "Checking Dev…";
  const reply = await chrome.runtime.sendNativeMessage("com.dayshirube.dev.browse", {mode:"ping"}).catch(() => null);
  const ok = reply?.status === "connected";
  line.dataset.state = ok ? "connected" : "offline";
  line.textContent = ok ? (ja ? "● Dev に接続済み" : "● Connected to Dev")
    : (ja ? "Dev との接続を確認できません" : "Dev connection unconfirmed");
})();
const el = id => document.getElementById(id);
const native = action => chrome.runtime.sendNativeMessage("com.dayshirube.dev.browse",
  {mode:"browse", origin, action, ...(ticket ? {ticket} : {})});
let tab, origin, ticket, plan, stopped = false, doc, expiry;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function end(code, message) {
  if (stopped) return;
  stopped = true;
  clearTimeout(expiry);
  el("go").hidden = el("stop").hidden = true;
  el("info").textContent = message;
  if (ticket) native(code).catch(() => { el("info").textContent += " Devへの結果通知を確認できません。"; });
}
const stop = () => end("stop","中止しました。実行済みの移動は元に戻りません。");
el("stop").onclick = stop;
window.addEventListener("pagehide", stop);
chrome.tabs.onActivated.addListener(({tabId}) => { if (tab && tab.id !== tabId) stop(); });
const requireActive = async () => {
  const current = await chrome.tabs.get(tab.id);
  if (stopped || !current.active || current.windowId !== tab.windowId || !current.url ||
      new URL(current.url).origin !== origin || Date.now() >= plan.until) throw Error();
};
async function probe() {
  await requireActive();
  const [result] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:site =>
    location.origin === site && !document.hidden && document.readyState !== "loading",args:[origin]});
  return result?.result ? result.documentId : null;
}
async function step(action, nonce, apply) {
  await requireActive();
  if (stopped) throw Error();
  const [r] = await chrome.scripting.executeScript({target:{tabId:tab.id, documentIds:[doc]},
    func:readingStep,args:[origin,action,nonce,apply,plan.until]});
  if (!r?.result || r.documentId !== doc) throw Error();
  return r.result;
}
async function run() {
  el("go").hidden = true;
  try {
    for (const action of plan.actions) {
      if (stopped) return;
      el("info").textContent = (action.kind === "search" ? "検索　" : "開く　") + action.text;
      const nonce = crypto.randomUUID();
      const kind = await step(action, nonce, false);
      if (stopped || (await native("check")).status !== "ok") throw Error();
      await step(action, nonce, true);
      if (kind !== "expand") {
        const old = doc;
        for (let i=0; i<60; i++) {
          await wait(150);
          await requireActive();
          const loaded = await chrome.tabs.get(tab.id);
          if (loaded.status !== "complete") continue;
          if (loaded.url !== kind) {
            if (loaded.url === tab.url && (await probe()) === old) continue;
            throw Error();
          }
          tab = loaded;
          const next = await probe();
          if (next && next !== old) { doc = next; break; }
        }
        if (doc === old) throw Error();
      }
    }
    end("done","依頼の操作が終わりました。共有を終了しました。");
  } catch { end("blocked","対応する操作を確認できないか、ページが変わったため停止しました。再実行はしません。"); }
}
(async () => {
  try {
    [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    const u = new URL(tab.url);
    if (u.protocol !== "https:" || u.port || u.username || u.password) throw Error();
    origin = u.origin;
    el("site").textContent = u.host;
    plan = await native("claim");
    if (!["guide","plan"].includes(plan?.status) || !plan.ticket || stopped) throw Error();
    ticket = plan.ticket;
    doc = await probe();
    if (!doc || stopped) throw Error();
    expiry = setTimeout(stop, Math.max(0,plan.until-Date.now()));
    if (plan.status === "guide") {
      el("info").textContent = "ページ上で案内　" + plan.labels.join(" → ");
      el("hint").textContent = "押す場所だけを示します。クリックや入力はご自身で。Escで終了できます。";
      el("go").textContent = "案内を表示";
      el("go").hidden = false;
      el("go").onclick = async () => {
        el("go").hidden = true;
        try {
          await requireActive();
          const target = {tabId:tab.id, documentIds:[doc]};
          await chrome.scripting.executeScript({target,files:["read.js","chrome-highlight.js"]});
          if ((await native("check")).status !== "ok") throw Error();
          await requireActive();
          const [r] = await chrome.scripting.executeScript({target,
            func:(site,labels,until)=>showChromeGuide(site,labels,until),args:[origin,plan.labels,plan.until]});
          if (!r?.result || r.documentId !== doc || stopped) throw Error();
          end("shown","案内を表示しました。小窓を閉じても案内は続きます。");
        } catch { end("blocked","案内できる場所を特定できません。クリックや入力は行っていません。"); }
      };
      return;
    }
    plan.actions = [...(plan.query ? [{kind:"search",text:plan.query}] : []), ...plan.steps.map(text=>({kind:"open",text,query:plan.query}))];
    el("info").textContent = plan.actions.map(a => (a.kind === "search" ? "検索　" : "開く　")+a.text).join("\n");
    el("go").hidden = false;
    el("go").addEventListener("click",run,{once:true});
  } catch { end("blocked","このサイトへの依頼がありません。開発版と拡張の登録、対象サイトを確認してください。"); }
})();
