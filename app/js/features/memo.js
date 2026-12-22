/* Bridge — メモ帳
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= メモ帳（data/memos/）。書いた時間帯（会議・作業の枠）を一緒に残し、会議メモは後で Claude が /memo で整理する =================
const MEMO = { list: null, loading: false, cur: null, mode: "edit", sel: null, busy: false };
const MEMO_MODES = [
  ["edit", "見たまま編集", "見たままで書く（見出し・箇条書き・太字がその場で見える）"],
  ["split", "Markdownを編集", "Markdown の記号で書く（右にできあがりを表示）"],
  ["view", "プレビュー", "読むだけ"],
];
const MEMO_DRAFT = "focus-memo-draft";
const memoKind = (title) => /🗓/.test(title) ? "meeting" : /💬/.test(title) ? "comm" : /🎯/.test(title) ? "focus" : "other";
const ctxLabel = (c) => c ? `${c.date && c.date !== iso(new Date()) ? mdw(pd(c.date)) + " " : ""}${c.time || ""} ${planTitle(c.title)}`.trim() : "";
// 今日の時間帯の候補: daily の時間割 ＋ 固定会議（重複は除く）
function memoSlots(d = new Date()) {
  const day = iso(d), out = [], seen = new Set();
  const add = (time, title, task) => { const k = time + "|" + title.replace(/^\S+\s/, "").replace(/[（(].*$/, ""); if (seen.has(k)) return; seen.add(k); out.push({ date: day, time, title, kind: memoKind(title), task: task || undefined }); };
  for (const b of D.daily?.[day]?.blocks || []) if (!/不参加|昼休み/.test(b.title)) add(`${b.start}-${b.end}`, b.title, b.task);
  for (const m of meetingsFor(pd(day))) if (!m.off) add(m.time, "🗓 " + m.title);
  return out.sort((a, b) => hm(a.time.split("-")[0]) - hm(b.time.split("-")[0]));
}
// 今の時間帯（会議・連絡を優先。会議が終わって15分以内もその会議）
function memoNowCtx() {
  const n = new Date(), now = n.getHours() * 60 + n.getMinutes();
  const sl = memoSlots(n).map((x) => ({ ...x, s: hm(x.time.split("-")[0]), e: hm(x.time.split("-")[1]) }));
  const pri = { meeting: 0, comm: 1, focus: 2, other: 3 };
  const hit = sl.filter((x) => x.s <= now && now < x.e).sort((a, b) => pri[a.kind] - pri[b.kind])[0]
    || sl.filter((x) => x.kind === "meeting" && x.e <= now && now - x.e <= 15).pop();
  if (!hit) return null; const { s, e, ...c } = hit; return c;
}
async function loadMemos(force = false) {
  if (!SERVED || MEMO.loading || (MEMO.list && !force)) return;
  MEMO.loading = true;
  try { const r = await apiGet("/api/memos"); MEMO.list = r.memos; MEMO.tpls = r.templates || [];
    const m = MEMO.cur?.id && MEMO.cur.meta && MEMO.list.find((x) => x.id === MEMO.cur.id);   // 開いているメモが AI で整理・タスク化されていたら、印を合わせる
    if (m) Object.assign(MEMO.cur.meta, { status: m.status, tasks: m.tasks, minutes: m.minutes }); } catch (e) { MEMO.list = []; toast(tr("メモを読めませんでした: {0}", { 0: e.message }), "err"); }
  MEMO.loading = false; if (route() === "memo") render(false);
}
// Blank notes are not saved, except one that was saved blank on purpose (a note made for a recording): its title can still change
const memoSavable = (c) => !!c.text.trim() || !!(c.id && !c.saved.trim());
const memoDirty = (c) => c.text !== c.saved || (c.title || "") !== (c.savedTitle || "") || (c.parent || "") !== (c.savedParent || "");   // 親ページ（memo-pages.js）も
function memoDraftSave() { try { if (MEMO.cur?.dirty) localStorage.setItem(MEMO_DRAFT, JSON.stringify({ id: MEMO.cur.id, text: MEMO.cur.text, title: MEMO.cur.title || "", context: MEMO.cur.context, parent: MEMO.cur.parent || "", savedParent: MEMO.cur.savedParent || "" })); else localStorage.removeItem(MEMO_DRAFT); } catch {} }
async function memoNew(parent = "") {
  if (!(await memoLeaveOk())) return;
  MEMO.cur = { id: null, text: "", saved: "", title: "", savedTitle: "", parent, savedParent: "", context: memoNowCtx(), dirty: false, meta: null }; MEMO.sel = [0, 0]; MC.quote = null; MC.reply = null;
  MEMO.mode = "edit";
  MEMO.edFocus = true;
  render(false);
}
// 別のメモ・新規に移るとき: 書きかけは自動保存して移る（本文が空のときだけ確かめる）
const memoLeaveOk = async () => { const c = MEMO.cur; if (!c?.dirty) return true; if (memoSavable(c)) { memoAutoSave(c); return true; } return askOk(tr("保存していない変更があります。破棄しますか？")); };
// 自動保存: 書く手が止まって 2.5 秒・別のタブや画面に移ったとき。Git へのバックアップは Ctrl+S（と、ほかの保存のついで）のときだけ
let memoAutoT;
function memoAutoQueue() { clearTimeout(memoAutoT); memoAutoT = setTimeout(() => memoAutoSave(), 2500); }
async function memoAutoSave(c = MEMO.cur) {
  if (c === MEMO.cur) clearTimeout(memoAutoT);
  if (!SERVED || !c?.dirty || !memoSavable(c)) return;
  if (c.saving || MEMO.busy) { c.again = true; return; }
  c.saving = true; const text = c.text, title = c.title || "", parent = c.parent || "";
  try {
    const r = await api("/api/memo", { action: "save", id: c.id || undefined, title, text, parent, context: c.context, quiet: true });
    c.id = r.memo.id; c.meta = r.memo.meta; c.saved = text; c.savedTitle = title; c.savedParent = parent; MEMO.list = r.memos; memoRelinked(r.memo);
    if (r.memo.text != null && c.text === text) { c.text = c.saved = r.memo.text; MEMO.edText = null; loadSecrets(true); if (MEMO.cur === c && route() === "memo") render(false); }  // 生の秘密は保管庫へ
    c.dirty = memoDirty(c); c.restored = false;
    if (MEMO.cur === c) { memoDraftSave(); memoStamp(); }
    memoListRefresh();
  } catch (e) { toast(tr("自動保存できませんでした: {0}", { 0: e.message }), "err"); }
  c.saving = false; if (c.again) { c.again = false; if (c.dirty) memoAutoSave(c); }
}
// タイトルを変えて、ほかのメモの [[旧タイトル]] を直したとき（サーバーの memo_action）
function memoRelinked(m) { if (m?.relinked?.length) toast(tr("ほかのメモのリンク {0}件も新しいタイトルに直しました", { 0: m.relinked.length })); MEMO.ml?.refresh(); }
function memoStamp() { const c = MEMO.cur, st = $(".memo-bar .memo-stamp"); if (st && c) st.innerHTML = c.dirty ? `<span class="memo-dirty">${tr("● 未保存")}</span>` : c.meta?.updated ? `<span class="sub">${tr("保存 {0}", { 0: esc(String(c.meta.updated).replace("T", " ")) })}</span>` : ""; }
function memoListRefresh() { const el = route() === "memo" && $(".memo-list"); if (el) el.innerHTML = memoListHtml(); }
window.addEventListener("hashchange", () => { if (MEMO.cur?.dirty) memoAutoSave(MEMO.cur); });
document.addEventListener("visibilitychange", () => { if (document.hidden && MEMO.cur?.dirty) memoAutoSave(MEMO.cur); });
async function memoOpen(id, mode = "edit") {
  if (MEMO.cur?.id === id) return; if (!(await memoLeaveOk())) return;
  try { const j = await apiGet("/api/memo?id=" + encodeURIComponent(id)); MEMO.cur = { id: j.id, text: j.text, saved: j.text, title: j.meta.title || "", savedTitle: j.meta.title || "", parent: j.meta.parent || "", savedParent: j.meta.parent || "", context: j.meta.context || null, dirty: false, meta: j.meta, comments: j.comments || [] }; MEMO.mode = mode; MEMO.sel = null; MC.quote = null; MC.reply = null; render(false); }
  catch (e) { toast(tr("開けませんでした: {error}", { error: e.message }), "err"); }
}
async function memoSave() {
  const c = MEMO.cur; if (!c || MEMO.busy) return;
  if (!memoSavable(c)) { toast(tr("空のメモは保存しません"), "warn"); return; }
  chatPickClose();
  MEMO.busy = true; clearTimeout(memoAutoT);
  while (c.saving) await new Promise((r) => setTimeout(r, 50));   // 自動保存の途中なら待つ（新しいメモが2つできないように）
  try {
    const r = await api("/api/memo", { action: "save", id: c.id || undefined, title: c.title || "", text: c.text, parent: c.parent || "", context: c.context });
    if (r.memo.text != null) { c.text = r.memo.text; MEMO.edText = null; loadSecrets(true); }  // 生の秘密は保管庫へ移り、本文は 🔒名前 に置き換わった
    c.id = r.memo.id; c.meta = r.memo.meta; c.saved = c.text; c.savedTitle = c.title || ""; c.savedParent = c.parent || ""; c.dirty = false; MEMO.list = r.memos; memoDraftSave(); memoRelinked(r.memo);
    if (r.memo.masked?.length) toast(tr("保存しました（秘密らしいもの {0}件を保管庫へ移し、🔒{1} に置き換えました）", { 0: r.memo.masked.length, 1: r.memo.masked.join("・🔒") }), "warn");
    else toast(c.context?.kind === "meeting" ? tr("保存しました（会議メモ。あとで Claude に整理を頼めます）") : tr("保存しました"));
  } catch (e) { toast(tr("保存できませんでした: {error}", { error: e.message }), "err"); }
  MEMO.busy = false; if (route() === "memo") render(false);
}
async function memoDelete() {
  const c = MEMO.cur; if (!c) return;
  if (!c.id) { MEMO.cur = null; memoDraftSave(); render(false); return; }
  if (!await askOk(tr("このメモを削除しますか？（Git のバックアップからは戻せます）"))) return;
  try { const r = await api("/api/memo", { action: "delete", id: c.id }); MEMO.list = r.memos; MEMO.cur = null; memoDraftSave(); toast(tr("削除しました")); render(false); }
  catch (e) { toast(tr("削除できませんでした: {error}", { error: e.message }), "err"); }
}
// 会議の AI の要約（Teams の Copilot・Google Meet の Gemini など）を貼り付けて取り込む。日付と会議名から、その日の会議の枠を自動で選ぶ
function memoImport() {
  const dlg = document.createElement("dialog"); dlg.className = "ask memo-imp";
  dlg.innerHTML = `<form method="dialog"><h3>${tr("会議の AI の要約を取り込む")}</h3>
    <label>${tr("要約をそのまま貼り付け（Teams の Copilot の「会議のメモ」・Google Meet の「Gemini によるメモ」など）")}<textarea name="text" rows="12" required placeholder="${esc(tr("例: Teams の Copilot\n会議のメモ:\n* …\nフォローアップ タスク:\n* …\n\n例: Google Meet の Gemini\n〇〇定例 - 2026/11/18 15:00 JST - Gemini によるメモ\n概要 …\n推奨される次のステップ …"))}"></textarea></label>
    <div class="memo-imp-row"><label>${tr("会議の日")}<input type="date" name="date" value="${iso(new Date())}"></label><label>${tr("会議")}<select name="slot"></select></label></div>
    <label class="ld-chk"><input type="checkbox" name="auto" ${localStorage.getItem("focus-min-auto") === "0" ? "" : "checked"}> ${tr("取り込んだら、すぐ AI で整理する（この画面のまま裏で決定事項・ToDo に整えてタスクに反映。終わったら知らせる）")}</label>
    <p class="ask-hint">${tr("要約のタイトル（例: 〇〇定例 11月10日、〇〇定例 - 2026/11/10 15:00）から日付と会議を自動で選びます。どのサービスの要約かも自動で見分けます。")}</p>
    ${askActions(tr("取り込む"))}</form>`;
  document.body.appendChild(dlg);
  const f = $("form", dlg); let slots = [];
  const fill = (pick) => {
    slots = memoSlots(pd(f.date.value) || new Date()).filter((x) => x.kind === "meeting" || x.kind === "comm");
    f.slot.innerHTML = `<option value="">${tr("（自動: 会議名から探す）")}</option>` + slots.map((x, i) => `<option value="${i}">${esc(x.time + " " + x.title)}</option>`).join("");
    if (pick) { const k = pick.replace(/\s/g, ""); const i = slots.findIndex((x) => { const t = x.title.replace(/^\S+\s/, "").replace(/\s/g, ""); return t && (k.includes(t) || t.includes(k)); }); if (i >= 0) f.slot.value = String(i); }
  };
  const detect = () => {
    const t = f.text.value; const m = t.match(/\[要約:\s*([^\]|]+?)\s*\|/); const name = m ? m[1].replace(/\s*\d{1,2}月\d{1,2}日\s*$/, "") : "";
    const d = (m?.[1] || t.slice(0, 400)).match(/(\d{1,2})月(\d{1,2})日/);
    if (d) { const n = new Date(); let x = new Date(n.getFullYear(), +d[1] - 1, +d[2]); if (x - n > 7 * 864e5) x.setFullYear(x.getFullYear() - 1); f.date.value = iso(x); }
    fill(name);
  };
  fill(); f.text.addEventListener("input", detect); f.date.addEventListener("change", () => fill());
  dlg.addEventListener("close", async () => {
    const ok = dlg.returnValue === "ok" && f.text.value.trim(); const text = f.text.value, auto = f.auto.checked;
    try { localStorage.setItem("focus-min-auto", auto ? "1" : "0"); } catch {} const sl = f.slot.value === "" ? null : { ...slots[+f.slot.value], date: f.date.value };
    dlg.remove(); if (!ok) return;
    try {
      const r = await api("/api/memo", { action: "import", text, context: sl });
      MEMO.list = r.memos; await loadMinutes(true); location.hash = "#/minutes"; minSelect("m:" + r.memo.id);
      const c = r.memo.meta.context || {}; toast(tr("取り込みました（{0} {1} {2}）", { 0: c.date || "", 1: c.time || "", 2: planTitle(c.title || "").replace(/^\S+\s/, "") }));
      if (auto) minOrganize(r.memo.id);
    } catch (e) { toast(tr("取り込めませんでした: {0}", { 0: e.message }), "err"); }
  });
  dlg.showModal(); f.text.focus();
}
function memoItem(m) {
  const c = m.context; const on = MEMO.cur?.id === m.id;
  const ic = c ? (c.kind === "meeting" ? I.cal : c.kind === "comm" ? I.chat : c.kind === "focus" ? I.target : I.clock) : "";
  const tm = (m.created || "").slice(11, 16);
  return `<button class="memo-item ${on ? "on" : ""}" data-memo-open="${esc(m.id)}">
    <span class="memo-item-t"><b>${esc(m.title)}</b>${recMark(m)}${m.source ? `<span class="memo-src" title="${tr("{0} の要約", { 0: esc(recapLabel(m.source)) })}">${esc(recapLabel(m.source))}</span>` : ""}<span class="memo-st ${m.status}">${m.minutes ? tr("議事録あり") : m.tasks?.length ? tr("タスク化") : m.status === "organized" ? tr("整理済み") : c?.kind === "meeting" ? tr("未整理") : ""}</span></span>
    <small>${esc(tm)}${c ? ` · ${ic}${esc(planTitle(c.title).replace(/^\S+\s/, ""))}` : ""}</small></button>`;
}
function memoListHtml() {
  const q = state.q.toLowerCase().trim();
  const list = (MEMO.list || []).filter((m) => !m.source).filter((m) => !q || (m.title + " " + m.preview + " " + (m.context?.title || "")).toLowerCase().includes(q));
  const byDay = {}; list.forEach((m) => (byDay[m.id.slice(0, 10)] ||= []).push(m));
  return MEMO.list == null ? loadingShape("list") : (q ? "" : recOrphanHtml()) + (!list.length ? q ? `<div class="ds-empty-line">${tr("見つかりません")}</div>`
      : DSUI.empty({ icon: I.edit, title: tr("まだメモはありません"), button: SERVED ? { label: tr("新しいメモ"), data: { memoNew: "" } } : null })
    : q ? Object.entries(byDay).map(([d, ms]) => `<div class="memo-day">${esc(mdw(pd(d)))}</div>${ms.map((m) => `<div class="memo-node">${memoItem(m)}${memoPageMenu(m)}</div>`).join("")}`).join("")
    : memoTreeHtml(list));   // 探していないときは、子ページを親の下に（memo-pages.js）
}

function viewMemo() {
  const head = (extra = "") => `<div class="page-head memo-head reveal"><div><div class="eyebrow">MEMO › NOTES</div><h1>${tr("メモ帳")}</h1><div class="sub">${tr("Markdown でさっと書く（書く手が止まると自動で保存。Ctrl+S でバックアップまで）。書いた時間帯の会議・作業を一緒に残します。会議メモは「AI で議事録にする」で議事録（上の「議事録」）に、ふつうのメモは「タスク候補を出す」でタスクに整えられます（棚卸でも拾います）。会議の AI の要約（Copilot・Gemini など）は「議事録」から取り込みます")}</div></div><div class="head-tools">${subSeg("memo")}${extra}</div></div>`;
  if (!SERVED) return head() + `<div class="readonly-note reveal">${I.alert}<span>${tr("メモ帳は")} <code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  loadMemos(); loadSecrets();
  if (!MEMO.cur) {
    MEMO.mode = "edit";
    let dr = null; try { dr = JSON.parse(localStorage.getItem(MEMO_DRAFT) || "null"); } catch {}
    if (dr && (dr.text || dr.title)) { MEMO.cur = { id: dr.id || null, text: dr.text, saved: "", title: dr.title || "", savedTitle: "", parent: dr.parent || "", savedParent: dr.savedParent || "", context: dr.context || null, dirty: true, meta: null, restored: true }; }
    else MEMO.cur = { id: null, text: "", saved: "", title: "", savedTitle: "", parent: "", savedParent: "", context: memoNowCtx(), dirty: false, meta: null };
  }
  const c = MEMO.cur; const listHtml = memoListHtml();
  const ctxKey = (x) => x ? `${x.date}|${x.time}|${x.title}` : "";
  const slots = [null, ...memoSlots()];
  let selected = slots.findIndex((x) => ctxKey(x) === ctxKey(c.context));
  if (selected < 0) { slots.splice(1, 0, c.context); selected = 1; }
  const items = slots.map((x, i) => ({
    attrs: `data-memo-ctx="${i}"`,
    name: x ? ctxLabel(x) + (x.task ? ` [${x.task}]` : "") : tr("時間帯: なし（ふつうのメモ）"),
    on: i === selected,
  }));
  const ctxSel = pickHtml({ cap: tr("このメモの時間帯"), capHidden: true, icon: "clock", label: items[selected].name, down: true, cls: "memo-ctx",
    title: tr("このメモを書いた時間帯（会議中のメモは、後で議事録に整理するときに使います）"),
    groups: [{ items }] });
  MEMO._slots = slots;
  const kindNote = c.context?.kind === "meeting" ? `<span class="badge st-waiting" title="${tr("「AI で議事録にする」で、決定事項・ToDo に整理してタスクに反映します")}">${tr("{0}会議メモ", { 0: I.users })}</span>${c.id && c.meta?.status !== "organized" ? `<button class="btn sm primary" data-memo-organize title="${tr("保存してから、AI に議事録へ整理してもらう（この画面のまま裏で動き、終わったら知らせる）")}">${tr("{0}AI で議事録にする", { 0: I.target })}</button>` : ""}` : "";
  // ふつうのメモ（会議メモ・AI の要約 以外）: AI にタスクへ振り分けてもらう。済んだら作ったタスクへのリンク
  const isPlain = c.context?.kind !== "meeting" && !c.meta?.source;
  const toTask = isPlain && c.meta?.status !== "organized" && c.text.trim() ? `<button class="btn sm primary" data-memo-totask title="${tr("保存してから、チャットで AI にメモを読んでもらい、タスクにするもの・既存タスクに足すもの・タスクにしないものに分けてもらう（確かめてから追加）")}">${tr("{0}タスク候補を出す", { 0: I.target })}</button>` : "";
  const madeTasks = (c.meta?.tasks || []).map((id) => BY_ID[id] ? `<button class="badge" data-open-task="${esc(id)}" title="${esc(BY_ID[id].title || "")}">${I.target}${esc(id)}</button>` : `<span class="badge">${esc(id)}</span>`).join("");
  const taskLink = c.context?.task && BY_ID[c.context.task] ? `<button class="badge" data-open-task="${esc(c.context.task)}">${I.target}${esc(c.context.task)}</button>` : "";
  const mlinks = (c.meta?.links || []).filter((l) => /^https?:/.test(l.url || "")).map((l) => `<a class="badge" href="${esc(l.url)}" target="_blank" rel="noopener">${I.link}${esc(l.title || tr("リンク"))}</a>`).join("") + (c.meta?.source ? `<span class="badge">${esc(recapLabel(c.meta.source))}</span>` : "");
  const minBtn = c.meta?.minutes ? `<button class="btn sm primary" data-doc="${esc(c.meta.minutes)}" title="${esc(c.meta.minutes)}">${tr("{0}議事録を開く", { 0: I.note })}</button>` : "";
  const status = c.meta?.status === "organized" ? `<span class="badge st-done">${tr("{0}整理済み", { 0: I.check })}</span>` : "";
  const stamp = `<span class="memo-stamp">${c.dirty ? `<span class="memo-dirty">${tr("● 未保存{0}", { 0: c.restored ? tr("（前回の下書きを復元）") : "" })}</span>` : c.meta?.updated ? `<span class="sub">${tr("保存 {0}", { 0: esc(String(c.meta.updated).replace("T", " ")) })}</span>` : ""}</span>`;
  const preview = MEMO.mode !== "edit" ? `<article class="md-body memo-preview">${c.text.trim() ? DOMPurify.sanitize(marked.parse(c.text, { gfm: true, breaks: true })) : `<p class="sub">${tr("（まだ何も書いていません）")}</p>`}</article>` : "";
  const editor = MEMO.mode === "edit" ? `<div id="memoEdHost" class="memo-ed-host"><div class="memo-src">${memoToolsHtml()}<div class="sub" style="padding:16px 22px">${tr("エディタを読み込み中…")}</div></div></div>` : MEMO.mode !== "view" ? `<div class="memo-src">${memoToolsHtml()}<textarea id="memoText" class="memo-text" spellcheck="false">${esc(c.text)}</textarea></div>` : "";
  return head(`<div class="memo-actions">${memoModeMenu()}
      <button class="btn" data-memo-new title="${tr("新しいメモ")}">${tr("{0}新規", { 0: I.plus })}</button></div>`) + `
  <div class="memo-layout">
    <aside class="panel memo-list reveal" style="--i:1">${listHtml}</aside>
    <section class="panel memo-editor reveal" style="--i:2">
      <div class="memo-bar">${ctxSel}${recBarHtml(c)}${secBarHtml()}${kindNote}${toTask}${minBtn}${taskLink}${madeTasks}${mlinks}${status}<div class="memo-note-tools">${stamp}${c.id ? `<button type="button" class="icon-btn sm" data-memo-tpl-save title="${tr("このページをテンプレートに保存")}" aria-label="${tr("このページをテンプレートに保存")}">${I.copy}</button><button class="icon-btn sm" data-memo-history title="${tr("版の履歴")}" aria-label="${tr("版の履歴")}">${I.clock}</button>` : ""}<button class="icon-btn sm" data-memo-del aria-label="${esc(tr(c.id ? "削除" : "破棄"))}">${I.trash}</button><span class="memo-note-actions-host">${memoActionsMenu(c)}</span></div></div>
      ${recListHtml(c)}
      ${memoCrumbHtml(c)}
      <div class="memo-title-row">
        <input id="memoTitle" class="memo-title" type="text" maxlength="120" autocomplete="off" placeholder="${tr("タイトル")}" value="${esc(c.title || "")}" ${MEMO.mode === "view" ? "readonly" : ""}>
        ${memoParentPickHtml(c)}
      </div>
      ${memoTplHtml(c)}
      <div class="memo-body ${MEMO.mode}">${editor}${preview}</div>
      ${memoRelHtml(c)}
      ${memoCmtsHtml(c)}
    </section>
  </div>`;
}
function memoModeMenu() {
  const label = tr("表示モード");
  return pickHtml({
    label, down: true, cls: "memo-mode-pick", hot: MEMO.mode !== "edit",
    tip: tr("{0}（x キーで表示を切り替え）", { 0: label }),
    groups: [{ items: MEMO_MODES.map(([mode, name, note]) => ({
      attrs: `data-memo-mode="${mode}"`, name: tr(name), note: tr(note), on: MEMO.mode === mode,
    })) }],
  });
}
function memoSetMode(mode) {
  chatPickClose();
  if (MEMO.mode !== mode) {
    MEMO.mode = mode;
    const end = MEMO.cur.text.length;
    MEMO.sel ??= [end, end];
    MEMO.noFocus = true;
    render(false);
  }
  $(".memo-mode-pick [data-chat-pick]")?.focus({ preventScroll: true });
}
// 書式のツールバー。「書く」（Toast UI）と「Markdown」で、同じアイコン・同じ並び・同じ大きさにそろえる
// アイコンは線の SVG（24×24）。Toast UI のボタンには CSS のマスクで同じ絵を当てる（memoIconCss）
const MEMO_ICON = {
  heading: "M6 4v16M18 4v16M6 12h12",
  bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z",
  italic: "M19 4h-9M14 20H5M15 4 9 20",
  mark: "M9 15l-3 3h4l1.5-1.5M9 15l6.5-6.5 3 3L12 18M9 15l3 3M4 21h16",
  strike: "M16 5.5A3.6 3.6 0 0 0 12.6 4H11a3.5 3.5 0 0 0-1 6.9M14 12a3.5 3.5 0 0 1-1 7h-2.4A3.6 3.6 0 0 1 7.6 17M4 12h16",
  ul: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  ol: "M10 6h10M10 12h10M10 18h10M4 4.5h1.2V9M4 9h2.4M6.3 19H4c0-1.2 2.3-1.8 2.3-3.1 0-.8-.6-1.3-1.2-1.3-.6 0-1 .3-1.2.8",
  todo: "M3.5 5.5l1.7 1.7L8.5 4M3.5 15.5l1.7 1.7 3.3-3.2M12 6h8M12 12h8M12 18h8",
  indent: "M3 8l4 4-4 4M11 6h10M11 12h10M11 18h10",
  outdent: "M7 8l-4 4 4 4M11 6h10M11 12h10M11 18h10",
  hr: "M4 12h16M8 7h8M8 17h8",
  quote: "M4 5v14M9 7h11M9 12h11M9 17h7",
  table: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 9.5h16M4 14.5h16M10 4v16",
  link: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  code: "M16 17l5-5-5-5M8 7l-5 5 5 5",
  image: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 16l4.5-4.5 4 4 2.5-2.5 5 5M15.5 8.5h.01",
  codeblock: "M5 3.5h14a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5zM10 9.5 7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5",
};
const memoSvg = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${MEMO_ICON[k]}"/></svg>`;
// [種類, アイコン, 説明]。"|" は区切り。並びは「書く」（Toast UI の toolbarItems）と同じ
const MEMO_TOOLS = [
  ["h2", "heading", "見出し（行頭に ##）"], ["bold", "bold", "太字（Ctrl+B）"], ["italic", "italic", "斜体（Ctrl+I）"], ["strike", "strike", "取り消し線"], ["mark", "mark", "マーカー（==…==）"], "|",
  ["ul", "ul", "箇条書き（Ctrl+Shift+8）"], ["ol", "ol", "番号付き（Ctrl+Shift+7）"], ["todo", "todo", "チェックボックス（Ctrl+Shift+9）"], ["indent", "indent", "字下げ（Tab）"], ["outdent", "outdent", "字下げを戻す（Shift+Tab）"], "|",
  ["hr", "hr", "区切り線"], ["quote", "quote", "引用"], ["table", "table", "表"], ["link", "link", "リンク（Ctrl+K）"], ["image", "image", "画像（貼り付け・ドラッグでも入る）"], "|",
  ["code", "code", "コード（`…`）"], ["codeblock", "codeblock", "コードブロック"]];
const memoToolsHtml = () => `<div class="memo-tools" role="toolbar" aria-label="${tr("書式")}">${MEMO_TOOLS.map((t) => t === "|" ? `<span class="mt-sep"></span>` : `<button type="button" class="mt-btn" data-mfmt="${t[0]}" data-hint="${esc(tr(t[2]))}" aria-label="${esc(tr(t[2]))}">${memoSvg(t[1])}</button>`).join("")}</div>`;
// Toast UI のツールバーのボタン（背景画像のアイコン）を、同じ線の SVG に差し替える CSS
(function memoIconCss() {
  const tui = { heading: "heading", bold: "bold", italic: "italic", strike: "strike", mark: "mark", "bullet-list": "ul", "ordered-list": "ol", "task-list": "todo", indent: "indent", outdent: "outdent", hrline: "hr", quote: "quote", table: "table", link: "link", image: "image", code: "code", codeblock: "codeblock" };
  const url = (k) => `url("data:image/svg+xml,${encodeURIComponent(memoSvg(k).replace(' aria-hidden="true"', ' xmlns="http://www.w3.org/2000/svg"').replace("currentColor", "#000"))}")`;
  const st = document.createElement("style"); st.id = "memo-icons";
  st.textContent = Object.entries(tui).map(([c, k]) => `.memo-ed .toastui-editor-toolbar-icons.${c}::before{-webkit-mask-image:${url(k)};mask-image:${url(k)}}`).join("\n");
  document.head.appendChild(st);
})();
function memoFmt(kind, btn) {
  const ta = $("#memoText"); if (!ta) return;
  ta.focus();
  let a = ta.selectionStart, b = ta.selectionEnd; const v = ta.value;
  const put = (from, to, text, selA, selB) => { ta.setSelectionRange(from, to); if (!document.execCommand("insertText", false, text)) { ta.setRangeText(text, from, to, "end"); ta.dispatchEvent(new Event("input", { bubbles: true })); } ta.setSelectionRange(selA, selB); MEMO.sel = [selA, selB]; };
  const wrap = (pre, suf = pre, ph = tr("文字")) => {
    const sel = v.slice(a, b);
    if (sel.startsWith(pre) && sel.endsWith(suf) && sel.length >= pre.length + suf.length) { const t = sel.slice(pre.length, sel.length - suf.length); put(a, b, t, a, a + t.length); return; }  // もう付いていれば外す
    if (v.slice(a - pre.length, a) === pre && v.slice(b, b + suf.length) === suf) { put(a - pre.length, b + suf.length, sel, a - pre.length, b - pre.length); return; }
    const t = sel || ph; put(a, b, pre + t + suf, a + pre.length, a + pre.length + t.length);
  };
  const lines = (fn) => {  // 選んだ行すべてに。全部に付いていれば外す
    const s0 = v.lastIndexOf("\n", a - 1) + 1; let e0 = v.indexOf("\n", b > a && v[b - 1] === "\n" ? b - 1 : b); if (e0 < 0) e0 = v.length;
    const ls = v.slice(s0, e0).split("\n"); const out = fn(ls).join("\n"); put(s0, e0, out, s0, s0 + out.length);
  };
  const LIST = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> |#{1,6} )?/;
  const prefixLines = (mk, test) => lines((ls) => { const all = ls.every((l) => !l.trim() || test.test(l)); let n = 0; return ls.map((l) => { if (!l.trim()) return l; const m = l.match(LIST); const ind = m[1], body = l.slice(m[0].length); n++; return all ? ind + body : ind + mk(n) + body; }); });
  if (kind === "bold") wrap("**"); else if (kind === "italic") wrap("*"); else if (kind === "strike") wrap("~~"); else if (kind === "mark") markPalette(btn || ta, (c) => { const r = markTextarea(v, a, b, c); if (!r) return; let i = 0, j = 0; while (i < v.length && v[i] === r[0][i]) i++; while (j < v.length - i && j < r[0].length - i && v[v.length - 1 - j] === r[0][r[0].length - 1 - j]) j++; ta.focus(); put(i, v.length - j, r[0].slice(i, r[0].length - j), r[1], r[2]); });   // color palette (md-mark.js); only the changed part is replaced, so undo stays small
  else if (kind === "code") { const sel = v.slice(a, b); if (sel.includes("\n")) { const t = "```\n" + sel.replace(/\n$/, "") + "\n```"; put(a, b, t, a + 4, a + 4 + sel.replace(/\n$/, "").length); } else wrap("`", "`", tr("コード")); }
  else if (kind === "link") { const sel = v.slice(a, b) || tr("リンクの文字"); const isUrl = /^https?:\/\//.test(sel); const t = isUrl ? tr("[リンクの文字]({0})", { 0: sel }) : `[${sel}](https://)`; const at = isUrl ? a + 1 : a + sel.length + 3; put(a, b, t, at, isUrl ? at + 6 : at + 8); }
  else if (kind === "hr") { const s0 = v.lastIndexOf("\n", a - 1) + 1; const pre = v.slice(s0, a).trim() ? "\n\n" : (s0 > 0 && v[s0 - 2] !== "\n" ? "\n" : ""); const t = pre + "---\n"; put(a, b, t, a + t.length, a + t.length); }
  else if (kind === "codeblock") { const sel = v.slice(a, b).replace(/\n$/, ""); const s0 = v.lastIndexOf("\n", a - 1) + 1; const pre = a > s0 ? "\n" : ""; const t = pre + "```\n" + sel + "\n```\n"; put(a, b, t, a + pre.length + 4, a + pre.length + 4 + sel.length); }
  else if (kind === "table") { const s0 = v.lastIndexOf("\n", a - 1) + 1; const pre = v.slice(s0, a).trim() ? "\n\n" : ""; const t = pre + `| ${tr("項目")} | ${tr("内容")} |\n| --- | --- |\n|  |  |\n`; put(b, b, t, b + pre.length + 2, b + pre.length + 2 + tr("項目").length); }
  else if (kind === "image") { memoImgPick((u) => memoImgInsert(u)); return; }
  else if (kind === "indent") lines((ls) => ls.map((l) => l.trim() ? "  " + l : l));
  else if (kind === "outdent") lines((ls) => ls.map((l) => l.replace(/^ {1,2}/, "")));
  else if (kind === "h2") prefixLines(() => "## ", /^\s*#{1,6} /);
  else if (kind === "ul") prefixLines(() => "- ", /^\s*[-*+] (?!\[[ xX]\] )/);
  else if (kind === "ol") prefixLines((n) => n + ". ", /^\s*\d+[.)] /);
  else if (kind === "todo") prefixLines(() => "- [ ] ", /^\s*[-*+] \[[ xX]\] /);
  else if (kind === "quote") prefixLines(() => "> ", /^\s*> /);
}
// 画像: data/memos/img/ に置き、本文には ![画像](/api/memo-img/<名前>) を入れる
async function memoImgUpload(blob) {
  if (!blob?.type?.startsWith("image/")) return null;
  if (blob.size > 10_000_000) { toast(tr("画像が大きすぎます（10MB まで）"), "err"); return null; }
  try {
    const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
    return (await api("/api/memo", { action: "image", data })).url + "?w=50";   // 最初は幅 50%（画像をクリックして変えられる）
  } catch (e) { toast(tr("画像を貼れませんでした: {0}", { 0: e.message }), "err"); return null; }
}
function memoImgPick(done) {
  const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/png,image/jpeg,image/gif,image/webp"; inp.multiple = true;
  inp.onchange = async () => { for (const f of inp.files) { const u = await memoImgUpload(f); if (u) done(u); } }; inp.click();
}
// Markdown 欄のカーソル位置に入れる（前後を改行で区切る）
function memoImgInsert(url) {
  const ta = $("#memoText"); if (!ta) return;
  const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
  const t = (a > 0 && v[a - 1] !== "\n" ? "\n" : "") + `![${tr("画像")}](${url})\n`;
  ta.focus(); ta.setSelectionRange(a, b);
  if (!document.execCommand("insertText", false, t)) { ta.setRangeText(t, a, b, "end"); ta.dispatchEvent(new Event("input", { bubbles: true })); }
  MEMO.sel = [ta.selectionStart, ta.selectionEnd];
}
async function memoImgFiles(e, files) {
  const imgs = [...(files || [])].filter((f) => f.type.startsWith("image/")); if (!imgs.length) return;
  e.preventDefault(); for (const f of imgs) { const u = await memoImgUpload(f); if (u) memoImgInsert(u); }
}
// 画像の大きさとキャプション。Markdown のまま残す: 幅は URL の ?w=<%>、キャプションは画像のすぐ下の行の *斜体*（alt にも同じ文字）
const MEMO_IMG_RE = (name) => new RegExp(`!\\[([^\\]]*)\\]\\((/api/memo-img/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?:\\?w=(\\d+))?\\)((?:[ \\t]*(?:<br>|\\\\)?\\n+)[ \\t]*\\*([^*\\n]+)\\*)?`);
const memoImgName = (src) => (String(src || "").match(/\/api\/memo-img\/([^?#/]+)/) || [])[1];
const memoImgW = (src) => +(String(src || "").match(/[?&]w=(\d+)/) || [])[1] || 0;
function memoImgSize(root) {
  root?.querySelectorAll?.("img").forEach((im) => {
    if (!memoImgName(im.getAttribute("src"))) return;
    const w = memoImgW(im.getAttribute("src")); const v = w ? w + "%" : "";
    if (im.style.width !== v) im.style.width = v; im.classList.add("memo-img"); im.title = tr("クリックで大きさ・キャプションを変える");
  });
}
// 本文の中の画像（名前で探す）の幅・キャプションを書き換える
function memoImgApply(name, w, cap) {
  const c = MEMO.cur; if (!c) return; const re = MEMO_IMG_RE(name); const m = c.text.match(re); if (!m) { toast(tr("本文の中に画像が見つかりません"), "warn"); return; }
  cap = cap.replace(/[*\]\n]/g, "").trim();
  const keep = m[4] && m[5] !== m[1] ? m[4] : "";   // 下の斜体の行が alt と違えば、キャプションではないのでそのまま残す
  const t = c.text.replace(re, `![${cap || tr("画像")}](${m[2]}${w && w < 100 ? "?w=" + w : ""})${cap ? `\n*${cap}*` : ""}${keep}`);
  if (MEMO.ed && $("#memoEdHost")) { MEMO.mt.load(t); return; }   // change で memoChanged が走る
  const ta = $("#memoText"); if (ta) { ta.value = t; ta.dispatchEvent(new Event("input", { bubbles: true })); return; }
  memoChanged("text", t); render(false);
}
function memoImgPanel(im) {
  const name = memoImgName(im.getAttribute("src")); if (!name || !MEMO.cur) return;
  const m = MEMO.cur.text.match(MEMO_IMG_RE(name)); const w0 = +(m?.[3]) || 100, cap0 = m?.[5] && m[5] === m[1] ? m[5] : "";
  $(".memo-img-pop")?.remove();
  const pop = document.createElement("div"); pop.className = "memo-img-pop";
  pop.innerHTML = `<div class="mip-row"><span class="sub">${tr("大きさ")}</span>${[25, 50, 75, 100].map((x) => `<button type="button" class="btn sm" data-w="${x}">${x}%</button>`).join("")}</div>
    <div class="mip-row"><input type="range" min="10" max="100" step="5" value="${w0}"><b class="mip-w">${w0}%</b></div>
    <label class="mip-row"><span class="sub">${tr("キャプション")}</span><input type="text" maxlength="120" placeholder="${tr("画像の説明（空ならなし）")}" value="${esc(cap0)}"></label>
    <div class="mip-row mip-act"><button type="button" class="btn sm" data-x>${tr("キャンセル")}</button><button type="button" class="btn sm primary" data-ok>OK</button></div>`;
  document.body.appendChild(pop);
  const r = im.getBoundingClientRect(); pop.style.top = Math.min(innerHeight - pop.offsetHeight - 8, Math.max(8, r.bottom + 6)) + "px"; pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left)) + "px";
  const rg = $("input[type=range]", pop), cap = $("input[type=text]", pop), wl = $(".mip-w", pop), prev = im.style.width;
  const setW = (v) => { rg.value = v; wl.textContent = v + "%"; im.style.width = v + "%"; };
  rg.addEventListener("input", () => setW(+rg.value));
  pop.querySelectorAll("[data-w]").forEach((b) => b.addEventListener("click", () => setW(+b.dataset.w)));
  const close = (ok) => { pop.remove(); document.removeEventListener("mousedown", out, true); if (ok) memoImgApply(name, +rg.value, cap.value); else im.style.width = prev; };
  const out = (e) => { if (!pop.contains(e.target)) close(false); };
  setTimeout(() => document.addEventListener("mousedown", out, true));
  $("[data-ok]", pop).addEventListener("click", () => close(true)); $("[data-x]", pop).addEventListener("click", () => close(false));
  pop.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); close(true); } else if (e.key === "Escape") close(false); });
  cap.focus(); cap.select();
}
document.addEventListener("click", (e) => { const im = e.target instanceof Element && e.target.closest(".memo-ed img.memo-img, .memo-preview img.memo-img"); if (im && route() === "memo") { e.preventDefault(); memoImgPanel(im); } });
document.addEventListener("paste", (e) => { if (e.target.id === "memoText" && !mdtPasteTextarea(e)) memoImgFiles(e, e.clipboardData?.files); });   // タブ区切りは表に（md-table.js）
document.addEventListener("dragover", (e) => { if (e.target.id === "memoText" && [...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); });
document.addEventListener("drop", (e) => { if (e.target.id === "memoText") memoImgFiles(e, e.dataTransfer?.files); });
document.addEventListener("mousedown", (e) => { if (e.target.closest?.("[data-mfmt]")) e.preventDefault(); });  // 本文の選択を外さない
document.addEventListener("click", (e) => { const b = e.target.closest?.("[data-mfmt]"); if (b) memoFmt(b.dataset.mfmt, b); });
// 見たままのエディタ（Toast UI Editor。保存は Markdown のまま）。一度だけ作り、描き直しのたびに同じ要素を差し込む
async function memoEditor() {
  if (MEMO.ed) return MEMO.ed;
  if (!window.toastui?.Editor) {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/toastui-editor.min.css"; document.head.appendChild(css);
    const load = (src) => new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = src; sc.onload = res; sc.onerror = () => rej(new Error(tr("{0} を読めません", { 0: src }))); document.head.appendChild(sc); });
    await load("vendor/toastui-editor-all.min.js"); await load("vendor/toastui-ja-jp.min.js");
  }
  const el = document.createElement("div"); el.className = "memo-ed";
  const mt = mdtCreate(), mb = mdbCreate({ items: mdrSlashItems }), ml = mdlCreate(), mr = mdrCreate(), mc = mcCreate();   // 表（md-table.js）・「/」のメニュー（md-blocks.js）・[[リンク]]（memo-pages.js）・@メンバーとタスク（memo-refs.js）・コメントの印（memo-history.js）
  const ed = new toastui.Editor({ el, height: "auto", minHeight: "460px", initialEditType: "wysiwyg", hideModeSwitch: true, language: uiLocale(),
    usageStatistics: false, autofocus: false, initialValue: "", plugins: [mt.plugin, mb.plugin, ml.plugin, mr.plugin, mc.plugin, rectEditorPlugin, mathEditPlugin, markEditPlugin],
    toolbarItems: [["heading", "bold", "italic", "strike", markToolbarItem()], ["ul", "ol", "task", "indent", "outdent"], ["hr", "quote", "table", "link", "image"], ["code", "codeblock"]],
    hooks: { addImageBlobHook: (blob, cb) => { memoImgUpload(blob).then((u) => u && cb(u, tr("画像"))); } } });  // 貼り付け・ドラッグ・画像ボタン
  const changed = () => { if (MEMO.edMute || !MEMO.cur) return; const md = mt.markdown(); MEMO.edText = md; memoChanged("text", md); };
  ed.on("change", changed); mt.attach(ed, el, changed); mb.attach(ed, el); ml.attach(ed, el); mr.attach(ed, el); MEMO.ml = ml; MEMO.mr = mr; MEMO.mc = mc;
  el.querySelectorAll(".ProseMirror").forEach((x) => x.setAttribute("spellcheck", "false"));
  new MutationObserver(() => memoImgSize(el)).observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });  // 日本語・英字に赤い波線が出ないように
  MEMO.ed = ed; MEMO.edEl = el; MEMO.mt = mt; return ed;
}
async function memoMountEditor(restoreFocus) {
  const failed = (el, e) => { el.innerHTML = `<div class="readonly-note">${I.alert}<span>${tr("エディタを読めませんでした（{0}）。「…」の「Markdownを編集」から書けます。", { 0: esc(e.message) })}</span></div>`; };
  const host = $("#memoEdHost"); if (!host) return;
  let ed; try { ed = MEMO.ed || await memoEditor(); } catch (e) { failed(host, e); return; }
  const h = $("#memoEdHost"); if (!h || !MEMO.cur) return;  // 読み込み中に画面が変わった
  h.replaceChildren(MEMO.edEl);
  if (MEMO.edFor !== MEMO.cur || MEMO.edText !== MEMO.cur.text) {
    MEMO.edMute = true;
    try { MEMO.mt.load(MEMO.cur.text || ""); MEMO.edFor = MEMO.cur; MEMO.edText = MEMO.cur.text; }
    catch (e) { MEMO.edFor = null; failed(h, e); return; }   // the shared editor still holds the previous memo: do not show it
    finally { MEMO.edMute = false; }
  }
  // 同じメモの描き直しでは、差し戻したエディタの選択位置で入力を続ける。
  if (MEMO.edFocus || restoreFocus) { MEMO.edFocus = false; ed.focus(); }
}
// 本文・タイトルが変わったとき（エディタ・Markdown 欄・タイトル欄で共通）
function memoChanged(field, value) {
  const c = MEMO.cur; if (!c) return; const was = c.dirty;
  if (field === "title") c.title = value; else if (field === "parent") c.parent = value; else c.text = value;
  c.dirty = memoDirty(c); c.restored = false;
  memoDraftSave(); if (c.dirty) memoAutoQueue();
  if (was !== c.dirty) memoStamp();
  if (field === "text") memoActionsPaint(c);
  if (field === "text" && value.trim()) $(".memo-tpls")?.remove();   // 書き始めたらテンプレートの選択は消す（memo-refs.js）
}
function memoDecoratePreview(pv, text) {
  secDecorate(pv); memoImgSize(pv); mdtPreview(pv, text); mdbPreview(pv); mdlPreview(pv); mdrPreview(pv); rectPreview(pv); mcPreview(pv);
}
function memoAfter(restoreEditorFocus = false) {
  const noFocus = MEMO.noFocus; MEMO.noFocus = false;   // 表示の切り替えのときは、カーソルの位置だけ戻して本文には入らない
  memoDecoratePreview($(".memo-preview"), MEMO.cur?.text); MEMO.mc?.refresh();
  if ($("#memoEdHost")) { memoMountEditor(restoreEditorFocus); return; }
  const ta = $("#memoText"); if (!ta) return;
  if (MEMO.sel) { if (!noFocus) ta.focus(); ta.setSelectionRange(...MEMO.sel); ta.scrollTop = MEMO.scroll || 0; }
}
// ↓ でメニューのボタン → タイトル → 本文と下り、タイトルで ↑ を押すとメニューのボタンへ戻る
function memoBodyFocus() { if (MEMO.ed && $("#memoEdHost")) { MEMO.ed.focus(); return; } const ta = $("#memoText"); if (ta) { ta.focus(); MEMO.sel = [ta.selectionStart, ta.selectionEnd]; } }
let memoPrevT;
document.addEventListener("input", (e) => {
  if ((e.target.id !== "memoText" && e.target.id !== "memoTitle") || !MEMO.cur) return;
  const c = MEMO.cur;
  if (e.target.id === "memoText") { MEMO.sel = [e.target.selectionStart, e.target.selectionEnd]; MEMO.scroll = e.target.scrollTop; }
  memoChanged(e.target.id === "memoTitle" ? "title" : "text", e.target.value);
  if (MEMO.mode === "split") { clearTimeout(memoPrevT); memoPrevT = setTimeout(() => { const pv = $(".memo-preview"); if (pv) { pv.innerHTML = c.text.trim() ? DOMPurify.sanitize(marked.parse(c.text, { gfm: true, breaks: true })) : ""; memoDecoratePreview(pv, c.text); } }, 200); }
});
document.addEventListener("keyup", (e) => { if (e.target.id === "memoText") { MEMO.sel = [e.target.selectionStart, e.target.selectionEnd]; MEMO.scroll = e.target.scrollTop; } });
document.addEventListener("click", (e) => { if (e.target.id === "memoText") MEMO.sel = [e.target.selectionStart, e.target.selectionEnd]; });
document.addEventListener("click", (e) => {
  const opt = e.target.closest?.("[data-memo-ctx]");
  if (!opt || !MEMO.cur) return;
  chatPickClose();
  if (opt.getAttribute("aria-selected") !== "true") {
    const slot = MEMO._slots[Number(opt.dataset.memoCtx)];
    MEMO.cur.context = slot ? { ...slot } : null;
    MEMO.cur.dirty = true; memoDraftSave(); memoAutoQueue();
    MEMO.noFocus = true;
    render(false);
  }
  $(".memo-ctx [data-chat-pick]")?.focus({ preventScroll: true });
});
document.addEventListener("keydown", (e) => {
  if (route() !== "memo") return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); memoSave(); return; }
  if (e.target.id === "memoTitle" && (e.key === "Enter" || e.key === "ArrowDown") && !e.isComposing && !e.shiftKey && !e.altKey) { e.preventDefault(); memoBodyFocus(); return; }
  if (e.target.id === "memoTitle" && e.key === "ArrowUp" && !e.isComposing && !e.shiftKey && !e.altKey) { const b = $(".memo-mode-pick [data-chat-pick]"); if (b) { e.preventDefault(); b.focus(); } return; }
  if (e.key === "ArrowDown" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && $("#memoTitle")) {
    const a = document.activeElement; if (a === document.body || a?.matches?.(".memo-mode-pick:not(.open) [data-chat-pick]")) { e.preventDefault(); $("#memoTitle").focus(); return; }
  }
  if (e.target.id === "memoText" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.isComposing) {  // 書式のショートカット
    const k = e.key.toLowerCase(), sh = e.shiftKey, c = e.code;
    const kind = !sh && k === "b" ? "bold" : !sh && k === "i" ? "italic" : !sh && k === "k" ? "link" : sh && c === "Digit8" ? "ul" : sh && c === "Digit7" ? "ol" : sh && c === "Digit9" ? "todo" : null;
    if (kind) { e.preventDefault(); memoFmt(kind); return; }
  }
  if (e.target.id === "memoText" && e.key === "Tab" && !e.isComposing) {  // Tab で字下げ（箇条書きのネスト）
    e.preventDefault(); const ta = e.target, s0 = ta.selectionStart, s1 = ta.selectionEnd;
    const ls = ta.value.lastIndexOf("\n", s0 - 1) + 1;
    if (e.shiftKey) { if (ta.value.slice(ls, ls + 2) === "  ") { ta.setRangeText("", ls, ls + 2, "preserve"); } }
    else ta.setRangeText("  ", ls, ls, "preserve");
    ta.selectionStart = Math.max(ls, s0 + (e.shiftKey ? -2 : 2)); ta.selectionEnd = Math.max(ls, s1 + (e.shiftKey ? -2 : 2));
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (e.target.id === "memoText" && e.key === "Enter" && !e.isComposing && !e.shiftKey) {  // 箇条書き・チェックボックスの続きを自動で
    const ta = e.target, s0 = ta.selectionStart; const ls = ta.value.lastIndexOf("\n", s0 - 1) + 1; const line = ta.value.slice(ls, s0);
    const m = line.match(/^(\s*)([-*]|\d+\.)\s(\[[ x]\]\s)?/); if (!m) return;
    e.preventDefault();
    if (line.trim() === m[0].trim()) { ta.setRangeText("", ls, s0, "end"); }
    else { const num = /\d+\./.test(m[2]) ? `${parseInt(m[2]) + 1}.` : m[2]; ta.setRangeText(`\n${m[1]}${num} ${m[3] ? "[ ] " : ""}`, s0, ta.selectionEnd, "end"); }
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
});
window.addEventListener("beforeunload", (e) => { if (MEMO.cur?.dirty) { e.preventDefault(); e.returnValue = ""; } });

// メモ帳の会議メモを、保存してから AI に議事録へ整理してもらう
async function memoOrganize() {
  const c = MEMO.cur; if (!c?.id) return;
  if (c.dirty) { await memoSave(); if (MEMO.cur?.dirty) return; }
  minOrganize(c.id);
}
document.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("[data-memo-organize]")) memoOrganize(); });

// ふつうのメモを、保存してから AI にタスクへ振り分けてもらう（/memo の「ふつうのメモ → タスク」）
async function memoToTask() {
  const c = MEMO.cur; if (!c || !c.text.trim()) return;
  if (c.dirty || !c.id) { await memoSave(); if (MEMO.cur?.dirty || !MEMO.cur?.id) return; }
  const name = (c.title || (MEMO.list || []).find((m) => m.id === c.id)?.title || "").slice(0, 40);
  const text = tr("メモ帳のメモ「{0}」（メモ {1}）をタスクにして。/memo の「ふつうのメモ → タスク」の手順で、新しいタスク・既存タスクに足すもの・タスクにしないものに分けて表で見せ、確かめてから追加してください。", { 0: name, 1: c.id });
  MEMO.list = null;   // 終わったら、次にメモ帳を開いたときに読み直す
  chatOpenNew({ proj: "" }, text, tr("メモをタスクに: {0}", { 0: name }).slice(0, 60));
}
document.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("[data-memo-totask]")) memoToTask(); });
