/* Draft suggestions locally. The user reviews the text and destination before enqueueing. */
"use strict";
for (const [key, [en, ...rest]] of Object.entries({
  "タスクからの候補": ["Task suggestions","任务建议","任務建議","작업 제안","Gợi ý công việc","Tareas sugeridas","Tarefas sugeridas","Aufgabenvorschläge","Tâches suggérées"],
  "依頼文を確認": ["Review request","查看请求","查看請求","요청 확인","Xem yêu cầu","Revisar solicitud","Revisar pedido","Auftrag prüfen","Vérifier la demande"],
  "7日間隠す": ["Hide for 7 days","隐藏7天","隱藏7天","7일간 숨기기","Ẩn 7 ngày","Ocultar 7 días","Ocultar por 7 dias","7 Tage ausblenden","Masquer 7 jours"],
  "2つのAIで調査と検証": ["Research and verify with two AIs","双 AI 调查与验证","雙 AI 調查與驗證","두 AI로 조사 및 검증","Hai AI nghiên cứu và xác minh","Investigar y verificar con dos IA","Pesquisar e verificar com duas IAs","Zwei KIs für Recherche und Prüfung","Recherche et vérification par deux IA"],
  "初回の調査": ["Initial findings","初步调查","初步調查","첫 조사","Kết quả ban đầu","Investigación inicial","Pesquisa inicial","Erste Recherche","Recherche initiale"],
  "初回の結果だけ使う": ["Finish with first result","只用初步结果","只用初步結果","첫 결과만 사용","Chỉ dùng kết quả đầu","Usar solo el primer resultado","Usar só o primeiro resultado","Nur erstes Ergebnis nutzen","Garder le premier résultat"],
  "未判断": ["Pending","待定","待定","미정","Chờ quyết định","Pendiente","Pendente","Offen","En attente"],
  "担当別の採用率（14日間）": ["Adoption by AI (14 days)","各 AI 采纳率（14天）","各 AI 採用率（14天）","AI별 채택률 (14일)","Tỷ lệ dùng theo AI (14 ngày)","Uso por IA (14 días)","Uso por IA (14 dias)","Übernahme je KI (14 Tage)","Adoption par IA (14 jours)"],
  "チャットで進めた件数を、判断済みの件数で割った割合です。": ["Share continued in chat among decided results.","已决定的结果中在聊天继续的比例。","已決定的結果中在聊天繼續的比例。","결정된 결과 중 채팅으로 이어진 비율입니다.","Tỷ lệ tiếp tục trong chat trên số đã quyết định.","Proporción de resultados decididos que siguieron en el chat.","Parcela das decisões que seguiram no chat.","Anteil der im Chat weitergeführten Entscheidungen.","Part des résultats décidés poursuivis dans le chat."],
  "Claude CodeとCodexで分担します。依頼と初回の結果をもう一方にも渡します。各工程で空き枠を待ちます。": ["Claude Code and Codex share the request and initial findings. Each step waits for spare quota.","Claude Code 和 Codex 共享请求和初步结果。每步等待空闲额度。","Claude Code 和 Codex 共用請求和初步結果。各步等待可用額度。","Claude Code와 Codex가 요청과 첫 결과를 공유하고 단계마다 여유 한도를 기다립니다.","Claude Code và Codex chia sẻ yêu cầu và kết quả ban đầu. Mỗi bước chờ hạn mức.","Claude Code y Codex comparten la solicitud y el primer resultado. Cada paso espera cuota libre.","Claude Code e Codex compartilham o pedido e o primeiro resultado. Cada etapa aguarda cota livre.","Claude Code und Codex teilen Auftrag und Erstbefund. Jeder Schritt wartet auf freies Kontingent.","Claude Code et Codex partagent la demande et le premier résultat. Chaque étape attend du quota."],
  "関連資料と最近の変更を照合し、未確認点と根拠を最大3件挙げてください。": ["Compare documents against recent changes. List up to three gaps with evidence.","对照文档和近期变更，列出最多三个待核实点和依据。","對照文件和近期變更，列出最多三個待核實點和依據。","문서와 최근 변경을 비교해 미확인 사항과 근거를 최대 3개 제시하세요.","So sánh tài liệu với thay đổi gần đây. Nêu tối đa ba điểm cần kiểm tra và căn cứ.","Contrasta documentos y cambios recientes. Indica hasta tres dudas con pruebas.","Compare documentos e mudanças recentes. Liste até três dúvidas com evidências.","Vergleiche Unterlagen und Änderungen. Nenne bis zu drei offene Punkte mit Belegen.","Compare les documents aux modifications récentes. Cite trois points à vérifier au plus, avec preuves."],
  "関連資料を調べ、着手に必要な前提と最初の一手を根拠付きで整理してください。": ["Check related documents for prerequisites and a first step. Cite evidence.","查阅资料，列出前提、第一步及依据。","查閱資料，列出前提、第一步及依據。","자료를 살펴 전제 조건과 첫 단계를 근거와 함께 정리하세요.","Xem tài liệu, nêu điều kiện và bước đầu kèm căn cứ.","Consulta los documentos e indica requisitos y primer paso con pruebas.","Consulte os documentos e indique requisitos e o primeiro passo com evidências.","Prüfe die Unterlagen und nenne Voraussetzungen und ersten Schritt mit Belegen.","Consulte les documents et cite les prérequis et la première étape avec preuves."],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}

const sparePlans = (() => {
  const key = () => "spare-hide:" + D.root;
  const hidden = () => {
    try { return JSON.parse(localStorage.getItem(key())) || {}; } catch { return {}; }
  };
  function candidates(data) {
    const folders = chatFolders().filter(f => data.folders.some(x => x.path === f.path));
    const omit = hidden();
    const queued = [...data.items, ...data.results];
    return TASKS.filter(t => ["doing", "todo"].includes(t.status) && !t.kids?.some(c => ["doing","todo"].includes(c.status))
      && folders.some(f => f.pid === t.project.id) && !(omit[t.id] > Date.now())
      && !(data.recent || []).some(x => x.task === t.id)
      && !queued.some(x => x.message.startsWith(t.id + " ")))
      .sort((a,b) => String(a.due || "9999").localeCompare(String(b.due || "9999"))
        || Number(b.status === "doing") - Number(a.status === "doing")
        || Number(b.priority === "high") - Number(a.priority === "high"))
      .slice(0, 3).map(t => ({ id:t.id, title:t.title, due:t.due, doing:t.status === "doing",
        path:folders.find(f => f.pid === t.project.id).path }));
  }
  function message(x) {
      const prompt = x.doing ? tr("関連資料と最近の変更を照合し、未確認点と根拠を最大3件挙げてください。")
        : tr("関連資料を調べ、着手に必要な前提と最初の一手を根拠付きで整理してください。");
      return x.id + " " + x.title + "\n" + prompt;
  }
  function html(d) {
    const rows = candidates(d);
    if (!rows.length || SPARE.open) return "";
    return `<details open class="spare-suggestions"><summary style="cursor:pointer">${tr("タスクからの候補")} · ${rows.length}</summary>
      <ul class="bot-props">${rows.map(x => `<li class="bot-prop"><div style="min-width:0;overflow-wrap:anywhere">
        <b>${esc(x.id)} ${esc(x.title)}</b><div class="sub">${x.doing ? tr("レビュー") : tr("調査")} · ${esc(x.due || tr("期限なし"))}</div></div>
        <div class="bot-prop-act"><button class="btn sm" data-spare-plan="${esc(x.id)}">${tr("依頼文を確認")}</button>
        <button class="btn sm" data-ai-task="${esc(x.id)}">${tr("今すぐ依頼")}</button>
        <button class="btn sm" data-spare-hide="${esc(x.id)}">${tr("7日間隠す")}</button></div></li>`).join("")}</ul></details>`;
  }
  document.addEventListener("click", e => {
    const el = e.target.closest?.("[data-spare-plan],[data-spare-hide]");
    if (!el || !SPARE.data) return;
    const id = el.dataset.sparePlan || el.dataset.spareHide;
    const x = candidates(SPARE.data).find(r => r.id === id);
    if (!x) return;
    if (el.dataset.spareHide) {
      const keep = Object.fromEntries(Object.entries(hidden()).filter(([,until]) => until > Date.now()));
      const storageKey = key();
      try { localStorage.setItem(storageKey, JSON.stringify({...keep, [id]:Date.now()+7*86400000})); }
      catch { toast(tr("保存できませんでした"), "err"); return; }
      toast(id + " · " + tr("7日間隠す"), "ok", {label:tr("元に戻す"), run:() => {
        if (storageKey !== key()) return;
        const rest = hidden();
        delete rest[id];
        try { localStorage.setItem(storageKey, JSON.stringify(rest)); }
        catch { toast(tr("保存できませんでした"), "err"); return; }
        render(false);
      }});
    } else {
      SPARE.draft = {message:message(x), target:x.path, agent:"auto"};
      SPARE.open = true;
    }
    render(false);
    if (SPARE.open) document.querySelector(".spare-form textarea")?.focus();
  });
  function outcomes(d) {
    if (!d.outcomes?.length) return "";
    const rows = d.outcomes.map(r => {
      const votes = r.used + r.skipped;
      const rate = votes ? Math.round(100*r.used/votes) + "%" : "—";
      return `<li><b>${esc(spareAgentName(r.route))}</b> · <strong>${rate}</strong>
        <div class="sub">${tr("チャットで進める")} ${r.used} · ${tr("見送る")} ${r.skipped} · ${tr("未判断")} ${r.pending}</div></li>`;
    });
    return `<details><summary style="cursor:pointer">${tr("担当別の採用率（14日間）")}</summary>
      <p class="sub">${tr("チャットで進めた件数を、判断済みの件数で割った割合です。")}</p><ul class="spare-rates">${rows.join("")}</ul></details>`;
  }
  function reviewSlot(day) {
    if (!isWork(day)) return null;
    const blocks = (D.daily?.[iso(day)]?.blocks || []).filter(b=>b.start && b.end && !/不参加/.test(b.title));
    const busy = meetingsFor(day).concat(blocks.map(b=>({s:hm(b.start),e:hm(b.end)})));
    return freeBlocks(busy,day).find(b=>b.e-b.s>=15)?.s ?? null;
  }
  function allocate(tasks, today, slot=reviewSlot) {
    const tomorrow=addDays(today,1), monday=addDays(today, 7-(today.getDay()+6)%7);
    const days=[tomorrow,...Array.from({length:7},(_,i)=>addDays(monday,i)).filter(d=>!same(d,tomorrow))];
    const available=days.map(day=>({day,at:slot(day)}));
    const plan=[];
    for (const task of tasks) {
      const when=available.find(d=>d.at!=null && (!task.due || iso(d.day)<=task.due));
      if (when) {
        plan.push({task,...when});
        when.at=null;
      } else if (task.due && task.due<=iso(days.at(-1))) plan.push({task,day:null});
    }
    return plan;
  }
  function outlook(data) {
    const tasks=candidates(data);
    if (!tasks.length || SPARE.open) return "";
    const rows=allocate(tasks,new Date());
    return `<section class="panel ai-outlook"><h2>${tr("明日と来週のAI活用案")}</h2>
      <p class="sub">${tr("期限の近い順に、会議・昼休み・時間割を避けて1日1件、結果を確認する15分を提案します。予約や自動送信はしません。")}</p>
      ${rows.map(({task,day,at})=>`<div class="ai-line"><div><strong>${day ? mdw(day)+" "+fmtHM(at)+"–"+fmtHM(at+15) : tr("期限までの候補枠なし")}</strong>
        <div>${esc(task.id)} ${esc(task.title)}</div>
        <span class="sub">${tr(task.doing?"レビュー":"調査")} · ${esc(task.due || tr("期限なし"))}</span></div>
        <button class="btn sm" data-ai-task="${esc(task.id)}">${tr("今の枠で担当を確認")}</button></div>`).join("") || tr("確認できる空き時間がありません")}</section>`;
  }
  return {html, outcomes, candidates, message, outlook, allocate, reviewSlot};
})();

Object.assign(UI_MESSAGES_EN, {
  "余りそうな枠で進める":"Use spare quota",
  "選んだ依頼を登録":"Queue selected work",
  "今回は見送る":"Skip this window",
  "登録する仕事を選んでください":"Select tasks to queue",
  "同じ枠の更新まで表示しません":"Hidden until this window resets",
  "選んだフォルダを読み取り専用で調査します。実行前に枠を再確認します。":"Read-only folder research. Quota is checked again before running."
});

const spareToday = (() => {
  const selected = new Set();
  let sending = false;
  function offer() {
    const now = Date.now()/1000;
    const reserve = chatRouting.policies[chatRouting.preferences().policy][1];
    const rows = allowanceState.rows;
    return rows.filter(w=>["Claude Code","Codex"].includes(w.name) && w.period==="7d"
      && w.reset>now && w.reset-now<=86400 && w.forecast?.left>reserve && w.left>=20
      && rows.filter(r=>r.name===w.name).every(r=>r.at<=now && now-r.at<=3600 && r.reset>now
        && r.left>reserve && (r.period!=="5h" || r.left>50)))
      .sort((a,b)=>a.reset-b.reset)[0];
  }
  const key = w=>"ai-skip:"+D.root+":"+w.name;
  function panel() {
    loadAllowanceRows();
    const data=SPARE.data, w=offer();
    if (!data || data.paused || !w || allowanceState.loading) return "";
    try { if (+localStorage.getItem(key(w))===w.reset) return ""; } catch {}
    const tasks=sparePlans.candidates(data);
    if (!tasks.length) return "";
    const stamp=new Date(w.reset*1000).toLocaleString(uiLocale(),{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
    return `<section class="panel ai-offer" data-offer="${esc(w.name)}" data-reset="${w.reset}">
      <div class="panel-head"><h2>${I.spark}${tr("余りそうな枠で進める")}</h2></div>
      <b>${esc(w.name)} · ${tr("リセット時の残り予測")} ≈${esc(w.forecast.left)}%</b>
      <div class="sub">${tr("リセット予定")} ${esc(stamp)}</div>
      ${tasks.map(x=>`<label><input type="checkbox" value="${esc(x.id)}" data-folder="${esc(x.path)}" ${selected.has(x.id)?"checked":""}>
        <span>${esc(x.id)} ${esc(x.title)}<small class="sub">${esc(x.path)}</small></span></label>`).join("")}
      <details><summary>${tr("依頼文を確認")}</summary>${tasks.map(x=>`<p>${esc(sparePlans.message(x))}</p>`).join("")}</details>
      <p class="sub">${tr("選んだフォルダを読み取り専用で調査します。実行前に枠を再確認します。")}</p>
      <div class="spare-act"><button class="btn primary" data-offer-add ${sending?"disabled":""}>${tr("選んだ依頼を登録")}</button>
      <button class="btn" data-offer-skip>${tr("今回は見送る")}</button></div></section>`;
  }
  document.addEventListener("change",e=>{
    if(e.target.matches(".ai-offer input")) selected[e.target.checked?"add":"delete"](e.target.value);
  });
  document.addEventListener("click",async e=>{
    const button=e.target.closest("[data-offer-add],[data-offer-skip]");
    if (!button || sending) return;
    const box=button.closest(".ai-offer"), w=offer();
    if (!w || w.name!==box.dataset.offer || w.reset!==+box.dataset.reset) return render(false);
    if (button.hasAttribute("data-offer-skip")) {
      try { localStorage.setItem(key(w),String(w.reset)); }
      catch { return toast(tr("保存できませんでした"),"err"); }
      selected.clear();
      render(false);
      return toast(tr("同じ枠の更新まで表示しません"));
    }
    const items=sparePlans.candidates(SPARE.data).filter(x=>Array.from(box.querySelectorAll("input:checked"))
      .some(c=>c.value===x.id && c.dataset.folder===x.path));
    if (!items.length) return toast(tr("登録する仕事を選んでください"));
    sending=true;
    try {
      for (const x of items) {
        if (SPARE.data.paused || offer()!==w) break;
        if (!await spareAct({action:"add",kind:"files",folder:x.path,agent:w.name==="Codex"?"codex":"claude",message:sparePlans.message(x)},tr("入れました"))) break;
        selected.delete(x.id);
      }
    } finally { sending=false; if(route()==="today") render(false); }
  });
  return {panel,offer};
})();
