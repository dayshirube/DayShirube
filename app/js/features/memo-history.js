/* Bridge — メモ帳の版の履歴とコメント（memo.js から呼ぶ。サーバーは tools/memo_versions.py）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

const mhDay = (d) => typeof mdw === "function" ? mdw(d) : `${d.getMonth() + 1}/${d.getDate()}`;   // スマホには mdw が無い
const mhWhen = (s) => { const d = new Date(String(s || "").slice(0, 19)); return isNaN(d) ? String(s || "") : `${mhDay(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const mhMe = () => String((typeof ME !== "undefined" ? ME?.name : typeof D !== "undefined" ? D?.me?.name : "") || "").trim() || tr("自分");

const mhVerWhen = (v) => mhWhen(v.saved || v.v.replace("_", "T").replace(/(\d\d)(\d\d)(\d\d)$/, "$1:$2:$3"));
// ================= 版の履歴: 一覧・今の本文との差分・この版に戻す =================
// 行の差分（最長共通部分列）。大きすぎるときは null（全文を見せる）
function mhDiff(a, b) {
  const x = a.split("\n"), y = b.split("\n"); const n = x.length, m = y.length;
  if (n * m > 4e6) return null;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { out.push([" ", x[i]]); i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { out.push(["+", y[j]]); j++; }
    else { out.push(["-", x[i]]); i++; }
  }
  return out;
}
function mhDiffHtml(rows) {
  if (!rows.some((r) => r[0] !== " ")) return `<p class="sub">${tr("今の本文と同じです")}</p>`;
  const keep = rows.map((r, k) => r[0] !== " " || rows.slice(Math.max(0, k - 2), k + 3).some((q) => q[0] !== " "));   // 変わった行の前後 2 行だけ
  let html = "", skip = 0;
  rows.forEach((r, k) => {
    if (!keep[k]) { skip++; return; }
    if (skip) { html += `<div class="mh-skip">${tr("… 変わらない {0} 行 …", { 0: skip })}</div>`; skip = 0; }
    html += `<div class="mh-l ${r[0] === "+" ? "add" : r[0] === "-" ? "del" : ""}"><i>${r[0] === " " ? "" : r[0]}</i>${esc(r[1]) || "&nbsp;"}</div>`;
  });
  if (skip) html += `<div class="mh-skip">${tr("… 変わらない {0} 行 …", { 0: skip })}</div>`;
  return html;
}
async function memoHistory() {
  const c = MEMO.cur; if (!c?.id) return;
  let vs; try { vs = (await apiGet(`/api/memo?id=${encodeURIComponent(c.id)}&history=1`)).versions; } catch (e) { toast(e.message, "err"); return; }
  const dlg = document.createElement("dialog"); dlg.className = "ask mh-dlg";
  dlg.innerHTML = `<form method="dialog"><h3>${tr("版の履歴")}</h3>
    ${vs.length ? `<div class="mh-body"><div class="mh-list" role="listbox">${vs.map((v, k) => `<button type="button" role="option" data-mh-v="${esc(v.v)}"><b>${esc(mhVerWhen(v))}</b><small>${esc(v.title)}${k === 0 ? ` · ${tr("最新")}` : ""}</small></button>`).join("")}</div>
      <div class="mh-view"><div class="mh-top"><div class="seg mh-seg"><button type="button" class="on" data-mh-mode="diff">${tr("今との違い")}</button><button type="button" data-mh-mode="full">${tr("この版の全文")}</button></div><span class="mh-key"><i class="del">−</i>${tr("この版")}<i class="add">＋</i>${tr("今")}</span></div><div class="mh-out md-body"></div></div></div>`
      : `<p class="sub">${tr("まだ版はありません。保存すると残ります")}</p>`}
    ${askActions(vs.length ? tr("この版に戻す") : null, { cancel: tr("閉じる"), attrs: 'type="button" data-mh-restore' })}</form>`;
  document.body.appendChild(dlg);
  const S = { v: null, data: null, mode: "diff" };
  const paint = () => {
    const out = dlg.querySelector(".mh-out"); if (!out || !S.data) return;
    if (S.mode === "full") { out.classList.add("md-body"); out.innerHTML = DOMPurify.sanitize(marked.parse(S.data.text || "", { gfm: true, breaks: true })); return; }
    out.classList.remove("md-body"); const rows = mhDiff(S.data.text, MEMO.cur?.text || "");
    out.innerHTML = rows ? `<div class="mh-diff">${mhDiffHtml(rows)}</div>` : `<pre class="mh-diff">${esc(S.data.text)}</pre>`;
  };
  const pick = async (v) => {
    S.v = v; dlg.querySelectorAll("[data-mh-v]").forEach((b) => { b.classList.toggle("on", b.dataset.mhV === v); b.setAttribute("aria-selected", b.dataset.mhV === v); });
    try { S.data = await apiGet(`/api/memo?id=${encodeURIComponent(c.id)}&v=${encodeURIComponent(v)}`); paint(); } catch (e) { toast(e.message, "err"); }
  };
  dlg.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-mh-v]"); if (b) { pick(b.dataset.mhV); return; }
    const md = e.target.closest("[data-mh-mode]"); if (md) { S.mode = md.dataset.mhMode; dlg.querySelectorAll("[data-mh-mode]").forEach((x) => x.classList.toggle("on", x === md)); paint(); return; }
    if (e.target.closest("[data-mh-restore]") && S.data && MEMO.cur === c) {
      dlg.close(); c.text = S.data.text; MEMO.edText = null; memoChanged("text", c.text);
      if (c.title && S.data.title && S.data.title !== c.title) {   // タイトル欄に書いたページだけ（無いページの版の題は本文の1行目）
        c.title = S.data.title; memoChanged("title", c.title); }
      render(false); toast(tr("{0} の版に戻しました（保存すると新しい版になります）", { 0: mhWhen(S.data.saved) }));
    }
  });
  dlg.addEventListener("close", () => dlg.remove());
  showDismissibleDialog(dlg);
  if (vs.length) pick(vs.length > 1 ? vs[1].v : vs[0].v);   // ひとつ前の版から見る
}
document.addEventListener("click", (e) => { if (e.target.closest?.("[data-memo-history]")) memoHistory(); });

// ================= コメント: ページへのコメントと、本文の文字へのコメント（選んで「コメント」）。PC とスマホ（読むシート）で共通 =================
const MC = { quote: null, reply: null };   // 送る前の引用（本文の文字）・返信先のコメント
const mcIc = MDX.ic;
function memoCmtsHtml(c) {
  if (!c?.id) return "";
  const pc = MDX.pc(); const cs = c.comments || []; const open = cs.filter((x) => !x.resolved), done = cs.filter((x) => x.resolved);
  const to = MC.reply && cs.find((x) => x.id === MC.reply);
  const one = (x) => `<article class="mc-item ${x.resolved ? "done" : ""} ${x.by === "AI" ? "ai" : ""}" data-mc="${esc(x.id)}">
      <header><b>${x.by === "AI" ? mcIc("spark") : ""}${esc(x.by || "")}</b><span class="sub">${esc(mhWhen(x.at))}</span><span class="memo-spacer"></span>
        <button type="button" class="icon-btn sm" data-mc-resolve="${esc(x.id)}" title="${x.resolved ? tr("もう一度開く") : tr("解決にする")}" aria-label="${x.resolved ? tr("もう一度開く") : tr("解決にする")}">${x.resolved ? mcIc("undo") : mcIc("check")}</button>
        ${pc ? `<button type="button" class="icon-btn sm" data-mc-del="${esc(x.id)}" aria-label="${tr("削除")}">${mcIc("trash")}</button>` : ""}</header>
      ${x.quote ? `<button type="button" class="mc-quote" data-mc-quote="${esc(x.id)}" title="${tr("本文のこの場所へ")}">${esc(x.quote)}</button>` : ""}
      <p>${esc(x.text)}</p>
      ${(x.replies || []).map((r) => `<div class="mc-reply"><header><b>${esc(r.by || "")}</b><span class="sub">${esc(mhWhen(r.at))}</span></header><p>${esc(r.text)}</p></div>`).join("")}
      ${x.resolved ? "" : `<button type="button" class="mc-reply-btn" data-mc-reply="${esc(x.id)}">${tr("返信")}</button>`}
    </article>`;
  const pending = to ? `<div class="mc-pending"><span class="mc-to">${tr("{0} への返信", { 0: to.by || "" })}</span><button type="button" class="icon-btn sm" data-mc-unreply aria-label="${tr("返信をやめる")}">${mcIc("x")}</button></div>`
    : MC.quote ? `<div class="mc-pending"><span class="mc-quote">${esc(MC.quote)}</span><button type="button" class="icon-btn sm" data-mc-unquote aria-label="${tr("本文の文字を外す")}">${mcIc("x")}</button></div>` : "";
  return `<section class="memo-cmts" id="memoCmts"><h4>${mcIc("chat")}${tr("コメント")}${open.length ? `（${open.length}）` : ""}${pc ? "" : `<span class="memo-spacer"></span><button type="button" class="btn sm" data-mc-review title="${tr("AI が本文を読み、抜け・あいまいな所・矛盾などをコメントで指摘します（本文は直しません）")}">${mcIc("spark")}${tr("AI にレビュー")}</button>`}</h4>
    ${open.map(one).join("")}
    ${done.length ? `<details class="mc-done"><summary>${tr("解決済み {0}件", { 0: done.length })}</summary>${done.map(one).join("")}</details>` : ""}
    <div class="mc-new">${pending}
      <textarea id="mcText" rows="2" placeholder="${to ? tr("返信を書く") : pc ? tr("コメントを書く（Ctrl+Enter で送る）") : tr("コメントを書く")}"></textarea><button type="button" class="btn sm primary" data-mc-add>${mcIc("send")}${tr("送る")}</button></div>
  </section>`;
}
function memoActionsPaint(c) {
  const host = $(".memo-note-actions-host");
  if (!host) return;
  const button = host.querySelector("[data-mc-review]");
  const cannotReview = !c.text.trim() || MEMO_REVIEW.has(c.id);
  const save = host.querySelector("[data-memo-save]");
  const cannotSave = !c.text.trim() || MEMO.busy;
  if (button?.disabled !== cannotReview || save?.disabled !== cannotSave) {
    const focused = host.contains(document.activeElement);
    host.innerHTML = memoActionsMenu(c);
    if (focused) host.querySelector("[data-chat-pick]")?.focus({ preventScroll: true });
  }
}
function memoCmtsPaint() {
  const el = document.getElementById("memoCmts"); const c = MDX.cur(); if (!c) return;
  if (MDX.pc()) memoActionsPaint(c);
  if (!el) { if (c.id && MDX.pc() && route() === "memo") render(false); return; }   // 自動保存で id が付いたばかりのページ
  const draft = el.querySelector("#mcText")?.value || ""; el.outerHTML = memoCmtsHtml(c);
  const ta = document.getElementById("mcText"); if (ta) ta.value = draft;
  if (MDX.pc()) MEMO.mc?.refresh();
  mcPreview(MDX.previewRoot());
}
async function memoCmt(body) {
  const c = MDX.cur(); if (!c?.id) return false;
  try { const r = await api("/api/memo", { action: "comment", id: c.id, by: mhMe(), ...body }); if (MDX.cur() === c) { c.comments = r.memo.comments; memoCmtsPaint(); } return true; }
  catch (e) { MDX.toast(tr("コメントできませんでした: {0}", { 0: e.message }), "err"); return false; }
}
async function memoCmtAdd() {
  const ta = document.getElementById("mcText"); const text = ta?.value.trim(); if (!text) { ta?.focus(); return; }
  ta.value = "";
  const body = MC.reply ? { op: "reply", cid: MC.reply, text } : { op: "add", text, quote: MC.quote || "" };
  if (await memoCmt(body)) { MC.quote = null; MC.reply = null; } else ta.value = text;
  memoCmtsPaint();
}
function mcFocusText() { const ta = document.getElementById("mcText"); ta?.scrollIntoView({ behavior: "smooth", block: "center" }); ta?.focus({ preventScroll: true }); }
document.addEventListener("click", async (e) => {
  const t = e.target; if (!t.closest?.("#memoCmts")) return;
  if (t.closest("[data-mc-add]")) { memoCmtAdd(); return; }
  if (t.closest("[data-mc-unquote]")) { MC.quote = null; memoCmtsPaint(); return; }
  if (t.closest("[data-mc-unreply]")) { MC.reply = null; memoCmtsPaint(); return; }
  const rs = t.closest("[data-mc-resolve]"); if (rs) { const x = (MDX.cur()?.comments || []).find((y) => y.id === rs.dataset.mcResolve); if (x) memoCmt({ op: "resolve", cid: x.id, resolved: !x.resolved }); return; }
  const del = t.closest("[data-mc-del]"); if (del) { if (await MDX.confirm(tr("このコメントを削除しますか？"))) memoCmt({ op: "delete", cid: del.dataset.mcDel }); return; }
  const rp = t.closest("[data-mc-reply]"); if (rp) { MC.reply = rp.dataset.mcReply; MC.quote = null; memoCmtsPaint(); mcFocusText(); return; }
  const q = t.closest("[data-mc-quote]"); if (q) mcJump(q.dataset.mcQuote);
});
document.addEventListener("keydown", (e) => { if (e.target.id === "mcText" && e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); memoCmtAdd(); } });
// 本文の印 → コメントへ。コメントの引用 → 本文の印へ
const MC_BODY = ".memo-body, .m-sheet-bg .m-md";
function mcFlash(el) { if (!el) return; el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.remove("mc-flash"); void el.offsetWidth; el.classList.add("mc-flash"); }
function mcJump(id) { mcFlash([...document.querySelectorAll(`[data-mc-mark="${CSS.escape(id)}"]`)].find((m) => m.closest(MC_BODY))); }
document.addEventListener("click", (e) => {
  const m = e.target.closest?.("[data-mc-mark]"); if (!m || !m.closest(MC_BODY) || e.ctrlKey || e.metaKey) return;
  if (m.closest(".ProseMirror") && !window.getSelection().isCollapsed) return;
  mcFlash(document.querySelector(`#memoCmts [data-mc="${CSS.escape(m.dataset.mcMark)}"]`));
});
const mcOpenQuotes = () => (MDX.cur()?.comments || []).filter((x) => x.quote && !x.resolved);
// 読む画面: コメントを付けた文字に印（1つの文字のまとまりの中だけ）
function mcPreview(root) {
  if (!root) return;
  root.querySelectorAll("mark.mc-mark").forEach((m) => m.replaceWith(...m.childNodes));
  root.normalize();
  for (const x of mcOpenQuotes()) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode; const k = n.data.indexOf(x.quote); if (k < 0) continue;
      const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + x.quote.length);
      const mk = document.createElement("mark"); mk.className = "mc-mark"; mk.dataset.mcMark = x.id; mk.title = `${x.by}: ${x.text}`; r.surroundContents(mk); break;
    }
  }
}
// 書く画面（Toast UI）: コメントを付けた文字に印
function mcCreate() {
  const S = { view: null };
  function plugin(ctx) {
    const { Plugin } = ctx.pmState; const { Decoration, DecorationSet } = ctx.pmView;
    const pm = new Plugin({
      props: {
        decorations(state) {
          const qs = mcOpenQuotes(); if (!qs.length) return null;
          const decos = []; const left = new Set(qs.map((x) => x.id));
          state.doc.descendants((n, pos) => {
            if (!left.size) return false;
            if (!n.isTextblock) return true;
            const segs = []; n.forEach((ch, off) => { if (ch.isText) segs.push([off, ch.text]); });   // 文字の位置 → 文書の位置
            let flat = "", map = []; for (const [off, t] of segs) { for (let i = 0; i < t.length; i++) map.push(pos + 1 + off + i); flat += t; }
            for (const x of qs) {
              if (!left.has(x.id)) continue; const k = flat.indexOf(x.quote); if (k < 0) continue;
              decos.push(Decoration.inline(map[k], map[k + x.quote.length - 1] + 1, { class: "mc-mark", "data-mc-mark": x.id, title: `${x.by}: ${x.text}` })); left.delete(x.id);
            }
            return false;
          });
          return DecorationSet.create(state.doc, decos);
        },
      },
      view(v) { S.view = v; return { update: (vv) => { S.view = vv; } }; },
    });
    return { wysiwygPlugins: [() => pm] };
  }
  return { plugin, refresh() { if (S.view) S.view.dispatch(S.view.state.tr.setMeta("mc", 1)); } };
}
// 本文の範囲を選んだときだけ表示する。シートやタブを離れると本文と一緒に取り除かれる。
let MC_BTN = null;
let mcSelectionTimer;
function mcHideSelection() {
  clearTimeout(mcSelectionTimer);
  MC_BTN?.remove();
  MC_BTN = null;
}
function mcSelBtn() {
  const sel = window.getSelection();
  if (document.hidden || !MDX.onMemoPage() || !MDX.cur()?.id || !sel || sel.isCollapsed || !sel.rangeCount) return mcHideSelection();
  const host = sel.anchorNode?.parentElement?.closest(".memo-ed .ProseMirror, .memo-preview, .m-sheet-bg:not(.out) .m-md");
  if (!host || !host.contains(sel.focusNode)) return mcHideSelection();
  const q = sel.toString().replace(/\s+/g, " ").trim();
  if (!q || q.length > 300) return mcHideSelection();
  const rc = sel.getRangeAt(0).getBoundingClientRect();
  if (!rc.width || !rc.height || rc.bottom <= 0 || rc.top >= innerHeight) return mcHideSelection();
  if (!MC_BTN?.isConnected) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn sm mc-sel-btn";
    btn.innerHTML = `${mcIc("chat")}${tr("コメント")}`;
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      MC.quote = btn.dataset.q;
      MC.reply = null;
      mcHideSelection();
      getSelection()?.removeAllRanges();
      memoCmtsPaint();
      mcFocusText();
    });
    (host.closest(".memo-body") || host.parentElement).append(btn);
    MC_BTN = btn;
  }
  const below = matchMedia("(pointer: coarse)").matches;
  MC_BTN.dataset.q = q;
  MC_BTN.style.left = Math.max(8, Math.min(rc.right - 40, innerWidth - MC_BTN.offsetWidth - 8)) + "px";
  MC_BTN.style.top = (below ? Math.min(innerHeight - 48, rc.bottom + 10) : Math.max(8, rc.top - 38)) + "px";
}
document.addEventListener("selectionchange", () => {
  mcHideSelection();
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed) mcSelectionTimer = setTimeout(mcSelBtn, 120);
});
document.addEventListener("pointerdown", (e) => {
  if (!MC_BTN?.contains(e.target)) mcHideSelection();
}, true);
document.addEventListener("scroll", () => { if (MC_BTN?.isConnected) mcSelBtn(); }, true);
document.addEventListener("visibilitychange", () => { if (document.hidden) mcHideSelection(); });

// AI にレビューしてもらう: AI が本文を読み、tasks.py memo-comment でコメントを残す（本文は直さない）
// PC は裏で動かし、終わったらコメントを読み直す。スマホはチャットで新しい会話として始める
const MEMO_REVIEW = new Set();
function memoActionsMenu(c) {
  const hasText = !!c.text.trim();
  const running = MEMO_REVIEW.has(c.id);
  const label = tr("メモのその他の操作");
  return pickHtml({
    label, icon: "ellipsis", iconOnly: true, down: true, actions: true, cls: "memo-note-actions",
    groups: [{ items: [{
      attrs: `data-memo-save ${hasText && !MEMO.busy ? "" : "disabled"}`,
      name: tr("今の版を保存"), note: "Ctrl+S",
    }, {
      attrs: `data-mc-review ${hasText && !running ? "" : "disabled"}`,
      name: tr(running ? "AI がレビュー中…" : "本文に改善コメントを付ける"),
      note: tr("AI が本文を読み、抜けや矛盾をコメントに残します"),
    }] }],
  });
}
const memoReviewText = (id, name) => [
  tr("メモ帳のメモ「{0}」（メモ {1}、data/memos/{1}.md）をレビューして、コメントを残してください。本文は直さないでください。", { 0: name, 1: id }),
  tr("見る点: 目的・結論が伝わるか、抜けている情報（期限・担当・数字・根拠）、あいまいな表現、矛盾や事実の誤り、決まっていないこと、読みやすさ（見出し・順序）。"),
  tr("指摘は大事なものから3〜7件、1件1〜2文で、直し方の案も添えてください。良い点を1件入れてもかまいません。"),
  tr("本文の特定の箇所への指摘は python3 tools/tasks.py memo-comment {0} \"<コメント>\" --quote \"<本文の1行からそのまま写した短い文字（Markdown の記号は除く）>\"、全体への指摘は --quote なしで残します。", { 0: id }),
  tr("先に python3 tools/tasks.py memo-comment {0} --list で今のコメントを見て、同じ指摘は重ねないでください。", { 0: id }),
  tr("聞かずに進め、最後に残したコメントの件数と要点を短く報告してください。")].join(uiLanguage === "ja" ? "" : " ");
async function memoReview() {
  if (!MDX.pc()) {   // スマホ: 読むシートのメモ
    const j = MDX.cur(); if (!j?.id) return;
    const name = String(j.meta?.title || "").slice(0, 40);
    closeSheet(); M.memosAt = 0;
    chatStartNew(memoReviewText(j.id, name), tr("メモのレビュー: {0}", { 0: name }).slice(0, 60));
    return;
  }
  const c = MEMO.cur; if (!c?.text.trim() || MEMO_REVIEW.has(c.id)) return;
  if (c.dirty || !c.id) { await memoSave(); if (MEMO.cur !== c || c.dirty || !c.id) return; }
  const id = c.id, name = (c.title || (MEMO.list || []).find((m) => m.id === id)?.title || "").slice(0, 40);
  const before = new Set((c.comments || []).map((x) => x.id));
  MEMO_REVIEW.add(id); memoCmtsPaint();
  const done = async (run, failed) => {
    MEMO_REVIEW.delete(id);
    let cs = null; try { cs = (await apiGet("/api/memo?id=" + encodeURIComponent(id))).comments || []; } catch {}
    const cur = MEMO.cur; if (cs && cur?.id === id) cur.comments = cs;
    if (cur?.id === id) memoCmtsPaint();
    const n = cs ? cs.filter((x) => !before.has(x.id)).length : 0;
    const see = run.sid ? { label: tr("会話を見る"), run: () => { location.hash = "#/chat"; chatOpen(run.sid); } } : null;
    toast(failed ? tr("レビューがうまくいきませんでした（{0}）", { 0: name }) : n ? tr("AI のレビュー: コメント {0}件（{1}）", { 0: n, 1: name }) : tr("AI のレビュー: 新しいコメントはありませんでした（{0}）", { 0: name }), failed ? "err" : "ok",
      cur?.id === id ? see : { label: tr("メモを開く"), run: () => { location.hash = "#/memo"; memoOpen(id); } });
  };
  if (!(await chatRunBg(memoReviewText(id, name) + tr("裏で動かしていて途中では答えられません。"), tr("メモのレビュー: {0}", { 0: name }).slice(0, 60), done))) { MEMO_REVIEW.delete(id); memoCmtsPaint(); return; }
  toast(tr("AI がレビューしています。終わったらコメントに出ます"));
}
document.addEventListener("click", (e) => {
  const action = e.target.closest?.("[data-mc-review]");
  if (!action) return;
  const menu = action.closest(".memo-note-actions");
  if (menu) {
    chatPickClose();
    menu.querySelector("[data-chat-pick]")?.focus({ preventScroll: true });
  }
  memoReview();
});
