/* Bridge — スマホの画面: メモ（画面いっぱいに書く・タイトル・太字などの書式・最近のメモは右上のボタンから・AI に整理）
 * 書いた時間帯（今の会議・作業の枠）を自動で付けて保存する（PC の画面のメモ帳と同じ context。会議メモは /memo で議事録に）。
 * 本文は PC の画面のメモ帳と同じ見たままのエディタ（Toast UI。メモの画面を開いたときだけ読み込む）。書式のボタンは自前で、保存は Markdown。
 * エディタを読めなかったときは Markdown の記号を入れる欄（textarea）で書く。
 * 使う API: /api/memo（action: save は新しいメモだけ・comment はコメントの追加・返信・解決）・/api/memos（一覧とテンプレート）・GET /api/memo?id=（1件を読む。&history=1・&v= で版）
 * @メンバー・タスクの印・「/タスクにする」・テンプレート（memo-refs.js）、コメント・AI のレビュー（memo-history.js）は PC と共通
 * mobile.js より先に読み込む。M・$・esc・api・toast・render・openSheet・closeSheet・IC は mobile.js、memoSlots・nowSlot・slotLabel は day.js */
"use strict";

const MEMO_IC = {
  mark: '<svg viewBox="0 0 24 24"><path d="M9 15l-3 3h4l1.5-1.5M9 15l6.5-6.5 3 3L12 18M9 15l3 3M4 21h16"/></svg>',
  table: '<svg viewBox="0 0 24 24"><path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 9.5h16M4 14.5h16M10 4v16"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>',
  back: I.left,
  bold: '<svg viewBox="0 0 24 24"><path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" stroke-width="2.4"/></svg>',
  heading: '<svg viewBox="0 0 24 24"><path d="M6 5v14M16 5v14M6 12h10" stroke-width="2.2"/></svg>',
  ul: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/></svg>',
  todo: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="6" height="6" rx="1.2"/><path d="m3.8 16.2 1.8 1.8 3.2-3.5M12 7h9M12 17h9"/></svg>',
  strike: '<svg viewBox="0 0 24 24"><path d="M4 12h16M16.5 7.5C16 5.8 14.3 5 12 5c-2.8 0-4.5 1.3-4.5 3.2 0 1.5 1 2.4 3 3M8 16.5c.6 1.7 2.2 2.5 4.3 2.5 2.8 0 4.5-1.3 4.5-3.3 0-.8-.2-1.4-.7-1.9"/></svg>',
};
const MEMO_FMT = [["bold", "太字"], ["heading", "見出し"], ["ul", "箇条書き"], ["todo", "チェックリスト"], ["strike", "取り消し線"], ["mark", "マーカー"], ["table", "表"]];

// 付ける時間帯: 選んだもの（M.memoCtx。"none" は付けない）が無ければ今の時間帯
const memoCtx = () => M.memoCtx === "none" ? null : M.memoCtx || nowSlot();
const memoPh = () => memoCtx()?.kind === "meeting" ? tr("会議のメモ（あとで議事録に整えられます）") : tr("思いついたこと・やること");
// 空のときだけ出すテンプレート（議事録・決定の記録・ふりかえり・設計メモと、PC で保存した自分のテンプレート）
function memoTplChips() {
  if (M.memoText.trim() || typeof memoBuiltinTpls !== "function") return "";
  if (M.memoTpls === undefined) { M.memoTpls = null; loadMemos(); }   // 自分のテンプレートは /api/memos と一緒に届く
  const own = (M.memoTpls || []).map((t) => ({ key: "own:" + t.name, name: t.name, text: t.text }));
  return `<div class="memo-tpls">${[...memoBuiltinTpls({ context: memoCtx() }), ...own].map((t) => `<button type="button" class="memo-tpl" data-m-tpl="${esc(t.key)}">${esc(t.name)}</button>`).join("")}</div>`;
}
function memoUseTpl(key) {
  const own = key.startsWith("own:") && (M.memoTpls || []).find((t) => t.name === key.slice(4));
  const t = own ? { text: own.text } : memoBuiltinTpls({ context: memoCtx() }).find((x) => x.key === key); if (!t) return;
  if (t.title && !M.memoTitle) { M.memoTitle = t.title; localStorage.setItem("m-memo-title-draft", M.memoTitle); }
  memoTextChanged(t.text.replace(/\s+$/, "")); render();
}
function viewMemo() {
  const ctx = memoCtx(), slots = memoSlots();
  const opts = `<option value="">${tr("今の時間帯に合わせる")}</option><option value="none" ${M.memoCtx === "none" ? "selected" : ""}>${tr("付けない")}</option>`
    + slots.map((s, i) => `<option value="${i}" ${M.memoCtx && M.memoCtx !== "none" && M.memoCtx.time === s.time && M.memoCtx.title === s.title ? "selected" : ""}>${esc(slotLabel(s))}</option>`).join("");
  return `<div class="m-pad">
    <div class="m-pad-top">
      <label class="m-ctx${ctx ? "" : " none"}${ctx?.kind === "meeting" ? " meeting" : ""}">${ctx ? `${IC.clock}<span>${esc(slotLabel(ctx))}</span>` : `<span>${tr("時間帯を付けない")}</span>`}${IC.down}
        <select id="m-memo-ctx" aria-label="${tr("このメモの時間帯")}">${opts}</select></label>
      <button class="m-icon" data-memo-list aria-label="${tr("最近のメモ")}" title="${tr("最近のメモ")}">${MEMO_IC.list}</button></div>
    <section class="m-panel m-compose">
      <input class="m-memo-tin" id="m-memo-title" aria-label="${tr("タイトル")}" placeholder="${tr("タイトル")}" value="${esc(M.memoTitle)}" enterkeyhint="next">
      ${memoTplChips()}
      <div class="m-fmt" role="toolbar" aria-label="${tr("書式")}">${MEMO_FMT.map(([k, l]) => `<button data-memo-fmt="${k}" aria-label="${tr(l)}" title="${tr(l)}">${MEMO_IC[k]}</button>`).join("")}
        <button class="m-btn" data-memo-save ${M.saving || !M.memoText.trim() ? "disabled" : ""}>${tr("保存")}</button></div>
      ${M.memoEdFail ? `<textarea class="m-input" id="m-memo" aria-label="${tr("メモ")}" placeholder="${memoPh()}">${esc(M.memoText)}</textarea>` : `<div class="m-memo-host" id="m-memo-host"></div>`}
    </section></div>`;
}

// ================= 見たままのエディタ（一度だけ作り、描き直しのたびに同じ要素を差し込む） =================
const MED = { ed: null, el: null, mt: null, loading: null, mute: false };
function memoLoadEditor() {
  if (MED.loading) return MED.loading;
  const load = (src) => new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = src; sc.onload = res; sc.onerror = () => rej(new Error(src)); document.head.appendChild(sc); });
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/toastui-editor.min.css"; document.head.appendChild(css);
  return MED.loading = (window.toastui?.Editor ? Promise.resolve() : load("vendor/toastui-editor-all.min.js")).then(() => {
    const el = document.createElement("div"); el.className = "m-memo-ed";
    const mt = typeof mdtCreate === "function" ? mdtCreate() : null;   // 表の列幅・操作バー（js/features/md-table.js）
    const mb = typeof mdbCreate === "function" ? mdbCreate({ items: mdrSlashItems }) : null;   // 「/」のメニュー（md-blocks.js）
    const mr = typeof mdrCreate === "function" ? mdrCreate() : null;   // @メンバー・タスクの印（memo-refs.js）
    const ed = new toastui.Editor({ el, height: "100%", initialEditType: "wysiwyg", hideModeSwitch: true, toolbarItems: [], usageStatistics: false,
      autofocus: false, initialValue: "", placeholder: memoPh(), theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light", plugins: [mt?.plugin, mb?.plugin, mr?.plugin, typeof mathEditPlugin === "function" ? mathEditPlugin : null, typeof markEditPlugin === "function" ? markEditPlugin : null].filter(Boolean) });
    MED.mt = mt || { attach() {}, load: (md) => ed.setMarkdown(md, false), markdown: () => ed.getMarkdown() };
    const changed = () => { if (MED.mute) return; memoTextChanged(MED.mt.markdown().replace(/\s+$/, "")); };
    ed.on("change", changed); MED.mt.attach(ed, el, changed); mb?.attach(ed, el); mr?.attach(ed, el);
    MED.mute = true; MED.mt.load(M.memoText); MED.mute = false;
    el.querySelectorAll(".ProseMirror").forEach((x) => x.setAttribute("spellcheck", "false"));
    MED.ed = ed; MED.el = el;
  });
}
// 描き直したあと（render から）: エディタを置き直す。書いている途中なら書く位置も戻す
function memoMount(hadFocus) {
  const host = $("#m-memo-host"); if (!host) return;
  if (!MED.ed) {
    host.innerHTML = loadingShape("doc");
    memoLoadEditor().then(() => memoMount(false), () => { M.memoEdFail = true; render(); });
    return;
  }
  host.replaceChildren(MED.el);
  MED.ed.setPlaceholder?.(memoPh());
  if (MED.mt.markdown().replace(/\s+$/, "") !== M.memoText) {
    MED.mute = true;
    try { MED.mt.load(M.memoText); } catch { M.memoEdFail = true; render(); return; }   // write in the plain text field instead
    finally { MED.mute = false; }
  }
  if (hadFocus) MED.ed.focus();
}
const memoEdFocused = () => !!MED.el && MED.el.contains(document.activeElement);
function memoTextChanged(v) {
  M.memoText = v; localStorage.setItem("m-memo-draft", v);
  if (v.trim()) $(".m-compose .memo-tpls")?.remove();
  const b = $("[data-memo-save]"); if (b) b.disabled = M.saving || !v.trim();
}
const MEMO_CMD = { table: ["addTable", { rowCount: 3, columnCount: 2 }], bold: ["bold"], strike: ["strike"], mark: ["markToggle"], heading: ["heading", { level: 2 }], ul: ["bulletList"], todo: ["taskList"] };

// ================= 書式（エディタはそのコマンド。textarea のときは ** で囲む・行の頭に ## や - を付け外す） =================
function memoFormat(kind, btn) {
  if (kind === "mark" && btn && typeof markPalette === "function") {   // pick a color first (md-mark.js)
    markPalette(btn, (color) => {
      if (MED.ed && !M.memoEdFail) { MED.ed.exec("markToggle", { color }); MED.ed.focus(); return; }
      const ta = $("#m-memo"); const r = ta && markTextarea(ta.value, ta.selectionStart, ta.selectionEnd, color); if (!r) return;
      ta.value = r[0]; ta.setSelectionRange(r[1], r[2]); ta.dispatchEvent(new Event("input", { bubbles: true })); ta.focus();
    });
    return;
  }
  if (MED.ed && !M.memoEdFail) {
    if (kind === "table") MED.mt.exitTable?.();
    if (kind === "heading" && memoInHeading()) MED.ed.exec("heading", { level: 0 }); else MED.ed.exec(...MEMO_CMD[kind]);   // 見出しはもう一度押すと本文に戻す
    MED.ed.focus(); return;
  }
  const ta = $("#m-memo"); if (!ta) return;
  const v = ta.value; let s = ta.selectionStart, e = ta.selectionEnd;
  if (kind === "table") {   // 記号の欄: 2列の表のひな形
    const pre = s > 0 && v[s - 1] !== "\n" ? "\n\n" : "";
    ta.setRangeText(pre + `| ${tr("項目")} | ${tr("内容")} |\n| --- | --- |\n|  |  |\n`, s, e, "end"); ta.dispatchEvent(new Event("input", { bubbles: true })); ta.focus(); return;
  }
  const wrap = { bold: "**", strike: "~~", mark: "==" }[kind];
  if (wrap) {
    const n = wrap.length;
    if (v.slice(s - n, s) === wrap && v.slice(e, e + n) === wrap) { ta.setRangeText(v.slice(s, e), s - n, e + n, "select"); s -= n; e -= n; }   // もう囲んであれば外す
    else { ta.setRangeText(wrap + v.slice(s, e) + wrap, s, e); s += n; e += n; }
    ta.setSelectionRange(s, e);
  } else {
    const prefix = { heading: "## ", ul: "- ", todo: "- [ ] " }[kind];
    const a = v.lastIndexOf("\n", s - 1) + 1, z = v.indexOf("\n", e) < 0 ? v.length : v.indexOf("\n", e);
    const lines = v.slice(a, z).split("\n"), head = /^(#{1,6} |- \[[ xX]\] |[-*+] |\d+\. )/;
    const on = lines.every((l) => l.startsWith(prefix) && !(prefix === "- " && /^- \[[ xX]\] /.test(l)));   // 全部付いていれば外す
    const out = lines.map((l) => on ? l.slice(prefix.length) : prefix + l.replace(head, "")).join("\n");
    ta.setRangeText(out, a, z);
    const pos = a + out.length; ta.setSelectionRange(lines.length > 1 ? a : pos, pos);
  }
  ta.focus(); ta.dispatchEvent(new Event("input", { bubbles: true }));
}
function memoInHeading() {   // 選んでいるところ（カーソルのある行）が見出しか
  const sel = getSelection(); if (!sel?.rangeCount) return false;
  return [...MED.el.querySelectorAll(".toastui-editor-ww-container h1, .toastui-editor-ww-container h2, .toastui-editor-ww-container h3")].some((h) => sel.containsNode(h, true));
}
// 箇条書き・チェックリスト・番号の行で改行したら、次の行にも同じ記号を付ける（記号だけの行で改行したら記号を消す）
function memoContinue(e) {
  const ta = e.target, v = ta.value, s = ta.selectionStart;
  if (s !== ta.selectionEnd) return;
  const a = v.lastIndexOf("\n", s - 1) + 1, line = v.slice(a, s), m = line.match(/^(\s*)(- \[[ xX]\] |[-*+] |(\d+)\. )/);
  if (!m) return;
  e.preventDefault();
  if (line.length === m[0].length) ta.setRangeText("", a, s, "end");
  else { const next = m[3] ? `${+m[3] + 1}. ` : m[2].replace(/\[[xX]\]/, "[ ]"); ta.setRangeText("\n" + m[1] + next, s, s, "end"); }
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

// ================= 最近のメモ（右上のボタンで下から出す） =================
function openMemoList() {
  M.memoSheet = null; M.memoList = true;
  if (Date.now() - M.memosAt > 30000) loadMemos();   // 控えを出したまま取り直す
  const when = (m) => String(m.updated || m.created || "").slice(5, 16).replace("T", " ").replace("-", "/");
  const list = (M.memos || []).slice(0, 20);
  openSheet(`<div class="m-sheet-head"><b>${tr("最近のメモ")}</b>${mClose()}</div>
    <div class="m-sheet-list">${M.memos == null ? loadingShape("list") : list.length
      ? list.map((m) => `<button class="m-memo" data-memo-open="${esc(m.id)}"><span class="m-memo-title">${m.context?.kind === "meeting" ? `<i class="m-memo-k">${tr("会議")}</i>` : ""}${esc(m.title || tr("（無題）"))}</span>${m.preview ? `<span class="m-memo-pre">${esc(m.preview)}</span>` : ""}<time>${esc(when(m))}${m.context ? `　${esc(slotLabel(m.context))}` : ""}</time></button>`).join("")
      : `<div class="m-empty">${tr("まだありません")}</div>`}</div>`, tr("最近のメモ"));
}
async function loadMemos() {
  try { const r = await api("/api/memos"); M.memos = r.memos || []; const tp = r.templates || []; const was = M.memoTpls; M.memoTpls = tp;
    if (!was && tp.length && M.tab === "memo" && !M.memoText.trim() && !memoEdFocused()) render();
    M.memosAt = Date.now(); mcache.set("memos", M.memos.slice(0, 20)); } catch { M.memos ||= []; }
  if (M.memoList && !M.memoSheet && $(".m-sheet-bg:not(.out)")) openMemoList();
}
async function saveMemo() {
  const text = M.memoText.trim(), title = M.memoTitle.trim(); if (!text || M.saving) return;
  const ctx = memoCtx();
  M.saving = true; render();
  try {
    const j = await apiOnce("/api/memo", { action: "save", title, text, ...(ctx ? { context: ctx } : {}) });
    M.memos = j.memos || M.memos; mcache.set("memos", (M.memos || []).slice(0, 20)); M.memoText = ""; M.memoTitle = ""; if (MED.ed) { MED.mute = true; MED.mt.load(""); MED.mute = false; } M.memoCtx = null; localStorage.removeItem("m-memo-draft"); localStorage.removeItem("m-memo-title-draft");
    const id = j.id || j.memo?.id || M.memos?.[0]?.id;
    toast(tr("メモを保存しました"), id ? { label: tr("開く"), run: () => openMemo(id) } : {});
  } catch (e) { toast(tr("保存できませんでした: {0}", { 0: e.message }), { err: true }); }
  M.saving = false; render();
}
// 会議中なら今日タブの「会議メモを書く」から、その会議の時間帯を付けてメモタブへ
function startMeetingMemo(ctx) { M.memoCtx = ctx; M.tab = "memo"; localStorage.setItem("m-tab", "memo"); render(); scrollTo(0, 0); $("#m-memo")?.focus(); }

// ================= 1件を開く（下から出るシート。本文は読むだけ・コメントは書ける。本文の書き換えは PC の画面で） =================
const memoBack = () => M.memoSheet?.back ? `<button class="m-icon" data-memo-list aria-label="${tr("戻る")}">${MEMO_IC.back}</button>` : "";
async function openMemo(id) {
  M.memoSheet = { id, m: null, back: !!M.memoList && !!$(".m-sheet-bg:not(.out)") };
  openSheet(`<div class="m-sheet-head">${memoBack()}<b>${tr("メモ")}</b>${mClose()}</div>${loadingShape("doc")}`, tr("メモ"));
  try {
    const j = await api("/api/memo?id=" + encodeURIComponent(id));
    if (M.memoSheet?.id !== id) return;
    M.memoSheet.m = j; paintMemoSheet();
  } catch (e) { if (M.memoSheet?.id === id) { closeSheet(); toast(tr("開けませんでした: {0}", { 0: e.message }), { err: true }); } }
}
function paintMemoSheet() {
  const j = M.memoSheet?.m; if (!j) return;
  const meta = j.meta || {}, ctx = meta.context, meeting = ctx?.kind === "meeting" || !!meta.source, organized = meta.status && meta.status !== "raw";
  const when = String(meta.updated || meta.created || "").slice(0, 16).replace("T", " ");
  // One line break is a new line, as on the PC memo screen (memo.js)
  const body = window.DOMPurify && window.marked ? DOMPurify.sanitize(marked.parse(j.text || "", { gfm: true, breaks: true })) : esc(j.text).replace(/\n/g, "<br>");
  MC.quote = MC.quote && M.memoSheet.mcFor === j.id ? MC.quote : null; MC.reply = M.memoSheet.mcFor === j.id ? MC.reply : null; M.memoSheet.mcFor = j.id;
  openSheet(`<div class="m-sheet-head">${memoBack()}<b>${esc(meta.title || tr("（無題）"))}</b><button class="m-icon" data-memo-hist aria-label="${tr("版の履歴")}" title="${tr("版の履歴")}">${MEMO_IC.list}</button>${mClose()}</div>
    <div class="m-sheet-body"><div class="m-task-meta">${ctx ? `<span class="badge${meeting ? " st-doing" : ""}">${esc(slotLabel(ctx))}</span>` : ""}<span>${esc(when)}</span>${organized ? `<span class="badge st-done">${tr("整理済み")}</span>` : ""}</div>
      <article class="m-md">${body}</article>
      ${organized ? "" : `<button class="m-btn m-ts-chat" data-memo-ai="${meeting ? "minutes" : "tasks"}">${IC.spark}${meeting ? tr("AI に議事録へ整理してもらう") : tr("AI にタスクへ振り分けてもらう")}</button>`}
      ${typeof memoCmtsHtml === "function" ? memoCmtsHtml(j) : ""}
      <p class="m-sheet-note">${tr("本文の書き換え・削除は PC の画面のメモ帳で")}</p></div>`, tr("メモ"));
  if (typeof mdtPreview === "function") mdtPreview($(".m-sheet-bg .m-md"), j.text);
  if (typeof mdbPreview === "function") mdbPreview($(".m-sheet-bg .m-md"));   // パネル・展開・目次（md-blocks.js）
  if (typeof mdrPreview === "function") mdrPreview($(".m-sheet-bg .m-md"));   // @メンバー・タスクの印（memo-refs.js）
  if (typeof mcPreview === "function") mcPreview($(".m-sheet-bg .m-md"));     // コメントを付けた文字の印（memo-history.js）
}
// 版の履歴（読むだけ。戻すのは PC の画面で）: 版を選ぶと今の本文との違い
async function openMemoHistory() {
  const s = M.memoSheet, j = s?.m; if (!j) return;
  try { s.hist = { vs: (await api(`/api/memo?id=${encodeURIComponent(j.id)}&history=1`)).versions || [], v: null, data: null }; } catch (e) { toast(tr("開けませんでした: {0}", { 0: e.message }), { err: true }); return; }
  if (M.memoSheet !== s) return;
  paintMemoHistory(); const v = s.hist.vs[1] || s.hist.vs[0]; if (v) pickMemoVersion(v.v);
}
async function pickMemoVersion(v) {
  const s = M.memoSheet; if (!s?.hist) return; s.hist.v = v; s.hist.data = null; paintMemoHistory();
  try { const d = await api(`/api/memo?id=${encodeURIComponent(s.m.id)}&v=${encodeURIComponent(v)}`); if (M.memoSheet === s && s.hist?.v === v) { s.hist.data = d; paintMemoHistory(); } } catch (e) { toast(e.message, { err: true }); }
}
function paintMemoHistory() {
  const s = M.memoSheet, h = s?.hist; if (!h) return;
  const rows = h.data ? mhDiff(h.data.text, s.m.text || "") : null;
  openSheet(`<div class="m-sheet-head"><button class="m-icon" data-memo-hist-back aria-label="${tr("戻る")}">${MEMO_IC.back}</button><b>${tr("版の履歴")}</b>${mClose()}</div>
    <div class="m-sheet-body">${h.vs.length ? `<div class="m-hist-list">${h.vs.map((v, k) => `<button class="m-hist-v ${v.v === h.v ? "on" : ""}" data-memo-ver="${esc(v.v)}"><b>${esc(mhVerWhen(v))}</b><small>${k === 0 ? tr("最新") : esc(v.title)}</small></button>`).join("")}</div>
      <div class="mh-key"><i class="del">−</i>${tr("この版")}<i class="add">＋</i>${tr("今")}</div>
      <div class="mh-out">${!h.data ? loadingShape("doc") : rows ? `<div class="mh-diff">${mhDiffHtml(rows)}</div>` : `<pre class="mh-diff">${esc(h.data.text)}</pre>`}</div>`
      : `<div class="m-empty">${tr("まだ版はありません。保存すると残ります")}</div>`}
      <p class="m-sheet-note">${tr("前の版に戻すのは PC の画面のメモ帳で")}</p></div>`, tr("版の履歴"));
}

// PC の画面の「議事録にする」（minutes.js）・「タスクにする」（memo.js）と同じ頼み方で、新しい会話を始める
function memoToAI(kind) {
  const j = M.memoSheet?.m; if (!j) return;
  const meta = j.meta || {}, c = meta.context || {}, name = `${String(c.title || meta.title || "").replace(/^\S+\s/, "")} ${c.date || ""}`.trim();
  const title = String(meta.title || name).slice(0, 40);
  const text = kind === "minutes"
    ? tr("{0} の議事録を整理して（メモ {1}）。/memo の手順で、決定事項・ToDo・待ちに整えて大枠の作業フォルダの minutes/ に保存し、タスクに反映してください。", { 0: name, 1: j.id })
    : tr("メモ帳のメモ「{0}」（メモ {1}）をタスクにして。/memo の「ふつうのメモ → タスク」の手順で、新しいタスク・既存タスクに足すもの・タスクにしないものに分けて表で見せ、確かめてから追加してください。", { 0: title, 1: j.id });
  closeSheet(); M.memosAt = 0;
  chatStartNew(text, (kind === "minutes" ? tr("議事録: {0}", { 0: name }) : tr("メモをタスクに: {0}", { 0: title })).slice(0, 60));
}

document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  if (e.target.closest("[data-memo-save]")) { saveMemo(); return; }
  if (e.target.closest("[data-memo-list]")) { openMemoList(); return; }
  const f = e.target.closest("[data-memo-fmt]"); if (f) { memoFormat(f.dataset.memoFmt, f); return; }
  const o = e.target.closest("[data-memo-open]"); if (o) { openMemo(o.dataset.memoOpen); return; }
  const ai = e.target.closest("[data-memo-ai]"); if (ai) { memoToAI(ai.dataset.memoAi); return; }
  const tp = e.target.closest("[data-m-tpl]"); if (tp) { memoUseTpl(tp.dataset.mTpl); return; }
  if (e.target.closest("[data-memo-hist]")) { openMemoHistory(); return; }
  if (e.target.closest("[data-memo-hist-back]")) { if (M.memoSheet) M.memoSheet.hist = null; paintMemoSheet(); return; }
  const ver = e.target.closest("[data-memo-ver]"); if (ver) { pickMemoVersion(ver.dataset.memoVer); return; }
});
// 書式のボタンを押してもキーボードを閉じない（入力欄から離れない）
document.addEventListener("mousedown", (e) => { if (e.target.closest?.("[data-memo-fmt]")) e.preventDefault(); });
document.addEventListener("beforeinput", (e) => { if (e.target.id === "m-memo" && (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph")) memoContinue(e); });
document.addEventListener("keydown", (e) => {
  if (e.target.id === "m-memo-title" && e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("#m-memo")?.focus(); }
});
// キーボードの高さ（見えている範囲の下から画面の下まで）を --kb に入れ、メモの欄をキーボードの上までにする
if (window.visualViewport) {
  const kb = () => document.documentElement.style.setProperty("--kb", Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop) + "px");
  visualViewport.addEventListener("resize", kb); visualViewport.addEventListener("scroll", kb);
}
document.addEventListener("paste", (e) => { if (e.target.id === "m-memo" && typeof mdtPasteTextarea === "function") mdtPasteTextarea(e); });   // タブ区切りは表に
document.addEventListener("input", (e) => {
  if (e.target.id === "m-memo-title") { M.memoTitle = e.target.value; localStorage.setItem("m-memo-title-draft", M.memoTitle); }
  if (e.target.id === "m-memo") memoTextChanged(e.target.value);
});
document.addEventListener("change", (e) => {
  if (e.target.id !== "m-memo-ctx") return;
  const v = e.target.value; M.memoCtx = v === "" ? null : v === "none" ? "none" : memoSlots()[+v] || null; render();
});
