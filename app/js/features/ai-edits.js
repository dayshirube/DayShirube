/* Bridge — AI（Claude Code）の会話ごとの変更
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 会話で Edit・Write が直したファイルと、「会話の前 → 今」の差分・1回ごとの編集。エディタは code-view.js の Monaco を使う。
 * 入口: コードの画面のタブ「AI の編集」・チャットの「この会話の変更」・AI エージェントタブの会話の「変更」
 * サーバー: /api/code?action=ai_session / ai_file / ai_for（tools/ai_edits.py。~/.claude の記録を読むだけ） */
"use strict";

const AIED = { mode: localStorage.getItem("focus-aied-mode") || "whole", data: null, step: 0 };
const aiTime = (ts) => { if (!ts) return ""; const d = new Date(ts); return isNaN(d) ? "" : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const AI_NOTE_CODEX = "Codex の会話は、DayShirube がコマンドの前後で作業フォルダを見比べた記録から（シェルで直した分も出ます。大きすぎる・文字でないファイルは中身を覚えません）";
const AI_NOTE = "Bash（sed・スクリプト）で直した分は会話の記録に残らないので出ません。その分はコードの画面の「変更」（Git の差分）で見てください";

// ---- 1つのファイルの、会話での変化（box に描く）。「会話の前 → 今」と「1回ごと」を切り替える ----
async function aiFileView(box, sid, path, key) {
  box.innerHTML = `<div class="sub" style="padding:18px">${tr("読み込み中…")}</div>`;
  let d;
  try { [d] = await Promise.all([apiGet(`/api/code?action=ai_file&session=${encodeURIComponent(sid)}&path=${encodeURIComponent(path)}`), loadMonaco()]); }
  catch (e) { box.innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`; return; }
  if (CODEV.path !== key || !box.isConnected) return;
  AIED.data = d; AIED.step = d.steps.length - 1;
  const rel = path.replace(/^\/(home|Users)\/[^/]+\/(projects\/|Developer\/)?/, "");
  const warn = !d.exists ? `<span class="badge st-waiting" title="${tr("今はファイルがありません（消した・名前を変えた）")}">${tr("今は無い")}</span>` : d.changed_after ? `<span class="badge st-waiting" title="${tr("会話が終わった後にも、このファイルは変わっています（今の中身には、その分も入っています）")}">${tr("会話の後にも変更あり")}</span>` : "";
  const isDoc = (DOCS.list || []).some((x) => x.path === path);
  box.innerHTML = `<div class="code-cap"><b title="${esc(path)}">${esc(rel)}</b>${warn}<span class="memo-spacer"></span>
      <div class="seg"><button class="${AIED.mode === "whole" ? "on" : ""}" data-aied-mode="whole" title="${tr("会話で直す前の中身と、今の中身")}">${tr("会話の前 → 今")}</button><button class="${AIED.mode === "steps" ? "on" : ""}" data-aied-mode="steps" title="${tr("AI が直した1回ずつ（直した所の前後）")}">${tr("1回ごと（{0}）", { 0: d.steps.length })}</button></div>
      ${isDoc && key !== path ? `<button class="btn sm" data-doc="${esc(path)}">${tr("開く")}</button>` : ""}</div>
    <div class="aied-steps" ${AIED.mode === "steps" ? "" : "hidden"}>${d.steps.map((s, i) => `<button class="code-file chip ${i === AIED.step ? "on" : ""}" data-aied-step="${i}" title="${esc(s.tool)}">#${i + 1}<small>${esc(s.tool)}・${esc(aiTime(s.time))}</small></button>`).join("")}</div>
    <div class="aied-src sub"></div><div class="code-host diff"></div>`;
  aiDraw(box);
}
function aiDraw(box) {
  const d = AIED.data, host = box.querySelector(".code-host"), src = box.querySelector(".aied-src"); if (!d || !host) return;
  if (AIED.mode === "steps") {
    src.textContent = "";
    const s = d.steps[AIED.step];
    codeShowDiff(host, s?.old || "", s?.new || "", d.path, true);
  } else if (d.before == null) {
    const s = d.steps[AIED.step];   // 全体の前後が無いときは、直した所の前後（最後の1回）を出す。全部が「追加」に見えて、どこを直したか分からなくなるのを避ける
    src.textContent = s ? tr("会話の前の記録が無いので、最後の1回だけ") : tr("会話の前の記録がありません");
    codeShowDiff(host, s ? s.old || "" : "", s ? s.new || "" : d.now || "", d.path, true);
  } else {
    src.textContent = "";
    codeShowDiff(host, d.before, d.now || "", d.path, true);
  }
}

// ---- コードの画面のタブ「AI の編集」: このファイルを直した会話（新しい順）。選ぶと、その会話での変化 ----
async function codeAi() {
  const body = drawer.querySelector(".code-body"), path = CODEV.path;
  body.innerHTML = `<div class="sub" style="padding:18px">${tr("読み込み中…")}</div>`;
  let j;
  try { j = await apiGet("/api/code?action=ai_for&path=" + encodeURIComponent(path)); }
  catch (e) { body.innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`; return; }
  if (CODEV.path !== path || CODEV.tab !== "ai") return;
  const ss = j.sessions.sort((a, b) => (b.end || "").localeCompare(a.end || ""));
  if (!ss.length) { body.innerHTML = `<div class="readonly-note">${I.note}<span>${tr("このファイルを Claude Code の Edit・Write で直した会話は見つかりません。{0}", { 0: esc(AI_NOTE) })}</span></div>`; return; }
  body.innerHTML = `<div class="code-split"><aside class="code-side"><div class="code-side-h">${tr("このファイルを直した会話 {0}件", { 0: ss.length })}<small>${tr("Claude Code の Edit・Write の記録から")}</small></div>
    ${ss.map((s, i) => `<button class="code-commit ${i === 0 ? "on" : ""}" data-aied-sess="${esc(s.id)}"><span class="cc-s">${esc(s.title || s.first || tr("（無題）"))}</span><span class="cc-m">${esc(aiTime(s.start))} 〜 ${esc(aiTime(s.end))}</span><span class="cc-st">${tr("このファイル {0}回・全部で {1}ファイル", { 0: s.count, 1: s.files })}</span></button>`).join("")}
    <div class="sub aied-note">${esc(AI_NOTE)}</div></aside>
    <div class="code-main"><div class="aied-bar"><button class="btn sm" data-aied-open="${esc(ss[0].id)}" title="${tr("この会話で直したファイル全部の変化を見る")}">${tr("{0}この会話の変更を全部見る", { 0: I.chat })}</button></div><div class="aied-box code-main"></div></div></div>`;
  aiFileView(body.querySelector(".aied-box"), ss[0].id, path, path);
}

// ---- 会話の変更の画面（会話で直したファイル全部）----
async function openAiSession(sid, sel = null, from = null) {
  const current = chatPanelOpening();
  if (typeof docEditLeaveOk === "function" && !(await docEditLeaveOk())) return;
  if (!current()) return;
  const key = "ai:" + sid;
  CODEV.path = key; CODEV.tab = "ai";
  const shell = (inner) => `<div class="mdoc is-code code-wide"><div class="mdoc-bar"><span class="aied-h">${tr("{0}AI の会話の変更", { 0: I.chat })}</span><span class="mdoc-path"></span><button class="icon-btn sm" data-doc-max title="${DOCSIZE.max ? tr("元の大きさに戻す") : tr("画面いっぱいに広げる")}">${DOCSIZE.max ? I.shrink : I.expand}</button><button class="icon-btn sm mdoc-close" data-doc-close title="${tr("閉じる（Esc）")}" aria-label="${tr("閉じる")}">${I.x}</button></div><div class="mdoc-grid"><div class="mdoc-main">${inner}</div></div></div>`;
  openDrawer(shell(`<div class="sub" style="padding:24px 4px">${tr("読み込み中…")}</div>`), drawer.classList.contains("open") && drawer.classList.contains("center"), { center: true, from });
  const loading = drawer.querySelector(".mdoc");
  const stillOpen = () => current() && loading.isConnected && drawer.classList.contains("open") && CODEV.path === key;
  let j;
  try { j = await apiGet("/api/code?action=ai_session&session=" + encodeURIComponent(sid)); }
  catch (e) { if (stillOpen()) openDrawer(shell(`<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`), true); return; }
  if (!stillOpen()) return;
  const cur = sel && j.files.some((f) => f.path === sel) ? sel : j.files[0]?.path;
  openDrawer(shell(`<div class="mdoc-meta sub code-meta"><b class="aied-t">${esc(j.title || j.first || tr("（無題）"))}</b>${tr("{0} 〜 {1}・{2}ファイル・{3}回の編集", { 0: esc(aiTime(j.start)), 1: esc(aiTime(j.end)), 2: j.files.length, 3: j.edits.length })}</div>
    <div class="code-body">${j.files.length ? `<div class="code-split"><aside class="code-side"><div class="code-side-h" title="${esc(j.agent === "codex" ? AI_NOTE_CODEX : "Claude Code の Edit・Write の記録から。" + AI_NOTE)}">${tr("直したファイル")}</div>
      ${j.files.map((f) => `<button class="code-file ${f.path === cur ? "on" : ""}" data-aied-file="${esc(f.path)}" title="${tr("{0}（{1}回{2}）", { 0: esc(f.path), 1: f.count, 2: f.mtime_after ? tr("・会話の後にも変更あり") : "" })}">${stBadge(f.created ? "A" : "M")}<span>${esc(f.path.split("/").pop())}</span><small>${f.count}</small></button>`).join("")}</aside><div class="aied-box code-main"></div></div>`
      : `<div class="readonly-note">${I.note}<span>${tr("この会話では、Edit・Write でファイルを直していません。{0}", { 0: esc(AI_NOTE) })}</span></div>`}</div>`), true);
  if (cur) aiFileView(drawer.querySelector(".aied-box"), sid, cur, key);
  AIED.sid = sid;
}

document.addEventListener("click", (e) => {
  const el = e.target instanceof Element && e.target; if (!el) return;
  let b;
  if ((b = el.closest("[data-aied-open]"))) { e.preventDefault(); e.stopPropagation(); const path = CODEV.path; codeLeaveOk().then((ok) => ok && openAiSession(b.dataset.aiedOpen, path)); return; }
  if ((b = el.closest("[data-aied-session]"))) {
    e.preventDefault(); e.stopPropagation();
    const from = b.closest(".chat-sess-menu")?.querySelector("[data-chat-pick]") || b;
    openAiSession(b.dataset.aiedSession, null, from);
    return;
  }
  if (!drawer.contains(el)) return;
  if ((b = el.closest("[data-aied-sess]"))) { e.preventDefault(); drawer.querySelectorAll("[data-aied-sess]").forEach((x) => x.classList.toggle("on", x === b)); const op = drawer.querySelector("[data-aied-open]"); if (op) op.dataset.aiedOpen = b.dataset.aiedSess; aiFileView(drawer.querySelector(".aied-box"), b.dataset.aiedSess, CODEV.path, CODEV.path); return; }
  if ((b = el.closest("[data-aied-file]"))) { e.preventDefault(); drawer.querySelectorAll("[data-aied-file]").forEach((x) => x.classList.toggle("on", x === b)); aiFileView(drawer.querySelector(".aied-box"), AIED.sid, b.dataset.aiedFile, CODEV.path); return; }
  if ((b = el.closest("[data-aied-mode]"))) { e.preventDefault(); AIED.mode = b.dataset.aiedMode; try { localStorage.setItem("focus-aied-mode", AIED.mode); } catch {} const box = b.closest(".aied-box"); box.querySelectorAll("[data-aied-mode]").forEach((x) => x.classList.toggle("on", x === b)); box.querySelector(".aied-steps").hidden = AIED.mode !== "steps"; aiDraw(box); return; }
  if ((b = el.closest("[data-aied-step]"))) { e.preventDefault(); AIED.step = +b.dataset.aiedStep; const box = b.closest(".aied-box"); box.querySelectorAll("[data-aied-step]").forEach((x) => x.classList.toggle("on", x === b)); aiDraw(box); return; }
}, true);
