/* Read-only overview. The existing review card owns replies and acknowledgements. */
(() => {
  "use strict";
  const {t: tr, esc} = DSUI;
  // Additional messages follow the app's language order.
  for (const [key, [en, ...rest]] of Object.entries({
    "秘書の整理":["Secretary’s overview","秘书整理","秘書整理","비서 요약","Tổng hợp của trợ lý","Resumen del asistente","Resumo do assistente","Assistenzübersicht","Synthèse de l’assistant"],
    "返事が必要":["Reply needed","需要回复","需要回覆","답변 필요","Cần trả lời","Requiere respuesta","Precisa de resposta","Antwort nötig","Réponse requise"],
    "返信不要":["No reply needed","无需回复","無需回覆","답변 불필요","Không cần trả lời","No requiere respuesta","Não requer resposta","Keine Antwort nötig","Pas de réponse requise"],
    "任意の提案":["Optional follow-up","可选建议","可選建議","선택 사항","Đề xuất tùy chọn","Sugerencia opcional","Sugestão opcional","Optionaler Vorschlag","Suggestion facultative"],
    "停滞中":["No activity","暂无进展","暫無進展","진행 없음","Không hoạt động","Sin actividad","Sem atividade","Inaktiv","Sans activité"],
    "決定と食い違う可能性":["Possible conflict with a decision","可能与决定冲突","可能與決定衝突","기존 결정과 다를 수 있음","Có thể trái với quyết định","Posible conflicto con una decisión","Possível conflito com uma decisão","Möglicher Widerspruch zu einem Beschluss","Contradiction possible avec une décision"],
    "今回":["Current","本次","這次","이번","Lần này","Actual","Atual","Aktuell","Actuel"],
    "AIで詳しく確認":["Review with AI","用 AI 核对","用 AI 核對","AI로 확인","Kiểm tra bằng AI","Revisar con IA","Revisar com IA","Mit KI prüfen","Vérifier avec l’IA"],
    "決定の照合ができませんでした":["Could not check decisions","无法核对决定","無法核對決定","결정을 확인할 수 없습니다","Không thể đối chiếu quyết định","No se pudieron verificar las decisiones","Não foi possível conferir as decisões","Beschlüsse konnten nicht geprüft werden","Vérification des décisions impossible"],
    "AIで確認できませんでした。元の返事を確認してください。":["AI review failed. Check the original reply.","AI 核对失败。请查看原回复。","AI 核對失敗。請查看原回覆。","AI 확인 실패. 원래 답변을 확인하세요.","AI không kiểm tra được. Xem phản hồi gốc.","Falló la revisión con IA. Consulta la respuesta original.","A revisão com IA falhou. Confira a resposta original.","KI-Prüfung fehlgeschlagen. Bitte Originalantwort prüfen.","Échec de la vérification IA. Consultez la réponse originale."],
    "依頼・返事の抜粋と関連する決定をOpenAIに送り、従量課金で確認します。":["Send excerpts of the request and reply and relevant decisions to OpenAI. Usage charges apply.","将请求和回复的摘录及相关决定发送给 OpenAI，按量计费。","將請求和回覆摘錄及相關決定傳送給 OpenAI，依用量計費。","요청과 답변 발췌 및 관련 결정을 OpenAI에 보냅니다. 사용량에 따라 과금됩니다.","Gửi trích đoạn yêu cầu, trả lời và quyết định liên quan đến OpenAI. Tính phí theo mức sử dụng.","Se enviarán extractos de la petición, la respuesta y decisiones relacionadas a OpenAI. Se cobra por uso.","Trechos do pedido e da resposta e decisões relacionadas serão enviados à OpenAI. Cobrança por uso.","Auszüge aus Anfrage und Antwort sowie relevante Beschlüsse an OpenAI senden. Kosten nach Verbrauch.","Des extraits de la demande et de la réponse ainsi que les décisions associées seront envoyés à OpenAI. Facturation à l’usage."],
  })) {
    if (typeof UI_MESSAGES_EN !== "undefined") UI_MESSAGES_EN[key] ??= en;
    if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] ??= rest;
  }
  const labels = {approval:"承認待ち", question:"返事が必要", failed:"失敗", optional:"任意の提案", report:"結果の報告", running:"実行中", stalled:"停滞中"};
  window.sessionBrief = (desk, agentName, patch) => {
    let filter = "focus", expanded = false, data = null;
    const notes = new Map();
    const key = r => JSON.stringify([r.job, r.task, r.conflict, r.rules]);
    function receive(value) {
      data = value;
      const live = new Set((data?.items || []).map(key));
      for (const id of notes.keys()) if (!live.has(id)) notes.delete(id);
    }
    const find = job => data?.items.find(r => r.job === job);
    function clearAfter(value) {
      if (data) receive({...data, items:data.items.filter(r => r.job === value.head?.job || (!value.read_sessions?.includes(r.session) && value.read_session !== r.session))});
    }
    function warningHtml(warning) {
      if (!warning) return "";
      return `<div class="sb-risk"><b>${tr("決定と食い違う可能性")} · ${esc(warning.id)}</b><p>${esc(warning.rule)}</p><p>${tr("今回")}　${esc(warning.line)}</p></div>`;
    }
    function row(r) {
      const note = notes.get(key(r));
      const warning = r.conflict;
      const title = desk.sessions.get(r.session)?.title || r.title || tr("名前のない会話");
      const status = r.state === "running" ? (CHAT_PHASE[r.phase] || CHAT_PHASE.think)({pname:r.tool}) : tr(labels[r.state]);
      const link = r.session ? `<button type="button" class="sb-link" data-sd-open="${esc(r.session)}" data-sd-key="brief-${esc(r.job)}">${esc(title)}${I.right}</button>` : esc(title);
      const point = note?.point || r.summary;
      const needs = note?.need === "required" ? "返事が必要" : note?.need === "optional" ? "返信不要" : "要確認";
      return `<li class="sb-row"><div class="sb-state"><b>${esc(agentName(r.agent) || "AI")}</b>
        <span class="sb-${r.state}">${esc(status)}</span></div>
        <div class="sb-info">${link}
          ${point ? `<p>${esc(point)}</p>` : ""}
          ${r.ask ? `<strong>${esc(r.ask)}</strong>` : ""}
          ${warningHtml(warning)}
          ${note?.rule && !note.rule.startsWith(warning?.id + " ") ? `<div class="sb-risk"><b>${tr("決定と食い違う可能性")}</b><p>${esc(note.rule)}</p></div>` : ""}
          ${note?.need ? `<small>DayShirube AI · ${tr(needs)}</small>` : ""}
          ${sessionFollow.controls(r, data)}
          ${note?.error ? `<p role="alert">${tr("AIで確認できませんでした。元の返事を確認してください。")}</p>` : ""}
          ${data.ai && !r.live && !note?.need ? `<button type="button" class="btn sm" data-sb-check="${esc(r.job)}" data-sd-key="check-${esc(r.job)}" ${note?.pending ? "disabled" : ""}>${tr(note?.pending ? "確認中…" : "AIで詳しく確認")}</button>` : ""}
        </div></li>`;
    }
    function paint() {
      if (!data) { patch("[data-sb]", ""); return; }
      const runs = desk.runs.map(r => ({...r, session:r.id, live:true, summary:r.request,
        state:r.approvals ? "approval" : r.stalled ? "stalled" : "running"}));
      const rows = [...runs, ...data.items];
      if (!rows.length && !data.unavailable) { patch("[data-sb]", ""); return; }
      const focus = rows.filter(r => {
        const note = notes.get(key(r));
        return (r.follow?.hold && r.follow.hold !== "enough") || r.conflict || note?.rule || ["required","unclear"].includes(note?.need) || ["approval","failed","stalled"].includes(r.state)
          || (r.state === "question" && note?.need !== "optional");
      });
      const shown = filter === "focus" ? focus : rows;
      const control = (id, name, count) => `<button type="button" class="btn sm" data-sb-filter="${id}" data-sd-key="brief-${id}" aria-expanded="${expanded && filter === id}">${tr(name)} · ${count}</button>`;
      patch("[data-sb]", `<div class="sb-bar"><b>${I.list || ""}${tr("秘書の整理")}</b>
        ${control("focus","要確認",focus.length)}${control("all","すべて",rows.length)}</div>
        ${data.unavailable ? `<small>${tr("決定の照合ができませんでした")}</small>` : ""}
        ${expanded ? (shown.length ? `<ul class="sb-list">${shown.map(row).join("")}</ul>` : `<p>${tr("いまはありません")}</p>`) : ""}`);
    }
    async function inspect(r) {
      const id = key(r);
      if (notes.get(id)?.pending) return;
      const ok = await DSUI.confirm(tr("AIで詳しく確認"), {body:tr("依頼・返事の抜粋と関連する決定をOpenAIに送り、従量課金で確認します。"), ok:tr("送信")});
      if (!ok || !data?.ai || !find(r.job) || key(find(r.job)) !== id || notes.get(id)?.pending) return;
      const pending = {pending:true};
      notes.set(id, pending);
      paint();
      let result;
      try {
        result = await api("/api/ai-sessions/review", {action:"inspect", job:r.job, task:r.task, consent:true});
      } catch { result = {error:true}; }
      if (notes.get(id) !== pending) return;
      notes.set(id, result);
      paint();
    }
    function click(b) {
      if (b.dataset.sf) { sessionFollow.schedule(b, desk, data, agentName, paint); return true; }
      if (b.dataset.sbFilter) {
        expanded = filter !== b.dataset.sbFilter || !expanded;
        filter = b.dataset.sbFilter;
        paint();
      } else if (b.dataset.sbCheck) {
        const r = find(b.dataset.sbCheck);
        if (r) inspect(r);
      } else return false;
      return true;
    }
    return {receive, clearAfter, find, paint, click, warningHtml};
  };
})();
