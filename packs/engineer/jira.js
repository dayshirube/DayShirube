/* Bridge — チケット管理
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= チケット（data/jira.yaml。serve 経由で編集） =================
const JIRA_ST = { draft: "下書き（未発行）", open: "発行済み", resolved: "完了済み" };
let JIRA = { settings: { headings: {}, projects: [] }, tickets: [] };
const jiraBadge = (t) => { const k = t.jira; if (!k) return ""; const warn = k.state === "draft" || (k.state === "open" && t.status === "done") || (k.comments || []).some((c) => !c.posted);
  return `<span class="badge jira-badge js-${esc(k.state)} ${warn ? "warn" : ""}" title="${esc(tr(JIRA_ST[k.state] || k.state))}${warn ? tr("（要対応あり）") : ""}">${I.ticket}${esc(k.key || tr("下書き"))}${k.state === "resolved" ? I.check : ""}</span>`; };
const JH = () => ({ background: "Background", details: "Details", deliverables: "Deliverables", ...(JIRA.settings.headings || {}) });
// 説明欄に貼る本文。server.py の jira_description と同じ書式を使う。
function jiraDesc(tk) {
  const heading = JIRA.settings.description_format === "jira_wiki" ? "h3." : "###";
  const headings = JH();
  return ["background", "details", "deliverables"].map((k) => `${heading} ${headings[k]}\n${String(tk[k] || "").trim() || "-"}`).join("\n\n");
}
const jiraUrl = (tk) => tk.key && JIRA.settings.browse_url ? JIRA.settings.browse_url.replace(/\/?$/, "/") + tk.key : "";
const jiraEligible = (t) => (JIRA.settings.projects || []).includes(t.project.id);
const jBtn = (act, t, label, icon, cls = "", index = "") => EDIT ? `<button class="btn sm ${cls}" data-jira="${act}" data-task="${esc(t.id)}" ${index !== "" ? `data-index="${index}"` : ""}>${icon ? I[icon] : ""}${esc(label)}</button>` : "";
const jiraTodo = (t) => { const k = t.jira; if (!k) return [];
  const out = [];
  if (k.state === "draft") out.push(tr("起票先でチケットを作り、番号を登録"));
  const un = (k.comments || []).filter((c) => !c.posted).length; if (un) out.push(tr("未投稿のコメント {0}件", { 0: un }));
  if (k.state === "open" && t.status === "done") out.push(tr("完了コメントを用意し、起票先でチケットを閉じる"));
  return out; };

// チケットか対象の大枠があるとき、ボードに切り替えを出す
const jiraUsed = () => !!(JIRA.tickets.length || (JIRA.settings.projects || []).length);
const jiraTodoTasks = () => JIRA.tickets.map((k) => BY_ID[k.task]).filter((t) => t && jiraTodo(t).length);
// 今日の画面: 要対応のチケットがあるときだけ出す
function jiraTodayPanel(i = 5) {
  const ts = jiraTodoTasks(); if (!ts.length) return "";
  return `<section class="panel reveal jira-today" style="--i:${i}"><div class="panel-head"><h2>${tr("{0}チケットの要対応", { 0: I.alert })} <span class="count">${ts.length}</span></h2><a class="inline-link" href="#/jira">${tr("チケット一覧へ")}</a></div>
    ${ts.map((t) => `<button class="nb-ch" data-open-task="${esc(t.id)}"><b>${esc(t.id)} ${esc(t.title)}</b><small>${jiraTodo(t).map(esc).join(" / ")}</small></button>`).join("")}</section>`;
}

function jiraSection(t) {
  const k = t.jira;
  if (!k) {
    if (!jiraEligible(t) && !EDIT) return "";
    return `<div class="d-sec"><h4>${tr("{0}チケット", { 0: I.ticket })}</h4><div class="j-empty">${jiraEligible(t) ? tr("まだありません。") : tr("この大枠でもチケットを作れます。")}
      ${EDIT ? jBtn("create", t, tr("チケットの下書きを作る"), "plus", "primary") : `<span class="sub">${tr("AI に「{0} のチケットの下書きを作って」と伝えてください", { 0: esc(t.id) })}</span>`}</div></div>`;
  }
  const url = jiraUrl(k); const desc = jiraDesc(k); const todo = jiraTodo(t);
  const keyHtml = k.key ? (url ? `<a class="j-key" href="${esc(url)}" target="_blank" rel="noopener">${esc(k.key)}</a>` : `<span class="j-key">${esc(k.key)}</span>`) + copyBtn(k.key, tr("チケット番号をコピーしました")) : `<span class="j-key none">${tr("未発行")}</span>`;
  const steps = k.state === "draft" ? `<ol class="j-steps"><li>${tr("「要約」と「説明」をコピーして起票{0}", { 0: t.parentT?.jira?.key ? tr("（親 {0} の子として作る）", { 0: esc(t.parentT.jira.key) }) : "" })}</li><li>${tr("{0} で入力", { 0: `<b>${tr("番号を登録")}</b>` })}</li></ol>` : "";
  const comments = (k.comments || []).map((c, i) => `<li class="${c.posted ? "posted" : ""}">
      <div class="j-c-head"><time>${esc(c.date)}</time><span class="badge ${c.posted ? "st-done" : "st-waiting"}">${c.posted ? I.check + tr("投稿済み") : tr("未投稿")}</span><span style="flex:1"></span>
        ${copyBtn(c.text, tr("コメントをコピーしました"))}
        ${EDIT ? `<button class="copy" data-jira="edit_comment" data-task="${esc(t.id)}" data-index="${i}" title="${tr("編集")}">${I.edit}</button>` : ""}
        ${EDIT && !c.posted ? `<button class="copy" data-jira="delete_comment" data-task="${esc(t.id)}" data-index="${i}" title="${tr("削除")}">${I.trash}</button>` : ""}</div>
      <pre class="j-pre">${esc(c.text)}</pre>
      ${EDIT ? `<button class="btn sm ${c.posted ? "" : "primary"}" data-jira="${c.posted ? "comment_unposted" : "comment_posted"}" data-task="${esc(t.id)}" data-index="${i}">${c.posted ? tr("未投稿に戻す") : I.check + tr("投稿した")}</button>` : ""}</li>`).join("");
  return `<div class="d-sec j-sec">
    <h4>${tr("{0}チケット", { 0: I.ticket })}</h4>
    <div class="j-card js-${esc(k.state)}">
      <div class="j-head">${keyHtml}<span class="badge jira-badge js-${esc(k.state)}">${esc(tr(JIRA_ST[k.state] || k.state))}</span>${t.parentT?.jira?.key ? `<small class="sub">${tr("親チケット {0}{1}", { 0: esc(t.parentT.jira.key), 1: copyBtn(t.parentT.jira.key, tr("親チケット番号をコピーしました")) })}</small>` : ""}${k.issued ? `<small class="sub">${tr("起票 {0}", { 0: esc(k.issued) })}</small>` : ""}${k.resolved ? `<small class="sub">${tr("完了 {0}", { 0: esc(k.resolved) })}</small>` : ""}</div>
      ${todo.length ? `<ul class="j-todo">${todo.map((x) => `<li>${I.alert}${esc(x)}</li>`).join("")}</ul>` : ""}
      ${steps}
      <div class="j-field"><div class="j-label">${tr("要約（Summary）{0}", { 0: copyBtn(k.summary || "", tr("要約をコピーしました"), tr("コピー")) })}</div><div class="j-summary">${esc(k.summary || "")}</div></div>
      <div class="j-field"><div class="j-label">${tr("説明（Description）{0}", { 0: copyBtn(desc, tr("説明をコピーしました"), tr("コピー")) })}</div><pre class="j-pre">${esc(desc)}</pre></div>
      <div class="j-actions">
        ${jBtn("edit", t, tr("要約・説明を編集"), "edit")}
        ${jBtn("set_key", t, k.key ? tr("番号を修正") : tr("番号を登録"), "ticket", k.key ? "" : "primary")}
        ${jBtn("add_comment", t, tr("進捗コメントを追加"), "chat")}
        ${k.state !== "draft" ? jBtn(k.state === "resolved" ? "unresolve" : "resolve", t, k.state === "resolved" ? tr("完了を取り消す") : tr("完了済みにする"), "check", k.state === "open" && t.status === "done" ? "primary" : "") : ""}
      </div>
    </div>
    ${comments ? `<div class="j-sub">${tr("{0}コメント（{1}）", { 0: I.chat, 1: k.comments.length })}</div><ol class="j-comments">${comments}</ol>` : ""}
    ${k.resolve_comment ? `<div class="j-sub">${tr("{0}完了コメント {1}", { 0: I.check, 1: copyBtn(k.resolve_comment, tr("完了コメントをコピーしました"), tr("コピー")) })}</div><pre class="j-pre">${esc(k.resolve_comment)}</pre>` : ""}
  </div>`;
}

// 要約・説明の編集ダイアログ（部品 DSUI.dialog。docs/packs.md の「部品（pack-ui）」）
async function jiraEditDlg(t, tk) {
  const h = JH();
  const v = await DSUI.dialog({ title: tr("{0} のチケット{1}", { 0: t.id, 1: tk ? tr("を編集") : tr("を作る") }), ok: tr("保存"), wide: true, fields: [
    { name: "summary", label: tr("要約（Summary）"), value: tk?.summary ?? t.title, required: true },
    { name: "background", label: tr("{0}（背景）", { 0: h.background }), type: "textarea", rows: 4, mono: true, value: tk?.background ?? "", placeholder: tr("* なぜやるのか・前提") },
    { name: "details", label: tr("{0}（内容）", { 0: h.details }), type: "textarea", rows: 4, mono: true, value: tk?.details ?? "", placeholder: "* Create and configure the VM" },
    { name: "deliverables", label: tr("{0}（成果物）", { 0: h.deliverables }), type: "textarea", rows: 3, mono: true, value: tk?.deliverables ?? "", placeholder: tr("* Terraform PR / 手順書"),
      hint: tr("説明は3つの見出し付きでコピーできます。") },
  ] });
  return v && { ...v, summary: v.summary.trim() };
}

async function jiraApi(body, msg) {
  try { const j = await api("/api/jira", body); apply(j.data, false); if (msg) toast(msg); return true; }
  catch (err) { toast(`保存できませんでした: ${err.message}`, "err"); return false; }
}

async function jiraUi(act, id, index) {
  const t = BY_ID[id]; if (!t) return;
  if (!EDIT) { toast(SERVED ? tr("編集はオフです（右上のペンでオン）。変更は Claude に伝えてください") : tr("表示専用です。serve で開くと編集できます"), "warn"); return; }
  const k = t.jira; const i = index != null ? +index : null; const c = i != null ? k?.comments?.[i] : null;
  if (act === "create") {
    const v = await jiraEditDlg(t, jira_seed(t)); if (!v) return;
    if (await jiraApi({ action: "create", task: id, ...v }, tr("下書きを作りました。文面をコピーして起票できます"))) openTask(id, true);
  } else if (act === "edit") {
    const v = await jiraEditDlg(t, k); if (v) jiraApi({ action: "save", task: id, ...v }, tr("保存しました"));
  } else if (act === "set_key") {
    const v = await DSUI.ask({ singleLine: true, title: tr("{0} のチケット番号", { 0: id }), label: tr("発行された番号（空にすると下書きに戻す）"), value: k.key || "", placeholder: tr("例: PROJ-123、42"), ok: tr("登録") });
    if (v != null) jiraApi({ action: "set_key", task: id, key: v }, v ? tr("番号を登録しました") : tr("下書きに戻しました"));
  } else if (act === "add_comment") {
    const last = [...(t.log || [])].reverse().find((l) => !/^\[(ボード|チケット|Jira)\]/.test(l.note));
    const v = await DSUI.ask({ title: tr("{0} に進捗コメント", { 0: k.key || id }), label: tr("コメント（下書きを保存し、起票先にコピー）"), value: "", placeholder: last ? tr("例: {0}", { 0: last.note }) : tr("例: PR を作成し、レビュー依頼済み"), ok: tr("追加"), required: true, rows: 6 });
    if (v) jiraApi({ action: "add_comment", task: id, text: v }, tr("コメントを追加しました。コピーして投稿してください"));
  } else if (act === "edit_comment") {
    const v = await DSUI.ask({ title: tr("コメントを編集"), label: tr("コメント"), value: c.text, ok: tr("保存"), required: true, rows: 6 });
    if (v) jiraApi({ action: "edit_comment", task: id, index: i, text: v }, tr("保存しました"));
  } else if (act === "delete_comment") {
    if (await DSUI.confirm(tr("このコメント（未投稿）を削除しますか？"), { ok: tr("削除する"), danger: true })) jiraApi({ action: "delete_comment", task: id, index: i }, tr("削除しました"));
  } else if (act === "comment_posted" || act === "comment_unposted") {
    jiraApi({ action: "comment_posted", task: id, index: i, posted: act === "comment_posted" }, act === "comment_posted" ? tr("投稿済みにしました（タスクのログにも記録）") : tr("未投稿に戻しました"));
  } else if (act === "resolve") {
    const v = await DSUI.ask({ title: tr("{0} を完了にする", { 0: k.key }), label: tr("完了コメント（起票先のコメント欄にコピー）"), value: k.resolve_comment || "", placeholder: tr("例: * Created and configured the VM"), ok: tr("完了済みにする"), rows: 6,
      hint: tr("起票先でもチケットを閉じてください。コメントは任意です。") });
    if (v != null) { if (v) await DSUI.copy(v, tr("完了コメントをコピーしました")); jiraApi({ action: "resolved", task: id, text: v }, tr("{0} を完了済みにしました", { 0: k.key })); }
  } else if (act === "unresolve") {
    if (await DSUI.confirm(tr("{0} の完了を取り消しますか？", { 0: k.key }), { ok: tr("取り消す"), danger: true })) jiraApi({ action: "resolved", task: id, undo: true }, tr("取り消しました"));
  }
}
// 画面で下書きを作るときの叩き台（tools/tasks.py の jira_draft_from_task と同じ考え方）
function jira_seed(t) {
  const reqs = (t.requirements || []).map(String); const bg = reqs.filter((r) => r.startsWith("背景"));
  return { summary: t.title, background: (bg.length ? bg : reqs).map((r) => `* ${r}`).join("\n"), details: t.next_action ? `* ${t.next_action}` : "", deliverables: "" };
}

// ================= ビュー: チケット一覧 =================
function viewJira() {
  const rows = JIRA.tickets.map((k) => BY_ID[k.task]).filter((t) => t && matches(t));
  const todo = rows.filter((t) => jiraTodo(t).length);
  const open = rows.filter((t) => t.jira.state === "open" && !todo.includes(t));
  const done = rows.filter((t) => t.jira.state === "resolved" && !todo.includes(t));
  const none = TASKS.filter((t) => isActive(t) && !t.jira && jiraEligible(t) && matches(t)).sort(sortTasks);
  const row = (t) => { const k = t.jira; const url = jiraUrl(k); const td = jiraTodo(t);
    return `<div class="j-row" data-task="${esc(t.id)}" style="--pc:${t.project.color}">
      <span class="dot"></span>
      <span class="j-row-key">${k.key ? (url ? `<a class="inline-link" href="${esc(url)}" target="_blank" rel="noopener">${esc(k.key)}</a>` : esc(k.key)) : `<span class="muted">${tr("未発行")}</span>`}</span>
      <span class="j-row-main"><b>${esc(k.summary || t.title)}</b><small>${t.parentT?.jira?.key ? tr("親 {0} · ", { 0: esc(t.parentT.jira.key) }) : ""}<span class="task-id">${esc(t.id)}</span> ${tr("{0} · タスク: {1}{2}", { 0: esc(t.title), 1: STATUS[t.status] || "", 2: (k.comments || []).length ? tr(" · コメント {0}", { 0: k.comments.length }) : "" })}</small>
        ${td.length ? `<small class="j-row-todo">${I.alert}${td.map(esc).join(" / ")}</small>` : ""}</span>
      <span class="badge jira-badge js-${esc(k.state)}">${esc(tr(JIRA_ST[k.state] || k.state))}</span>
      ${k.key ? copyBtn(k.key, tr("チケット番号をコピーしました")) : ""}
    </div>`; };
  const sec = (title, icon, ts, i, empty) => `<section class="panel reveal" style="--i:${i}"><div class="panel-head"><h2>${I[icon]}${title} <span class="count">${ts.length}</span></h2></div>${ts.length ? `<div class="j-list">${ts.map(row).join("")}</div>` : `<div class="empty">${empty}</div>`}</section>`;
  return `
  <div class="page-head reveal">
    <div><h1>${tr("チケット管理")}</h1><div class="sub">${tr("起票文・番号・進捗コメントをタスクに紐づけます。")}</div></div>
    ${subSeg("jira", subBadges())}
  </div>
  ${EDIT || SERVED ? "" : `<div class="readonly-note reveal">${I.alert}<span>${tr("表示専用です。下書き作成・番号登録などは")} <code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で行えます。")}</span></div>`}
  ${!JIRA.settings.browse_url ? `<div class="readonly-note reveal">${I.link}<span>${tr("番号からチケットを開くには、AI に起票先の閲覧 URL を伝えてください。")}</span></div>` : ""}
  <div class="stack" style="gap:20px">
    ${sec(tr("要対応"), "alert", todo, 1, tr("要対応のチケットはありません"))}
    ${sec(tr("発行済み（対応中）"), "play", open, 2, tr("なし"))}
    ${sec(tr("完了済み"), "check", done, 3, tr("なし"))}
    <details class="panel reveal j-none" style="--i:4"><summary class="panel-head"><h2>${tr("{0}チケット未作成のタスク", { 0: I.plus })} <span class="count">${none.length}</span></h2><span class="sub">${tr("対象の大枠（{0}）。タスクを開いて下書きを作成", { 0: (JIRA.settings.projects || []).map((id) => esc(PROJECTS.find((p) => p.id === id)?.short || id)).join("・") })}</span></summary>${taskList(none, { compact: true, empty: tr("なし") })}</details>
  </div>`;
}

// 設定には利用状況とチケット一覧へのリンクを出す
function settingsJiraCard() {
  const on = jiraUsed();
  const n = on ? jiraTodoTasks().length : 0;
  return settingsIntCard({ id: "jira", icon: I.ticket, name: tr("チケット管理"), desc: tr("起票文・番号・進捗コメントを管理"), on,
    status: on ? (n ? tr("やること {0}件", { 0: n }) : tr("使っています")) : "", warn: n > 0,
    actions: `<a class="btn sm" href="#/jira">${tr("開く")}</a>` });
}

// ---------- 本体へのつなぎ（features/packs.js。docs/packs.md） ----------
function jiraHydrate(d) {
JIRA = { settings: { headings: {}, projects: [], ...(d.jira?.settings || {}) }, tickets: d.jira?.tickets || [] };
for (const tk of JIRA.tickets) { const t = BY_ID[tk.task]; if (t) t.jira = tk; }
  return "";
}
jiraHydrate(D);
packSlotAdd("data", jiraHydrate);
packSub({ route: "jira", render: viewJira, shown: jiraUsed, badge: () => (jiraUsed() ? jiraTodoTasks().length : 0) });
packSlotAdd("today.tasks", () => jiraTodayPanel(5));
packSlotAdd("task.badges", (t) => jiraBadge(t));
packSlotAdd("task.detail", (t) => jiraSection(t));
packSlotAdd("settings.integrations", () => settingsJiraCard());
// チケットのボタン（data-jira）。本体の画面の他のクリックより先に受ける
document.addEventListener("click", (e) => {
  const ja = e.target.closest?.("[data-jira]"); if (!ja) return;
  e.preventDefault(); e.stopPropagation(); jiraUi(ja.dataset.jira, ja.dataset.task, ja.dataset.index);
}, true);
