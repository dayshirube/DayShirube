"use strict";

function ahHelpButton(title, id) {
  return `<button type="button" class="ds-btn sm ghost ah-help-btn" aria-expanded="false" aria-controls="${id}">${tr(title)}${DSUI.icon.down}</button>`;
}

function ahBindHelp(root, open = false) {
  const button = root.querySelector(".ah-help-btn");
  const note = root.querySelector(".ah-help");
  note.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  button.onclick = () => {
    note.hidden = !note.hidden;
    button.setAttribute("aria-expanded", String(!note.hidden));
  };
}

// Keep both screens' menus within the viewport, including when labels are long.
function ahFilter(root, key, title, values, current, format, onChange) {
  const selector = `[data-ah-filter="${key}"]`;
  const slot = root.querySelector(selector);
  const items = [...new Set([...values, current].filter(Boolean))].map(value=>({value, name:format(value)}));
  items.unshift({value:"", name:tr("すべて")});
  DSUI.pick(slot, {cap:tr(title), label:tr(title), items, value:current, async onChange(value) {
    await onChange(value);
    if (document.activeElement===document.body) root.querySelector(selector+" .ds-pick-btn")?.focus({preventScroll:true});
  }});
  slot.addEventListener("focusin", () => {
    if (!slot.classList.contains("open")) return;
    const menu = slot.querySelector(".ds-pick-menu");
    const room = document.documentElement.clientWidth - slot.getBoundingClientRect().left - 16;
    menu.style.left = Math.min(0, room - menu.offsetWidth) + "px";
  });
}

function viewAiHistory() {
  return `${agentPageHead("ai-history")}
    <section class="ah" data-history><p role="status">${tr("読み込み中…")}</p></section>`;
}

function aiHistoryAfter({ el }) {
  const root = el.querySelector("[data-history]");
  if (!root || root.dataset.ready) return;
  root.dataset.ready = "1";
  const thread = new URLSearchParams(location.hash.split("?")[1]).get("thread");
  const labels = {
    skills: "スキルの変更", skill_edit: "直接編集", skill_adopt: "手動採用", skill_auto: "自動採用", skill_restore: "スキルの復元",
    today: "今日 AI が覚えたこと", active: "現在有効な決定", operations: "操作・承認", all: "すべて",
    decision: "決定の登録", replace: "決定の置き換え", drop: "決定の取り消し", worklog: "作業ログ",
    harness: "編集後の検査", incomplete: "検査未完了",
    approval: "確認の依頼", pending: "確認待ち", allowed: "許可", denied: "拒否", closed: "中断",
    expired: "期限切れ", reused: "以前の許可を使用", success: "成功", failed: "失敗", unknown: "結果不明",
    pc: "PC", phone: "連携スマホ", once: "今回のみ", thread: "この会話", session: "再起動まで",
    send: "外部送信・公開", network: "通信", write: "書き込み", delete: "削除", run: "コマンド実行",
    admin: "管理者権限", permission: "権限変更", install: "インストール", move: "移動", discard: "変更の破棄", stop: "停止", commit: "コミット",
  };
  const label = k => Object.hasOwn(labels, k) ? tr(labels[k]) : "";
  const date = at => new Date(at * 1000);
  const day = at => date(at).toLocaleDateString("sv-SE");
  const stamp = at => date(at).toLocaleString(document.documentElement.lang, {month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
  const who = a => ({claude:"Claude",codex:"Codex","bridge-ai":"DayShirube AI"})[a] || a || tr("記録者不明");
  const query = new URLSearchParams(location.hash.split("?")[1]);
  const skillView = query.get("view") === "skills";
  let version = query.get("version");
  let tab = skillView ? "skills" : thread ? "all" : "active", selected = "", groups = [], data, loading = false;
  const filters = { agent:"", project:"", task:"", state:"", day:"", send:false, skill:query.get("skill") || "" };

  function organize() {
    const map = new Map();
    function get(ctx, fallback) {
      const key = ctx.request || fallback;
      if (!map.has(key)) map.set(key, {key, thread:ctx.thread, rows:[], events:[], skills:[], at:0});
      const g = map.get(key);
      g.thread ||= ctx.thread;
      return g;
    }
    for (const r of data.decisions) {
      const ctx = r.history || {}, g = get(ctx, ctx.op || r.id);
      g.rows.push(r);
      g.at = Math.max(g.at, ctx.at || Date.parse(r.date + "T00:00:00") / 1000 || 0);
    }
    for (const e of data.events) {
      const g = get(e, e.op);
      g.events.push(e);
      g.at = Math.max(g.at, e.at);
    }
    for (const v of data.skills || []) {
      const e = data.events.find(e=>e.op===v.id && ["skill_auto","skill_adopt","skill_edit"].includes(e.kind));
      const g = get(e || {}, v.id);
      g.skills.push(v);
      g.at = Math.max(g.at, v.at);
    }
    groups = [...map.values()].filter(g => !thread || g.thread === thread).sort((a,b) => b.at - a.at);
  }

  function summary(e) {
    const details = [e.target === "tool" ? "" : e.target, ...e.effects.map(label)].filter(Boolean);
    const approved = ["allowed","reused"].includes(e.state);
    const denied = ["denied","expired","closed"].includes(e.state);
    const result = approved ? tr("実行結果不明") : denied ? tr("未実行") : "";
    const status = e.state === "started" ? (e.kind === "approval" ? tr("確認の依頼") : tr("開始")) :
      e.state === "pending" && e.kind !== "approval" ? tr("実行中") : label(e.state);
    return [e.kind === "approval" ? "" : label(e.kind), ...details, status, label(e.via), label(e.scope), result].filter(Boolean).join(" · ");
  }

  function decision(r) {
    const ctx = r.history || {};
    const state = r.dropped ? tr("取り消し済み") : r.replaced ? tr("置き換え済み") + " " + r.replaced : tr("有効");
    return `<article data-ah-row="${esc(r.id)}"><div class="ah-meta"><b>${esc(state)}</b> ${esc(r.id)} · ${esc(r.project)}
      ${r.task ? `<button class="btn sm" data-ah-task="${esc(r.task)}">${esc(r.task)}</button>` : ""}</div>
      <h3>${esc(r.text)}</h3>
      ${r.why ? `<p>${esc(r.why)}</p>` : ""}
      <p class="ah-meta">${esc(who(ctx.agent))} · ${esc(ctx.at ? date(ctx.at).toLocaleString() : r.date)}</p>
      ${r.source ? `<p>${tr("出典")} · ${esc(r.source)}</p>` : ""}
      <div class="ah-actions">${ctx.thread ? `<button class="btn sm" data-ah-source>${tr("元の発言へ")}</button>` : `<small>${tr("元の会話の記録なし")}</small>`}
      ${r.active ? `<button class="btn sm" data-ah-edit="replace">${tr("置き換える")}</button>
        <button class="btn sm" data-ah-edit="drop">${tr("今後使わない")}</button>` : ""}</div>
      <div data-ah-origin></div><div data-ah-form></div></article>`;
  }

  function detail(g) {
    const events = g.events.map(e => {
      const original = e.kind === "approval" && e.prior && data.events.find(x => x.op === e.prior && x.state === "allowed");
      const actor = !e.agent && e.kind.startsWith("skill_") ? "" : " · " + esc(who(e.agent));
      return `<li><span class="ah-meta">${esc(stamp(e.at))}${actor}</span>
        <div>${esc(summary(e))}</div>
        ${original ? `<small>${tr("元の許可")} · ${esc(stamp(original.at))} · ${esc(label(original.via))}</small>` : ""}</li>`;
    }).join("");
    return `${g.thread ? `<a class="btn sm" href="#/chat?session=${encodeURIComponent(g.thread)}">${tr("会話を開く")}</a>` : ""}
      ${g.skills.map(ahSkillCard).join("")}
      ${g.rows.map(decision).join("")}
      ${events ? `<h3>${tr("操作・承認")}</h3><ol>${events}</ol>` : g.skills.length ? "" : `<p class="ah-meta">${g.at && Date.now()/1000 - g.at >= 2592000 ? tr("保存期間外") : tr("操作記録なし")}</p>`}`;
  }

  function paint() {
    const today = day(Date.now()/1000);
    const rows = groups.flatMap(g => g.rows), events = groups.flatMap(g => g.events);
    const targets = g => [...g.rows.map(r => r.task), ...g.events.filter(e => e.kind === "worklog").map(e => e.target)];
    const projects = g => [...g.rows.map(r => r.project), ...targets(g).map(t => BY_ID[t]?.project?.id)];
    const agents = g => [...g.rows.map(r => r.history?.agent),...g.events.map(e => e.agent)].filter(Boolean);
    const skills = groups.flatMap(g=>g.skills);
    const fresh = r => r.history?.at && day(r.history.at) === today;
    const counts = {today:rows.filter(fresh).length, active:rows.filter(r=>r.active).length,
      operations:new Set(events.map(e=>e.op)).size, skills:skills.length, all:groups.length};
    const shown = groups.filter(g =>
      (tab === "all" || (tab === "skills" ? g.skills.length : tab === "operations" ? g.events.length : g.rows.some(tab === "today" ? fresh : r=>r.active))) &&
      (!filters.skill || g.skills.some(v=>v.skill===filters.skill)) &&
      (!filters.agent || agents(g).includes(filters.agent)) && (!filters.task || targets(g).includes(filters.task)) &&
      (!filters.project || projects(g).includes(filters.project)) &&
      (!filters.day || g.events.some(e=>day(e.at)===filters.day) || g.skills.some(v=>day(v.at)===filters.day) || g.rows.some(r=>(r.history?.at ? day(r.history.at) : r.date) === filters.day)) &&
      (!filters.state || g.events.some(e=>e.state===filters.state)) &&
      (!filters.send || g.events.some(e=>e.effects.includes("send"))));
    const current = shown.find(g=>g.skills.some(v=>v.id===version)) || shown.find(g=>g.key===selected) || shown[0];
    version = null;
    selected = current?.key || "";
    const menus = tab === "skills" ? [["skill","スキル",skills.map(v=>v.skill),String]] : [
      ["project","プロジェクト",groups.flatMap(projects),String],
      ["task","タスク",groups.flatMap(targets),String],
      ["agent","AI",groups.flatMap(agents),who],
      ["state","結果",events.map(e=>e.state).filter(s=>s!=="started"),label],
    ];
    root.innerHTML = `<div data-ah-tabs aria-label="${tr("記憶と操作履歴")}"></div>
      <div class="ds-bar ah-filters">
      ${menus.map(([key])=>`<div data-ah-filter="${key}"></div>`).join("")}
      <input class="ds-input" aria-label="${tr("日付")}" type="date" value="${esc(filters.day)}">
      ${tab === "skills" ? "" : `<label class="ds-check"><input type="checkbox" ${filters.send?"checked":""}> ${label("send")}</label>`}
      <button class="btn sm" data-ah-refresh>${I.refresh}${tr("更新")}</button>
      ${thread ? `<a href="#/ai-history">${tr("この会話の絞り込みを解除")}</a>` : ""}
      ${ahHelpButton("履歴について", "ah-history-help")}</div>
      <p hidden class="ah-meta ah-help" id="ah-history-help">${tab === "skills" ? tr("手動採用と直接編集は合わせて20件、自動採用は20件まで保存します。外部での変更は検出のみです。") : tr("操作はこの端末の直近30日間。承認後の実行結果を取得できない場合があります。")}</p>
      ${data.warning ? `<p role="alert">${tr("履歴の一部を記録または表示できませんでした")}</p>` : ""}
      ${!current ? DSUI.empty(tr("該当する記録はありません")) :
      `<div class="ds-card ah-grid"><div class="ah-list">${shown.map((g,i)=>{
        const e = g.events.at(-1);
        const v = g.skills.find(s=>!filters.skill || s.skill===filters.skill);
        const title = v ? v.skill : g.rows[0]?.text || summary(e);
        const by = v?.detected ? tr("変更を検出") : v?.direct ? tr("直接編集") : v ? label(v.automatic ? "skill_auto" : "skill_adopt") : [...new Set(agents(g).map(who))].join(" / ") || (e?.kind==="skill_restore" ? label(e.kind) : who(""));
        const subtitle = v ? v.summary : [g.rows[0]?.task || g.rows[0]?.project,
          e && label(e.kind) + " · " + label(e.state)].filter(Boolean).join(" ");
        return `<button class="ds-item${g===current ? " on" : ""}" data-ah-select="${i}" aria-pressed="${g===current}"><small>${esc(stamp(g.at))} · ${esc(by)}${v?.reverted ? " · " + tr("戻し済み") : ""}</small>
          <strong>${esc(title)}</strong>${subtitle && subtitle !== title ? `<small>${esc(subtitle)}</small>` : ""}</button>`;
      }).join("")}</div><section class="ah-detail">${detail(current)}</section></div>`}`;
    const tabs = root.querySelector("[data-ah-tabs]");
    DSUI.tabs(tabs, {
      items:Object.entries(counts).map(([value,count])=>({value,count,label:label(value)})), value:tab,
      onChange(next) {
        if ([tab,next].includes("skills")) Object.assign(filters,{agent:"",project:"",task:"",state:"",send:false,skill:""});
        tab = next;
        paint();
        root.querySelector('[data-ah-tabs] [aria-selected=true]').focus({preventScroll:true});
      }
    });
    for (const [key,title,values,format] of menus) {
      ahFilter(root,key,title,values,filters[key],format,value=>{ filters[key]=value; paint(); });
    }
    ahBindHelp(root);
    ahSkillPreview(root, load);
    root.querySelectorAll("[data-ah-select]").forEach((b,i)=>b.onclick=()=>{
      selected = shown[i].key;
      root.querySelectorAll("[data-ah-select]").forEach(x=>{
        x.classList.toggle("on",x===b);
        x.setAttribute("aria-pressed",String(x===b));
      });
      const panel = root.querySelector(".ah-detail");
      panel.innerHTML = detail(shown[i]);
      ahSkillPreview(panel, load);
      panel.scrollTop = 0;
    });
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      data = await api("/api/chat?ai_history=1");
      organize();
      paint();
    } catch (err) {
      root.innerHTML = `<p role="alert">${esc(err.message)}</p><button class="btn" data-ah-refresh>${tr("再試行")}</button>`;
    } finally { loading = false; }
  }

  root.onchange = e => {
    if (e.target.type === "date") filters.day = e.target.value;
    else if (e.target.type === "checkbox") filters.send = e.target.checked;
    else return;
    paint();
  };
  root.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button) return;
    const d = button.dataset;
    if ("ahRefresh" in d) return load();
    const article = button.closest("[data-ah-row]");
    if (!article) return;
    const r = data.decisions.find(x=>x.id===article.dataset.ahRow);
    const form = article.querySelector("[data-ah-form]");
    if (d.ahTask) return BY_ID[d.ahTask] ? openTask(d.ahTask) : toast(tr("タスクが見つかりません"),"warn");
    if (d.ahEdit) {
      const replace = d.ahEdit === "replace";
      form.innerHTML = `<p>${tr("次の会話からこの決定を渡さなくなります。過去の操作は戻りません。")}</p>
        ${replace ? `<textarea class="ds-input" maxlength="160" aria-label="${tr("新しい決定")}">${esc(r.text)}</textarea><input class="ds-input" placeholder="${tr("理由")}" aria-label="${tr("理由")}">` : ""}
        <div class="ah-actions"><button class="btn" data-ah-confirm="${d.ahEdit}">${replace ? tr("置き換えを確定") : tr("取り消しを確定")}</button>
        <button class="btn" data-ah-cancel>${tr("キャンセル")}</button></div>`;
      form.querySelector("textarea,button").focus();
    }
    if ("ahCancel" in d) form.innerHTML = "";
    try {
      if ("ahSource" in d) {
        const src = await api("/api/chat?ai_history=1&decision="+encodeURIComponent(r.id));
        article.querySelector("[data-ah-origin]").textContent = src.text || tr("元の発言を特定できません");
      }
      if (d.ahConfirm) {
        button.disabled = true;
        await api("/api/chat",{action:"history-"+d.ahConfirm,id:r.id,version:r.version,
          text:form.querySelector("textarea")?.value,why:form.querySelector("input")?.value});
        toast(tr("決定を更新しました"));
        await load();
      }
    } catch (err) { button.disabled = false; toast(err.message,"warn"); }
  });
  load();
}
