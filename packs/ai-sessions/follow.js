/* Drafts never submit. Automatic requests require a separate, single-use reservation. */
(() => {
  "use strict";
  const {t: tr, esc} = DSUI;
  for (const [key, en] of Object.entries({
    "次の指示を秘書に任せる":"Let the secretary decide",
    "秘書が次の指示を検討中":"Considering the next instruction",
    "秘書が選んだ理由":"Why the secretary chose this",
    "秘書からの依頼":"Request from the secretary",
    "追加の依頼は不要と判断しました":"The secretary found no need for another request",
    "指示を作れませんでした。元の報告を確認してください":"Could not prepare an instruction. Review the original result.",
    "定額プランの利用枠を判断に1回、返信に最大1回使います。指示文は再確認なしで送り、変更や承認は行いません。":"Uses your plan once to decide and at most once to reply. The instruction is sent without another confirmation. No changes or approvals.",
    "次の依頼案":"Suggested follow-up",
    "返信欄に入れる":"Insert into reply",
    "完了後に一度だけ":"Once after completion",
    "抜けを点検":"Check for gaps",
    "次の仕事を準備":"Prepare the next step",
    "予約済み":"Scheduled",
    "追加の返事を作成中":"Preparing the follow-up",
    "完了後に同じAIへ1回だけ送ります。定額プランの利用枠を使い、返事だけを作成します。":"Send once to the same AI after completion. Uses your plan allowance for a text-only reply.",
    "失敗・判断待ち・決定との食い違いがあるときは中止します。":"Stops on failure, a pending decision or a possible conflict.",
    "予約できませんでした。状況を確認してください。":"Could not schedule. Check the current status.",
    "追加依頼を見送りました":"Follow-up skipped",
    "定額ログインを確認できません":"Could not verify a subscription",
    "会話やタスクが変わりました":"The conversation or task changed",
    "元の報告を確認してください":"Check the original result",
    "決定や対象を確認してください":"Check the decisions and scope",
    "追加の依頼を開始できませんでした":"Could not start the follow-up",
    "追加の依頼の前の報告":"Original result before the follow-up",
    "予約する":"Schedule",
    "予約を取り消す":"Cancel follow-up",
    "取り消しました":"Canceled",
    "決定 {id} と今回の作業を照合し、食い違う箇所と修正案を示してください。まだ変更しないでください。":"Compare decision {id} with this work. Identify discrepancies and propose a fix without changing anything.",
    "失敗した試験{count}件について、原因の候補と切り分ける順番を整理してください。":"For the {count} failed tests, list possible causes and the order to investigate them.",
    "止まった原因と、やり直さずに済む作業、再開に必要な確認を整理してください。":"Identify the blocker, reusable work and checks needed to resume.",
    "提案の{count}案を、当初の目的に照らして比較し、選ぶ理由と注意点を示してください。実行は保留してください。":"Compare the {count} options against the original goal. Explain the trade-offs without acting.",
    "判断に必要な情報と、選択によって結果がどう変わるかを整理してください。":"List the information needed for my decision and how the outcome changes with each choice.",
    "変更した{count}件のファイルについて、依頼の抜けと未検証の点を整理し、確認手順を作ってください。":"Review the {count} changed files for missing requirements and unverified work. Prepare a checklist.",
    "当初の目的と今回の結果から、次に進める仕事を一つ選び、依頼文と完了条件を下書きしてください。":"Based on the initial goal and result, pick one next step and draft instructions and acceptance criteria.",
  })) {
    if (typeof UI_MESSAGES_EN !== "undefined") UI_MESSAGES_EN[key] ??= en;
  }

  const names = {check:"抜けを点検", prepare:"次の仕事を準備", secretary:"次の指示を秘書に任せる"};
  const held = {planning:"指示を作れませんでした。元の報告を確認してください", billing:"定額ログインを確認できません", changed:"会話やタスクが変わりました",
    scope:"決定や対象を確認してください", start:"追加の依頼を開始できませんでした"};
  function draft(item, brief, result) {
    const count = item.work?.tests?.filter(t => !t.ok).length;
    if (brief?.conflict) return tr("決定 {id} と今回の作業を照合し、食い違う箇所と修正案を示してください。まだ変更しないでください。", {id:brief.conflict.id});
    if (count) return tr("失敗した試験{count}件について、原因の候補と切り分ける順番を整理してください。", {count});
    if (brief?.state === "failed" || item.kind === "failed" || ["failed","interrupted"].includes(item.outcome)) return tr("止まった原因と、やり直さずに済む作業、再開に必要な確認を整理してください。");
    if (result.opts?.length) return tr("提案の{count}案を、当初の目的に照らして比較し、選ぶ理由と注意点を示してください。実行は保留してください。", {count:result.opts.length});
    if (result.ask || brief?.state === "question") return tr("判断に必要な情報と、選択によって結果がどう変わるかを整理してください。");
    if (item.work?.file_count) return tr("変更した{count}件のファイルについて、依頼の抜けと未検証の点を整理し、確認手順を作ってください。", {count:item.work.file_count});
    return tr("当初の目的と今回の結果から、次に進める仕事を一つ選び、依頼文と完了条件を下書きしてください。");
  }

  function suggestion(item, brief, result) {
    return `<div class="sf-draft"><b>${tr("次の依頼案")}</b><p>${esc(draft(item, brief, result))}</p>
      <button type="button" class="btn sm" data-sf-insert>${tr("返信欄に入れる")}</button></div>`;
  }
  function insert(b) {
    const input = b.closest("[data-sq-card]")?.querySelector("[data-sq-message]");
    if (!input) return;
    const text = b.closest(".sf-draft").querySelector("p").textContent;
    if (!input.value.endsWith(text)) input.value += (input.value ? "\n" : "") + text;
    input.rows = Math.max(3, input.rows);
    input.focus();
  }
  function notice(f) {
    if (!f?.hold) return "";
    if (f.hold === "enough") return `<p>${tr("追加の依頼は不要と判断しました")}</p>`;
    return `<p class="sf-hold">${tr("追加依頼を見送りました")} · ${tr(held[f.hold] || "元の報告を確認してください")}</p>`;
  }
  function controls(r, data) {
    const f = r.follow;
    if (f?.hold) return notice(f);
    if (f?.child && r.live) return `<small>${tr("追加の返事を作成中")}</small>`;
    if (f?.ticket) return `<div class="sf-actions"><b>${f.thinking ? tr("秘書が次の指示を検討中") : tr("予約済み") + " · " + tr(names[f.kind])}</b>
      <button type="button" class="btn sm" data-sf="cancel" data-job="${esc(r.job)}" data-ticket="${esc(f.ticket)}">${tr("予約を取り消す")}</button></div>`;
    if (!data?.prompts || !r.live || !r.can_follow || r.conflict || r.state !== "running" || data.unavailable) return "";
    return `<div class="sf-actions"><span>${tr("完了後に一度だけ")}</span>
      ${Object.entries(names).filter(([k]) => data.prompts.ja?.[k]).map(([k,label]) => `<button type="button" class="btn sm" data-sf="${k}" data-job="${esc(r.job)}">${tr(label)}</button>`).join("")}</div>`;
  }
  async function schedule(b, desk, data, agentName, paint) {
    const kind = b.dataset.sf, job = b.dataset.job, cancel = kind === "cancel";
    const r = desk.runs.find(x => x.job === job) || data?.items.find(x => x.job === job);
    if (!r) return;
    const session = r.id || r.session, agent = r.agent;
    const language = DSUI.locale().startsWith("ja") ? "ja" : "en";
    const message = data?.prompts?.[language]?.[kind];
    const title = desk.sessions.get(session)?.title || r.title || tr("名前のない会話");
    if (!cancel && (!message || !await DSUI.confirm(tr(names[kind]), {
      body:[agentName(agent) + " · " + title, message,
        kind === "secretary" ? tr("定額プランの利用枠を判断に1回、返信に最大1回使います。指示文は再確認なしで送り、変更や承認は行いません。")
          : tr("完了後に同じAIへ1回だけ送ります。定額プランの利用枠を使い、返事だけを作成します。"),
        tr("失敗・判断待ち・決定との食い違いがあるときは中止します。")].join("\n"), ok:tr("予約する")}))) return;
    b.disabled = true;
    try {
      const res = await api("/api/ai-sessions/follow", {job,session,agent,...(cancel ? {action:"cancel",ticket:b.dataset.ticket}
        : {action:"arm",kind,message,language,consent:true})});
      for (const x of [...desk.runs, ...(data?.items || [])]) if (x.job === job) x.follow = res.follow;
      paint();
      DSUI.toast(tr(cancel ? "取り消しました" : "予約済み"));
    } catch (ex) {
      DSUI.toast(ex.message || tr("予約できませんでした。状況を確認してください。"), {kind:"warn"});
    } finally { b.disabled = false; }
  }
  window.sessionFollow = {suggestion, insert, controls, schedule};
})();
