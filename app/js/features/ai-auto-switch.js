"use strict";
const aiAutoSwitch=(()=>{
  const key=()=>"ds-auto-switch-v1:"+D.root;
  const config=()=>{try{return JSON.parse(localStorage.getItem(key()));}catch{return null;}};
  const name=id=>chatRouting.names[id];
  const floor=()=>Math.max(10,chatRouting.policies[chatRouting.preferences().policy][1]);
  const stamp=t=>new Date(t*1000).toLocaleString(uiLocale(),{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
  const fresh=(r,now)=>Number.isFinite(r.left)&&r.left>=0&&r.left<=100&&
    Number.isFinite(r.at)&&r.at<=now&&now-r.at<=600&&Number.isFinite(r.reset)&&r.reset>now;
  const risk=(r,now)=>fresh(r,now)&&(r.left===0 || (r.forecast ?
    r.eta>now && r.eta<=now+3600 && r.eta<r.reset : r.falling && r.left<=10));
  function eligible(a,mode) {
    return a?.ok && !a.login_required && a.chat_defaults?.speed!=="fast" &&
      (a.id!=="bridge-ai" || a.speeds?.length) && a.modes?.length &&
      chatModeOptions(a).some(([id])=>id===mode);
  }
  async function load() {
    let timer;
    try {
      return await Promise.race([apiGet("/api/claude?allowances=1&switch=1"),
        new Promise((_,reject)=>{timer=setTimeout(reject,1200);})]);
    } finally {clearTimeout(timer);}
  }
  function settings(prefs) {
    const cfg=config(), enabled=prefs?.values?.notify_ai_allowance;
    const hint=enabled ? "" : cfg ? tr("通知をオンにすると、保存済みのAIで自動切り替えを再開します。")
      : tr("通知をオンにすると、切り替えるAIを選べます。");
    const notifications=prefs?.labels?.notify_ai_allowance
      ? setPrefSwitch(prefs,"notify_ai_allowance",hint)
      : `<a href="#/settings?tab=notify" data-set-tab="notify">${tr("通知設定")}</a>`;
    return `<section class="panel" data-auto-settings>
      <div class="panel-head"><h2>${tr("利用枠による自動切り替え")}</h2><b>${enabled&&cfg?tr("オン"):tr("オフ")}</b></div>
      <p class="sub">${tr("この端末の新規チャットだけが対象です。選んだAIの間で切り替え、送信前に担当を表示します。")}</p>
      ${notifications}
      ${enabled ? `<button class="btn" data-auto-edit>${tr("対象のAIを選ぶ")}</button>` : ""}
      ${cfg ? `${Object.keys(cfg).map(id=>esc(name(id))).join(" · ")} <button class="btn" data-auto-off>${enabled ? tr("自動切り替えをオフ") : tr("選択を解除")}</button>` : ""}
      <div data-auto-options aria-live="polite"></div></section>`;
  }
  async function edit(panel) {
    const out=panel.querySelector("[data-auto-options]");
    out.textContent=tr("接続と残量を確認中…");
    try {
      const {groups,agents}=await load(), cfg=config();
      out.innerHTML=`<p>${tr("切り替え元と候補を合わせて2つ以上選んでください。接続が変わったら再選択が必要です。")}</p>`+
        Object.keys(chatRouting.names).map(id=>{
          const g=groups[id], a=agents.find(x=>x.id===id);
          const ok=g?.rows.length && g.rows.every(r=>fresh(r,Date.now()/1000)) && a?.ok && !a.login_required &&
            a.chat_defaults?.speed!=="fast" && (id!=="bridge-ai"||a.speeds?.length);
          return `<label class="set-agent"><input type="checkbox" value="${id}" ${ok?"":"disabled"}
            ${ok&&cfg?.[id]===g.key?"checked":""}>${esc(name(id))} ${ok?"":tr("（接続または利用枠を確認してください）")}</label>`;
        }).join("")+`<button class="btn primary">${tr("保存してオンにする")}</button>`;
      out.querySelector("button").onclick=()=>{
        const selected=[...out.querySelectorAll("input:checked:enabled")];
        if(selected.length<2) return toast(tr("AIを2つ以上選んでください"),"warn");
        const next=Object.fromEntries(selected.map(x=>[x.value,groups[x.value].key]));
        try {localStorage.setItem(key(),JSON.stringify(next));} catch {return toast(tr("保存できませんでした"),"err");}
        panel.outerHTML=settings(SETTINGS.data.prefs);
      };
    } catch {out.textContent=tr("接続と利用枠を確認できませんでした。もう一度お試しください。");}
  }
  function decide(source,mode,dev,cfg,{groups,agents},now) {
    const src=groups[source];
    if(!src?.key || src.key!==cfg[source] || !eligible(agents.find(a=>a.id===source),mode)) return;
    const danger=src.rows.find(r=>risk(r,now));
    if(!danger) return;
    const limit=floor(), choices=[], notes=[];
    for(const id of Object.keys(cfg)) {
      if(id===source) continue;
      const g=groups[id];
      const reason=(!g || g.key!==cfg[id])?"接続または対象枠の変更":
        (!eligible(agents.find(a=>a.id===id),mode) || (dev&&!["claude","codex"].includes(id)))?"接続・権限・作業条件":
        (!g.rows.length || g.rows.some(r=>!fresh(r,now)))?"利用枠の確認待ち":
        g.rows.some(r=>r.left<=limit || (r.forecast && !(r.forecast.left>limit)))?"残量または予測が温存基準以下":"";
      if(reason) {notes.push(name(id)+" · "+reason);continue;}
      choices.push({id,left:Math.min(...g.rows.map(r=>r.left)),reset:Math.min(...g.rows.map(r=>r.reset))});
    }
    const pick=choices.sort((a,b)=>b.left-a.left||a.reset-b.reset)[0];
    const describe=id=>groups[id].rows.map(r=>name(id)+" "+allowancePeriod(r.period)+" · 残り"+r.left+"% · 確認 "+stamp(r.at)+" · リセット "+stamp(r.reset));
    return {source,mode,pick,limit,blocked:src.rows.some(r=>fresh(r,now)&&r.left===0),
      reason:name(source)+(danger.forecast?" の使い切り予測 "+stamp(danger.eta):" の残り "+danger.left+"%"),
      notes:[...describe(source),...(pick?describe(pick.id):[]),...notes],cfg};
  }
  function reset(p) {
    if(p.autoChoice?.pick && p.agent===p.autoChoice.pick.id) p.agent=p.autoChoice.source;
    delete p.autoChoice;
    delete p.autoPending;
  }
  async function start(p) {
    const cfg=config(), source=p.agent, hash=location.hash;
    if(!cfg?.[source] || p.cur || p.next || p.draft || p.files.length || p.imgs.length || p.msgs.length) return;
    const token=p.autoPending={}, msgs=p.msgs, folder=chatCwd(p), policy=floor();
    const cancel=()=>{if(p.autoPending===token) delete p.autoPending;};
    const input=chatTa();
    input?.addEventListener("input",cancel);
    window.addEventListener("hashchange",cancel);
    try {
      const mode=chatMode(chatAgent(source),p.mode);
      const data=await load();
      if(p.autoPending!==token || CH.panes[CH.ap]!==p || hash!==location.hash || p.msgs!==msgs ||
         p.cur || p.next || p.draft || p.imgs.length || p.files.length || p.msgs.length ||
         p.agent!==source || p.mode || p.model || p.effort || p.speed || chatCwd(p)!==folder ||
         JSON.stringify(config())!==JSON.stringify(cfg) || floor()!==policy) return;
      const result=decide(source,mode,p.development&&p.proj===CH.developmentProject,cfg,data,Date.now()/1000);
      if(!result) return;
      if(result.pick) {
        if(!eligible(CH.agents?.find(a=>a.id===result.pick.id),mode)) return;
        p.agent=result.pick.id;
        p.mode=mode;
      }
      p.autoChoice={...result,folder};
      chatSavePanes();
      render(false);
      chatTa()?.focus();
    } catch { /* No trustworthy snapshot. Keep the original selection. */ }
    finally {
      cancel();
      input?.removeEventListener("input",cancel);
      window.removeEventListener("hashchange",cancel);
    }
  }
  function banner(p,i) {
    const s=p.autoChoice;
    if(!s || p.cur || p.job || (s.pick && s.pick.id!==p.agent)) return "";
    return `<div class="auto-choice" data-auto-pane="${i}">
      <span role="status"><b>${s.pick?esc(name(s.pick.id))+" に切り替えました（残り"+s.pick.left+"%）":"切り替え先なし"}</b> · ${esc(s.reason)}</span>
      ${s.pick?`<button class="btn sm" data-auto-undo>${esc(name(s.source))} に戻す</button>`:""}
      <button class="btn sm" data-auto-why aria-expanded="false">理由を見る</button>
      <button class="btn sm" data-auto-off>${tr("自動切り替えをオフ")}</button>
      <div hidden>${s.notes.map(esc).join("<br>")}</div></div>`;
  }
  function guard(p,agent,mode,imgs) {
    const s=p.autoChoice;
    if(!s || p.cur) return;
    if(!s.pick) return s.blocked ? false : undefined;
    const cfg=config();
    if(agent!==s.pick.id || mode!==s.mode || !cfg || cfg[agent]!==s.cfg[agent] ||
       cfg[s.source]!==s.cfg[s.source] || s.folder!==chatCwd(p) || p.speed==="fast" ||
       (imgs.length && !chatAgent(agent).images) ||
       (p.development && p.proj===CH.developmentProject && !["claude","codex"].includes(agent))) return false;
    return {key:cfg[agent],mode,floor:Math.max(s.limit,floor())};
  }
  document.addEventListener("click",e=>{
    const b=e.target.closest("[data-auto-edit],[data-auto-why],[data-auto-off],[data-auto-undo]");
    if(!b) return;
    const panel=b.closest("[data-auto-settings]"), box=b.closest("[data-auto-pane]");
    if(b.hasAttribute("data-auto-edit")) return edit(panel);
    if(b.hasAttribute("data-auto-why")) {
      const info=box.querySelector("div");
      info.hidden=!info.hidden;
      b.setAttribute("aria-expanded",String(!info.hidden));
      return;
    }
    if(b.hasAttribute("data-auto-off")) {
      localStorage.removeItem(key());
      if(panel) {render(false);return;}
    }
    const p=CH.panes[+box.dataset.autoPane], s=p?.autoChoice;
    if(!s || p.cur || p.job || p.msgs.some(m=>m.role==="user")) return;
    if(p.imgs.length && !chatAgent(s.source).images) return toast("画像を残すため、担当を変更しませんでした","warn");
    reset(p);
    if(s.blocked && s.pick) p.autoChoice={...s,pick:null};
    p.model=p.speed=p.effort="";
    p.mode=s.mode;
    chatSavePanes();
    render(false);
  });
  return {settings,start,decide,reset,banner,guard};
})();
