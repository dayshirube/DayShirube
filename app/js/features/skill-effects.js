"use strict";

const effectVotes = new Map();
const effectOptions = {
  helpful:"そのまま役立った", rework:"手直しが必要", used:"使ったが評価は保留", unused:"使っていない"
};
const effectReasons = {
  missing:"手順の抜け", accuracy:"内容の誤り", format:"形式・文体", intent:"依頼とのずれ"
};
const effectSource = s => tr(({auto:"自動選択",explicit:"本人の指定",agent:"AI の判断",reference:"参照のみ"})[s]);
const effectStamp = at => new Date(at*1000).toLocaleString(document.documentElement.lang,
  {month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
const effectRate = (n,d) => d ? `${Math.round(n/d*100)}% <small>${n}/${d}</small>` : tr("データなし");

function effectForm(request, key, label, rating, reason, revision) {
  const id = request + ":" + key;
  if (rating !== undefined) effectVotes.set(id, {vote:rating, reason, revision});
  const {vote, reason:chosen} = effectVotes.get(id) || {};
  return `<div class="effect-vote ah-actions" data-revision="${effectVotes.get(id)?.revision || 0}" data-vote-request="${esc(request)}" data-vote-key="${esc(key)}">
    ${label ? `<strong>${esc(label)}</strong>` : ""}
    ${Object.entries(effectOptions).map(([v,t])=>`<button type="button" class="btn sm" data-vote="${v}" aria-pressed="${vote===v}">${tr(t)}</button>`).join("")}
    <button type="button" class="btn sm" data-vote="" ${vote?"":"hidden"}>${tr("取り消す")}</button>
    <div role="group" class="ah-actions" data-reasons ${vote==="rework"?"":"hidden"} aria-label="${tr("手直しの理由（任意）")}">
      <small>${tr("手直しの理由（任意）")}</small>
      ${Object.entries(effectReasons).map(([v,t])=>`<button type="button" class="btn sm" data-reason="${v}" aria-pressed="${chosen===v}">${tr(t)}</button>`).join("")}
    </div></div>`;
}

function effectFeedback(m) {
  if (!m.items.length) return "";
  const multiple = m.items.length > 1;
  return `<details class="effect-feedback chat-feedback ds-group ds-card" data-detail-key="feedback-${esc(m.job)}">
    <summary${multiple ? ' class="multi"' : ""}>${DSUI.icon.right}<span>${tr("スキルの評価（任意）")}</span>
      <span class="feedback-name">${esc(m.items[0].name)}</span>${multiple ? `<small>+${m.items.length - 1}</small>` : ""}</summary>
    ${m.items.map(i=>effectForm(m.job,i.key,multiple ? i.name : "")).join("")}
    <a href="#/toolbox?effects=1">${I.chart}${tr("スキルの効果")}</a></details>`;
}

document.addEventListener("click", async e => {
  const btn = e.target.closest("[data-vote], [data-reason]");
  const group = btn?.closest("[data-vote-request]");
  if (!group || group.inert) return;
  const {voteRequest:request, voteKey:key} = group.dataset;
  let rating = btn.dataset.vote ?? "rework";
  const previous = group.querySelector("[data-reason][aria-pressed=true]")?.dataset.reason || "";
  let reason = rating === "rework" ? previous : "";
  if (btn.dataset.reason) reason = btn.dataset.reason === previous ? "" : btn.dataset.reason;
  group.inert = true;
  try {
    const saved = await api("/api/chat",{action:"skill-rating",request,key,rating,reason,revision:Number(group.dataset.revision)});
    const revision = saved.revision ?? Number(group.dataset.revision);
    if (saved.conflict) ({rating,reason} = saved);
    group.dataset.revision = revision;
    if (reason && saved.reason !== reason) {
      throw new Error(tr("評価のみ保存しました。更新の反映後に理由を選び直してください。"));
    }
    effectVotes.set(request+":"+key,{vote:rating, reason, revision});
    group.querySelectorAll("[data-vote]").forEach(b=>{
      if (b.dataset.vote) b.setAttribute("aria-pressed", String(b.dataset.vote === rating));
      else b.hidden = !rating;
    });
    group.querySelector("[data-reasons]").hidden = rating !== "rework";
    group.querySelectorAll("[data-reason]").forEach(b=>b.setAttribute("aria-pressed", String(b.dataset.reason === reason)));
    group.inert = false;
    (btn.hidden ? group.querySelector("[data-vote]") : btn).focus({preventScroll:true});
    document.querySelector("[data-effects]")?.dispatchEvent(new Event("reload"));
    toast(saved.conflict ? tr("別の画面で変更されたため、最新の回答を表示しました") : rating ? tr("評価を保存しました") : tr("評価を取り消しました"));
  } catch (err) { toast(err.message,"err"); }
  finally { group.inert = false; }
});

function effectComparison(c, place, expanded=false) {
  const states = {missing:"記録期間が不足", edited:"別の変更または復元あり", version:"版を確認できません",
    pending:"集計中", few:"回答不足", detected:"変更日時が不明のため版別の件数のみ表示", unlinked:"コピー先を確認できません"};
  const detected = c.state==="detected";
  const reasons = v => {
    const items = Object.entries(v.reasons || {});
    const missing = v.rework - items.reduce((sum,[,n])=>sum+n,0);
    const labels = items.map(([k,n])=>tr(effectReasons[k])+" "+n);
    if (missing) labels.push(tr("理由未選択")+" "+missing);
    return labels.join(" / ");
  };
  const lines = (label,v) => `<div>${tr(label,{0:c.days})} · ${tr("評価済み")} ${v.rated} / ${tr("手直しが必要")} ${v.rework}</div>`;
  const pair = () => {
    if (detected) return lines("前の版",c.before)+lines("後の版",c.after);
    const show = c.state==="few" ? lines : stat;
    return show(c.direct ? "変更前{0}日" : "採用前{0}日",c.before)+show(c.direct ? "変更後{0}日" : "採用後{0}日",c.after);
  };
  const stat = (label,v) => `<div class="ds-row effect-stat"><span>${tr(label,{0:c.days || 7})}</span>
    <span class="ds-track" aria-hidden="true">${v.rated ? `<i style="width:${100*v.rework/v.rated}%"></i>` : ""}</span>
    <b>${effectRate(v.rework,v.rated)}</b><small>${tr("回答率")} ${effectRate(v.rated,v.eligible)}</small></div>`;
  const kind = detected ? tr("変更を検出") : c.direct ? tr("直接編集") : c.copied ? tr("自分用コピー") : tr("採用");
  return `<section class="effect-comparison" data-change="${esc(c.id)}">
    <div class="ah-meta"><b>${kind}</b> · ${detected ? esc(effectStamp(c.start))+" – " : ""}${esc(effectStamp(c.at))} · ${esc(c.agent)} · ${esc(place(c.area))} · ${effectSource(c.source)}</div>
    ${c.before ? pair() : ""}
    ${c.before && (reasons(c.before)||reasons(c.after)) ? `<details ${expanded?"open":""}><summary>${tr("手直しの理由")}</summary>
      <div>${tr("前の版")} · ${reasons(c.before)||"—"}</div><div>${tr("後の版")} · ${reasons(c.after)||"—"}</div></details>` : ""}
    <b>${c.state==="ok" ? tr("手直し率の差 {0} ポイント",{0:(c.delta>0?"+":"")+c.delta}) : c.needed ? tr("比較まであと{0}件",{0:c.needed}) : tr(states[c.state])}</b>
    ${c.excluded ? ` · ${tr("除外")} ${c.excluded}` : ""}
    <div><a href="#/ai-history?view=skills&version=${encodeURIComponent(c.id)}">${tr("記憶と操作履歴でこの変更を見る")} →</a></div></section>`;
}

function effectRow(row, place, duplicate) {
  const a = row.auto, t = row.total;
  const available = row.recent.filter(r=>!r.outcome || r.outcome==="complete").length;
  const reasons = Object.entries(row.reasons || {}).sort((a,b)=>b[1]-a[1])
    .map(([reason,n])=>tr(effectReasons[reason])+" "+n);
  const unspecified = t.rework - Object.values(row.reasons || {}).reduce((sum,n)=>sum+n,0);
  if (unspecified) reasons.push(tr("理由未選択")+" "+unspecified);
  return `<details class="effect-row" data-effect-key="${esc(row.key)}">
    <summary class="effect-grid"><strong>${esc(row.name)}${duplicate ? " · "+esc(row.key.slice(0,5)) : ""}</strong>
      <span>${row.selected}</span><span>${effectRate(a.used,a.total)}</span>
      <span>${effectRate(t.rework,t.rated)}</span><span>${effectRate(t.rated,t.eligible)}</span></summary>
    <div class="effect-body"><div>
      <h3>${tr("利用の内訳")}</h3>
      <p>${tr("自動選択のみ")} · ${tr("利用確認")} ${a.used} / ${tr("未使用")} ${a.unused} / ${tr("不明")} ${a.unknown}</p>
      <p>${tr("全経路")} · ${Object.entries(row.sources).map(([s,n])=>effectSource(s)+" "+n).join(" / ")}
        · ${tr("参照・呼び出し")} ${t.refs}</p>
      ${t.rework ? `<h3>${tr("手直しの理由")} · ${t.rework}</h3><p>${reasons.join(" / ")}</p>` : ""}
      <a href="#/ai-history?view=skills&skill=${encodeURIComponent(row.name)}">${tr("スキルの変更履歴と復元")} →</a>
      </div><div><h3>${tr("改善前後の手直し率")}</h3>
      ${row.comparisons.map(c=>effectComparison(c,place)).join("") || tr("比較できる変更はありません")}</div>
      <details data-recent ${available?"":"hidden"}><summary>${tr("評価を確認・変更")} · ${available}</summary></details>
    </div></details>`;
}

function drawEffectEntries(rows,place) {
  return rows.map(({row,r,id})=>`<article data-entry="${esc(id)}">
      <div class="ah-actions"><b>${esc(row.name)}</b>
        <small>${esc(effectStamp(r.at))} · ${esc(r.agent)} · ${esc(place(r.area))} · ${r.version ? tr("版 {0}",{0:esc(r.version.slice(0,7))}) : tr("版不明")}</small>
        ${r.rating ? `<small>${tr("回答済み")}</small>` : r.needed ? `<small>${tr("比較まであと{0}件",{0:r.needed})}</small>` : ""}
      </div>
      <details data-original><summary>${tr("元の依頼")}</summary><div dir="auto"></div></details>
      ${effectForm(r.rid,row.key,"",r.rating,r.reason,r.revision)}</article>`).join("");
}

// Freeze the visible list while voting, so the reason buttons and undo stay in place.
function effectQueue(data, place, previous) {
  if (!data.enabled) return "";
  const all = data.rows.flatMap(row=>row.recent.filter(r=>r.outcome==="complete")
    .map(r=>({row,r,id:r.rid+":"+row.key})));
  const byDate = (a,b)=>b.r.at-a.r.at;
  const pending = all.filter(x=>!x.r.rating), held = all.filter(x=>x.r.rating==="used");
  const picks = new Map();
  pending.sort((a,b)=>(a.r.needed || Infinity)-(b.r.needed || Infinity));
  for (const x of pending) if (!picks.has(x.row.key)) picks.set(x.row.key,x);
  const modes = [["pending",pending,[...picks.values()].slice(0,3),"未評価"],["held",held,held.slice().sort(byDate).slice(0,3),"保留"]];
  return modes.map(([mode,list,top,label])=>{
    const old = previous.querySelector(`[data-queue="${mode}"][open]`);
    if (!old && !list.length) return "";
    const index = old && new Map(all.map(x=>[x.id,x]));
    const kept = old && [...old.querySelectorAll("[data-entry]")].map(el=>index.get(el.dataset.entry)).filter(Boolean);
    const expanded = old?.dataset.expanded==="1";
    return `<details class="ds-card effect-feedback" data-queue="${mode}" data-expanded="${expanded?1:0}" ${old?"open":""}>
      <summary>${tr(label)} · ${list.length}</summary>
      <div data-entries>${drawEffectEntries(kept || top,place)}</div>
      ${!expanded && list.length>top.length ? `<button class="btn sm" data-all>${tr("すべて見る")}</button>` : ""}</details>`;
  }).join("");
}

function bindEffectQueue(root, data, place) {
  for (const queue of root.querySelectorAll("[data-queue]")) {
    queue.ontoggle = ()=>{
      if (queue.open || !queue.isConnected) return;
      const mode = queue.dataset.queue;
      const container = root.querySelector("[data-queues]");
      const fresh = document.createElement("div");
      fresh.innerHTML = effectQueue(data,place,container);
      const replacement = fresh.querySelector(`[data-queue="${mode}"]`);
      if (replacement) queue.replaceWith(replacement);
      else queue.remove();
      bindEffectQueue(root,data,place);
      (replacement?.querySelector("summary") || root.querySelector("[data-refresh]")).focus({preventScroll:true});
    };
    const more = queue.querySelector("[data-all]");
    if (more) more.onclick = ()=>{
      const entries = queue.querySelector("[data-entries]");
      const ids = new Set([...entries.children].map(el=>el.dataset.entry));
      const list = data.rows.flatMap(row=>row.recent.map(r=>({row,r,id:r.rid+":"+row.key})))
        .filter(x=>ids.has(x.id) || (x.r.outcome==="complete" && (queue.dataset.queue==="held" ? x.r.rating==="used" : !x.r.rating)));
      entries.innerHTML = drawEffectEntries(list.sort((a,b)=>b.r.at-a.r.at),place);
      queue.dataset.expanded = "1";
      more.remove();
      queue.querySelector("summary").focus({preventScroll:true});
    };
  }
}

function effectTrends(data) {
  if (!data.trends?.length) return DSUI.empty(tr("測定したスキルはまだありません"));
  const names = new Map();
  for (const row of data.trends) names.set(row.name,(names.get(row.name)||0)+1);
  const since = data.since && new Date(data.since*1000).toLocaleDateString(document.documentElement.lang);
  return `<div class="ds-card effect-table">
    <div class="effect-top"><b>${tr("引き渡し / 評価済み / 手直し")}</b>
      ${since ? `<span>${tr("測定開始 {0}",{0:esc(since)})}</span>` : ""}
      <span>${tr("— は記録なし")}</span></div>
    <table class="effect-trends"><thead><tr><th scope="col">${tr("スキル")}</th>
      ${["過去60〜89日","過去30〜59日","直近30日"].map(label=>`<th scope="col">${tr(label)}</th>`).join("")}</tr></thead>
      <tbody>${data.trends.map(row=>`<tr><th scope="row">${esc(row.name)}${names.get(row.name)>1 ? " · "+esc(row.key.slice(0,5)) : ""}</th>
        ${row.buckets.slice().reverse().map(b=>`<td>${b.total ? `${b.total} / ${b.rated} / ${b.rated ? b.rework : "—"}` : "—"}</td>`).join("")}</tr>`).join("")}</tbody></table>
    </div>`;
}

let focusSkillTab = false;

function skillEffectsAfter({el}) {
  const root = el.querySelector("[data-effects]");
  const tabs = el.querySelector("[data-skill-tabs]");
  if (tabs) {
    DSUI.tabs(tabs, {
      items:[{value:"list",label:tr("スキル一覧")},{value:"effects",label:tr("効果測定")}],
      value:root ? "effects" : "list",
      onChange(value) {
        focusSkillTab = true;
        location.hash = value==="effects" ? "#/toolbox?effects=1" : "#/toolbox";
      }
    });
    if (focusSkillTab) tabs.querySelector('[aria-selected=true]').focus({preventScroll:true});
    focusSkillTab = false;
  }
  if (!root || root.dataset.ready) return;
  root.dataset.ready = "1";
  let agent="", area="", period="recent", seq=0;
  const version = new URLSearchParams(location.hash.split("?")[1]).get("version");
  root.addEventListener("toggle", async e=>{
    const d = e.target;
    if (!d.matches("[data-original][open]")) return;
    const body = d.querySelector("div");
    const [effect_source,key] = d.closest("[data-entry]").dataset.entry.split(":");
    body.textContent = tr("読み込み中…");
    try {
      const res = await api("/api/chat?ai_history=1&"+new URLSearchParams({effect_source,key}));
      body.textContent = res.text || tr("元の依頼を確認できません");
      if (res.reply) body.textContent += "\n\n"+tr("回答")+"\n"+res.reply;
    } catch { body.textContent=tr("元の依頼を確認できません"); }
  },true);
  async function reload() {
    const id=++seq;
    root.setAttribute("aria-busy","true");
    try {
      const data=await api("/api/chat?ai_history=1&effects=1&"+new URLSearchParams({agent, area}));
      if (!root.isConnected || seq!==id) return;
      const focusedButton = document.activeElement;
      const focused = root.contains(focusedButton) ? focusedButton.closest("[data-vote-request]") : null;
      const opened = new Set([...root.querySelectorAll(".effect-row[open]")].map(d=>d.dataset.effectKey));
      const votes = new Set([...root.querySelectorAll("[data-recent][open]")].map(d=>d.closest(".effect-row").dataset.effectKey));
      const helpOpen = root.querySelector(".ah-help-btn")?.getAttribute("aria-expanded")==="true";
      const t=data.totals, selected=t.selected||0;
      const place = p=>data.areas[p] ? tr("ワークスペース") : (data.labels[p]||tr("作業フォルダ"))+" · "+p.slice(0,5);
      root.classList.toggle("effect-paused",!data.enabled);
      const selectedChanges = version && data.rows.flatMap(row=>row.comparisons.filter(c=>c.id===version)
        .map(c=>`<div class="ds-card effect-body"><h3>${esc(row.name)}</h3><div>${effectComparison(c,place,true)}</div></div>`));
      root.innerHTML=`<div class="ds-bar ah-filters">${version ? `<span>${tr("直近30日")}</span>` : '<div data-period></div>'}
        <div data-ah-filter="agent"></div><div data-ah-filter="area"></div>
        <button class="btn sm" data-refresh>${I.refresh}${tr("更新")}</button>
        <button class="btn sm" data-measure>${data.enabled?tr("測定を停止"):tr("測定を再開")}</button>
        ${ahHelpButton("集計の見方", "ah-effects-help")}</div>
        <div hidden class="ah-meta ah-help" id="ah-effects-help">
          <p>${tr("利用確認は、自動で選んだスキルのうち、使ったと回答した割合です。未回答は不明として扱います。")}</p>
          <p>${tr("手直し率と回答率には、本人や AI が選んだスキルも含みます。手直し率は評価済みの回答から計算します。")}</p>
          <p>${tr("採用前後の各7日で評価が足りないときは、記録がそろえば各14日で比べます。どちらも評価10件以上、回答率50%以上で差を表示します。依頼内容によっても結果は変わります。")}</p>
          <p>${tr("このPCだけに明細は30日、日別件数は90日保存。測定を止めても自動選択と復元は使えます。")}</p>
        </div>
        ${version ? `<p><a href="#/toolbox?effects=1">← ${tr("効果測定")}</a> · ${tr("選択した変更の前後")}</p>
          ${selectedChanges.join("") || DSUI.empty(tr("この変更の測定記録はありません"))}` : period==="trends" ? effectTrends(data) : `
        <div data-queues>${effectQueue(data,place,root)}</div>
        <div class="ds-card effect-table"><div class="effect-top"><b>${tr("自動選択率")}　${effectRate(selected,selected+(t.none||0))}</b>
          ${[["none","候補なし"],["off","オフ"],["skip","対象外"],["failed","判定失敗"],["failedDelivery","引き渡し失敗"]]
            .filter(([key])=>t[key]).map(([key,label])=>`<span>${tr(label)} ${t[key]}</span>`).join("")}</div>
        <div class="effect-grid effect-head"><span>${tr("スキル")}</span><span>${tr("選択数")}</span><span>${tr("利用確認")}</span>
        <span>${tr("手直し率")}</span><span>${tr("回答率")}</span></div>
        ${data.rows.map(row=>effectRow(row,place,data.rows.some(other=>other!==row && other.name===row.name))).join("") || DSUI.empty(tr("測定したスキルはまだありません"))}</div>`}`;
      if (!version) DSUI.pick(root.querySelector("[data-period]"), {
        label:tr("集計期間"), value:period, items:[
          {value:"recent",name:tr("直近30日")},{value:"trends",name:tr("90日の推移")}
        ], async onChange(value) {
          period=value;
          await reload();
          if (document.activeElement===document.body) root.querySelector("[data-period] .ds-pick-btn")?.focus({preventScroll:true});
        }
      });
      ahFilter(root,"agent","AI",data.agents,agent,String,v=>{ root.querySelector("[data-queues]")?.replaceChildren(); agent=v; return reload(); });
      ahFilter(root,"area","作業範囲",Object.keys(data.areas),area,place,v=>{ root.querySelector("[data-queues]")?.replaceChildren(); area=v; return reload(); });
      ahBindHelp(root,helpOpen);
      bindEffectQueue(root,data,place);
      root.querySelectorAll(".effect-row").forEach((d,i)=>{
        const row=data.rows[i], recent=d.querySelector("[data-recent]");
        d.open=opened.has(row.key);
        const show=()=>{
          if (!recent.open || recent.children.length>1) return;
          recent.insertAdjacentHTML("beforeend",row.recent.filter(r=>!r.outcome || r.outcome==="complete").map(r=>effectForm(r.rid,row.key,
            effectStamp(r.at)+" · "+r.agent+" · "+effectSource(r.source)+" · "+(r.version?r.version.slice(0,7):tr("版不明")),r.rating,r.reason,r.revision)).join(""));
        };
        recent.inert=!data.enabled;
        recent.ontoggle=show;
        if (votes.has(row.key)) { recent.open=true; show(); }
      });
      if (focused) {
        const mode = focused.closest("[data-queue]")?.dataset.queue;
        const target = [...root.querySelectorAll(mode ? `[data-queue="${mode}"] [data-vote-request]` : "[data-recent] [data-vote-request]")].find(el=>
          el.dataset.voteRequest===focused.dataset.voteRequest && el.dataset.voteKey===focused.dataset.voteKey);
        const index = [...focused.querySelectorAll("button")].indexOf(focusedButton);
        target?.querySelectorAll("button")[index]?.focus({preventScroll:true});
      }

      root.querySelector("[data-refresh]").onclick=reload;
      root.querySelector("[data-measure]").onclick=async e=>{
        e.currentTarget.disabled=true;
        try { await api("/api/chat",{action:"skill-measure",enabled:!data.enabled}); }
        catch (err) { toast(err.message,"err"); }
        reload();
      };
    } catch (err) {
      if (!root.isConnected || seq!==id) return;
      if (root.querySelector("[data-queues]")) return toast(err.message,"err");
      root.innerHTML=`<p role="alert">${esc(err.message)}</p><button class="btn">${tr("再試行")}</button>`;
      root.querySelector("button").onclick=reload;
    } finally {
      if (seq===id) root.removeAttribute("aria-busy");
    }
  }
  root.addEventListener("reload",reload);
  reload();
}
