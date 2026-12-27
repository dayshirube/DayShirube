/* Bridge — ドロワー（タスクの詳細）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ドロワー（詳細） =================
const drawer = $("#drawer"), backdrop = $("#backdrop");
let lastFocus = null;
function openDrawer(html, keep = false, opts = {}) {
  if (!keep) lastFocus = document.activeElement;
  delete drawer.dataset.task;
  if (!keep) {
    const was = drawer.classList.contains("center");
    if (was !== !!opts.center) { // 形（中央 / 右）が変わるときは、アニメなしで切り替えてから開く
      drawer.style.transition = "none"; drawer.classList.toggle("center", !!opts.center);
      if (opts.center) { const r = opts.from?.getBoundingClientRect(); drawer.style.setProperty("--dx", r ? `${r.left + r.width / 2 - innerWidth / 2}px` : "0px"); drawer.style.setProperty("--dy", r ? `${r.top + r.height / 2 - innerHeight / 2}px` : "0px"); }
      void drawer.offsetWidth; drawer.style.transition = "";
    } else if (opts.center) { const r = opts.from?.getBoundingClientRect(); drawer.style.setProperty("--dx", r ? `${r.left + r.width / 2 - innerWidth / 2}px` : "0px"); drawer.style.setProperty("--dy", r ? `${r.top + r.height / 2 - innerHeight / 2}px` : "0px"); }
  }
  const top = drawer.scrollTop;
  $("#drawerBody").innerHTML = html; drawer.scrollTop = keep ? top : 0;
  drawer.classList.toggle("doc", !!drawer.querySelector(".mdoc"));
  if (typeof chatDockSync === "function") chatDockSync();   // チャットの画面では、資料を右に並べる（chat-doc.js）
  docSizeApply();
  if (keep) return;
  drawer.classList.add("open"); if (!drawer.classList.contains("dock")) backdrop.classList.add("open"); drawer.setAttribute("aria-hidden", "false");
  drawerSettle();
  if (opts.focus === false) return;
  setTimeout(() => {
    if (!drawer.classList.contains("open")) return;
    (drawer.querySelector("[data-doc-close]") || $("#drawerClose")).focus({ preventScroll: true });
  }, 50);
}
// A long-running Mac app window (WKWebView) can stop advancing CSS transitions, leaving the
// drawer frozen at its closed position (e.g. bottom-right, half off screen). If the opening
// transform transition has not finished in time, drop the transition so the final style applies.
let drawerSettleT = 0, drawerSettleEnd = null;
function drawerSettle() {
  clearTimeout(drawerSettleT);
  if (drawerSettleEnd) drawer.removeEventListener("transitionend", drawerSettleEnd);
  let done = false;
  const onEnd = drawerSettleEnd = (e) => { if (e.target === drawer && e.propertyName === "transform") done = true; };
  drawer.addEventListener("transitionend", onEnd);
  drawerSettleT = setTimeout(() => {
    drawer.removeEventListener("transitionend", onEnd); drawerSettleEnd = null;
    if (done || !drawer.classList.contains("open")) return;
    drawer.style.transition = "none"; void drawer.offsetWidth; drawer.style.transition = "";
  }, 900);
}
// 資料ビューアの大きさ: 端（上下左右・角）をドラッグで変える。端のダブルクリック・ボタンで画面いっぱい。大きさはブラウザに保存
const DOCSIZE = (() => { try { return JSON.parse(localStorage.getItem("focus-doc-size") || "{}") || {}; } catch { return {}; } })();
function docSizeApply() {
  const on = drawer.classList.contains("doc") && drawer.classList.contains("center") && !drawer.classList.contains("dock");
  const max = on && DOCSIZE.max, w = on && !max && DOCSIZE.w, h = on && !max && DOCSIZE.h;
  drawer.classList.toggle("doc-max", !!max);
  drawer.style.setProperty("--doc-w", w ? Math.min(w, innerWidth - 24) + "px" : "");
  drawer.style.setProperty("--doc-h", h ? Math.min(h, innerHeight - 24) + "px" : "");
  if (!w) drawer.style.removeProperty("--doc-w"); if (!h) drawer.style.removeProperty("--doc-h");
  const b = drawer.querySelector("[data-doc-max]"); if (b) { b.innerHTML = max ? I.shrink : I.expand; b.title = max ? tr("元の大きさに戻す") : tr("画面いっぱいに広げる（端のドラッグで好きな大きさに）"); b.setAttribute("aria-label", max ? tr("元の大きさに戻す") : tr("画面いっぱいに広げる")); }
}
const docSizeSave = () => { try { localStorage.setItem("focus-doc-size", JSON.stringify(DOCSIZE)); } catch {} };
function docMaxToggle() { DOCSIZE.max = !DOCSIZE.max; docSizeSave(); docSizeApply(); }
(() => {
  let drag = null, eatClick = false;
  const edgeOf = (e) => {
    if (!drawer.classList.contains("open") || !drawer.classList.contains("doc") || !drawer.classList.contains("center") || drawer.classList.contains("dock")) return "";
    if (!drawer.contains(e.target)) return "";
    const r = drawer.getBoundingClientRect(); const x = e.clientX, y = e.clientY;
    if (y < r.top || y >= r.bottom || x < r.left || x >= r.right) return "";
    const L = x < r.left + 6, R = x > r.right - 3, B = y > r.bottom - 6, T = y < r.top + 6;
    return (B ? "s" : T ? "n" : "") + (L ? "w" : R ? "e" : "");
  };
  const CUR = { e: "ew-resize", w: "ew-resize", s: "ns-resize", n: "ns-resize", se: "nwse-resize", nw: "nwse-resize", sw: "nesw-resize", ne: "nesw-resize" };
  document.addEventListener("pointermove", (e) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;  // 中央寄せなので、幅は左右に同じだけ広がる（つかんだ端がカーソルに付いてくるよう2倍）
      if (drag.edge.includes("e") || drag.edge.includes("w")) DOCSIZE.w = Math.max(480, Math.min(innerWidth - 24, drag.w + (drag.edge.includes("w") ? -dx : dx) * 2));
      if (drag.edge.includes("s") || drag.edge.includes("n")) DOCSIZE.h = Math.max(300, Math.min(innerHeight - 24, drag.h + (drag.edge.includes("n") ? -dy : dy) * 2));
      docSizeApply(); return;
    }
    const ed = edgeOf(e); document.documentElement.style.cursor = ed ? CUR[ed] : "";
  }, true);
  document.addEventListener("pointerdown", (e) => {
    const ed = edgeOf(e); if (!ed || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); eatClick = true;
    const r = drawer.getBoundingClientRect();
    if (DOCSIZE.max) { DOCSIZE.max = false; }
    drag = { edge: ed, x: e.clientX, y: e.clientY, w: r.width, h: r.height };
    if (!DOCSIZE.h && (ed.includes("s") || ed.includes("n"))) DOCSIZE.h = r.height;
    drawer.classList.add("resizing");
  }, true);
  document.addEventListener("pointerup", () => { if (!drag) return; drag = null; setTimeout(() => (eatClick = false), 0); drawer.classList.remove("resizing"); docSizeSave(); document.documentElement.style.cursor = ""; }, true);
  document.addEventListener("click", (e) => { if (eatClick) { eatClick = false; e.stopPropagation(); e.preventDefault(); } }, true);  // ドラッグの後の背景クリックで閉じない
  document.addEventListener("dblclick", (e) => { if (edgeOf(e)) { e.preventDefault(); docMaxToggle(); } }, true);
  addEventListener("resize", docSizeApply);
})();
async function closeDrawer() {
  if (typeof docEditLeaveOk === "function" && !(await docEditLeaveOk())) return;   // 資料を編集中で保存していなければ確かめる
  chatPanelClosed();
  hideDrawer();
}
function hideDrawer(restoreFocus = true) {
  DOCS.stack = [];
  drawer.querySelector(".chat-web-frame")?.remove();
  drawer.classList.remove("open"); backdrop.classList.remove("open"); drawer.setAttribute("aria-hidden", "true");
  // 開くための ?task= ・?day= だけを外す（設定の ?tab= などの画面の状態は残す）
  const [hashPath, hashQuery] = location.hash.split("?");
  if (hashQuery) {
    const q = new URLSearchParams(hashQuery);
    if (q.has("task") || q.has("day")) {
      q.delete("task"); q.delete("day");
      history.replaceState(null, "", hashPath + (q.toString() ? "?" + q : ""));
    }
  }
  if (!restoreFocus) return;
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
  else if (route() === "docs") docsRestoreFocus(lastFocus);
  else listKeys.restore(lastFocus);
}
// タスク詳細: このタスクの話をした Claude の会話（AI エージェントタブの集計から）
function clTaskSec(t) {
  if (!SERVED) return "";
  if (!CL.data) { loadClaude(); return ""; }
  const ids = CL.data.by_task[t.id] || []; if (!ids.length) return "";
  const ss = ids.map((i) => CL.data.sessions.find((o) => o.id === i)).filter(Boolean);
  const tot = ss.reduce((a, o) => a + tokOf(o.tok), 0);
  return `<div class="d-sec"><h4>${tr("{0}Claude との会話（{1}件・{2} トークン）", { 0: I.chat, 1: ss.length, 2: fmtTok(tot) })}</h4><ul class="d-list">${ss.slice(0, 8).map((o) => `<li>${esc((o.end || "").slice(5, 10).replace("-", "/"))} ${esc(o.title || o.first || "")} ${copyBtn(`cd "${o.cwd || "~"}" && claude --resume ${o.id}`, tr("再開コマンドをコピーしました"))}</li>`).join("")}</ul></div>`;
}
function openTask(id, keep = false) {
  const t = BY_ID[id]; if (!t) return;
  const di = dueInfo(t);
  const stSeg = EDIT ? `<div class="d-sec"><h4>${I.board}${tr("状態を変える")}</h4><div class="seg st-seg">${["todo", "doing", "waiting", "done", "dropped"].map((s) => `<button class="${t.status === s ? "on" : ""} st-${s}" data-set-status="${s}" data-id="${esc(t.id)}">${tr(STATUS[s])}</button>`).join("")}</div></div>` : "";
  openDrawer(`
    <div class="task-top">${projTag(t.project)}<span class="task-id">${esc(t.id)}</span></div>
    ${crumb(t) ? `<div style="margin-top:6px">${crumb(t)}</div>` : ""}
    <h2 class="d-title">${esc(t.title)}</h2>
    <div class="task-top" style="margin-top:10px">${statusBadge(t)}${dueBadge(t)}${unplannedBadge(t)}${isStale(t) ? `<span class="badge">${I.zz}${tr("放置気味")}</span>` : ""}${t.inbox ? `<span class="badge st-waiting">${tr("未整理")}</span>` : ""}${waitBadge(t)}</div>
    ${(SERVED && !["done", "dropped"].includes(t.status)) || EDIT ? `<div class="d-acts" style="margin-top:12px">${SERVED && !["done", "dropped"].includes(t.status) ? `<button class="btn sm primary" data-start-work="${esc(t.id)}" title="${tr("このタスクの作業フォルダでチャットを開き、次の一手・再開メモ・リンクを渡して始める")}">${I.target}${tr("作業開始")}</button>${launchWork.entry(t.id)}` : ""}${EDIT ? `<button class="btn sm ${t.inbox ? "primary" : ""}" data-edit-task="${esc(t.id)}">${I.edit}${tr("編集（期限・見積・次の一手）")}</button>` : ""}</div>` : ""}
    ${VIEWS.browser?.workButton?.(t) || ""}
    ${stSeg}
    ${t.kids.length ? `<div class="d-sec"><h4>${tr("{0}子タスク（{1}/{2} 完了）", { 0: I.list, 1: kidsDone(t), 2: t.kids.length })}</h4><div class="t-kids-head">${kidsBar(t)}</div>${kidsList(t)}</div>` : ""}
    ${t.resume_note ? `<div class="d-sec"><h4>${tr("{0}再開メモ（前回どこまで・次に何を考えるか）", { 0: I.note })}</h4><div class="d-resume">${md(String(t.resume_note).trim()).replace(/\n/g, "<br>")}</div></div>` : ""}
    ${(t.milestones || []).length ? `<div class="d-sec"><h4>${I.cal}${tr("マイルストーン")}</h4><ul class="d-ms">${[...t.milestones].sort((a, b) => String(a.date).localeCompare(String(b.date))).map((m) => { const d = pd(m.date); const late = !m.done && d < TODAY; return `<li class="${m.done ? "done" : late ? "late" : ""}"><time>${d ? mdw(d) : "—"}</time><span>${m.done ? I.check : ""}${esc(m.title)}</span>${!m.done && d ? `<small>${late ? tr("{0}営業日超過", { 0: -bizDays(TODAY, d) }) : same(d, TODAY) ? tr("今日") : tr("あと{0}営業日", { 0: bizDays(TODAY, d) })}</small>` : ""}</li>`; }).join("")}</ul></div>` : ""}
    ${taskAdvice.card(t)}
    ${workJob.card(t)}
    ${lookAhead.card(t)}
    ${t.next_action ?`<div class="d-sec"><h4>${I.arrow}${tr("次の一手")}</h4><div class="d-next">${I.target}<span>${esc(t.next_action)}</span></div></div>` : ""}
    ${t.status === "waiting" && t.waiting_for ? `<div class="d-sec"><h4>${I.pause}${tr("待っているもの")}</h4><div class="d-wait">${esc(t.waiting_for)}</div></div>` : ""}
    ${t.status === "waiting" ? (() => { const w = waitInfo(t), txt = nudgeText(t);
      return `<div class="d-sec"><h4>${I.chat}${tr("催促")} ${copyBtn(txt, tr("催促の文面をコピーしました"), tr("コピー"))}</h4>
        <div class="sub" style="font-size:calc(13px * var(--fs, 1));margin-bottom:8px">${w?.since ? tr("{0} から待ち（{1}営業日）", { 0: mdw(w.since), 1: w.days }) : tr("待ち始めた日は不明")}${w?.nud ? tr(" ／ 最後の催促 {0}", { 0: mdw(w.nud) }) : tr(" ／ 催促の記録なし")}${w?.nudge ? " ／ <b>催促候補</b>" : ""}</div>
        <pre class="j-pre">${esc(txt)}</pre>
        ${EDIT ? `<div style="margin-top:8px"><button class="btn sm ${w?.nudge ? "primary" : ""}" data-nudge="${esc(t.id)}">${I.check}${tr("催促した（記録する）")}</button></div>` : ""}</div>`; })() : ""}
    <div class="facts">
      <div class="fact"><small>${tr("期限")}</small><div>${t.dueD ? `${t.dueD.getFullYear()}/${mdw(t.dueD)}${t.due_time ? " " + esc(t.due_time) : ""}` : tr("未設定")}</div></div>
      <div class="fact"><small>${tr("残り")}</small><div>${di ? esc(di.label.split("·").pop().trim()) : "—"}</div></div>
      <div class="fact"><small>${tr("優先度 / 種別")}</small><div>${tr(PRI[t.priority] || "—")} / ${tr(KIND[t.kind] || "—")}</div></div>
      <div class="fact"><small>${tr("見積（残り）")}</small><div>${t.estimate_h ? t.estimate_h + " 時間" : "—"}${t.estimate_orig_h != null && t.estimate_orig_h !== t.estimate_h ? ` <small class="sub">${tr("当初 {0}h", { 0: t.estimate_orig_h })}</small>` : ""}</div></div>
      <div class="fact"><small>${tr("最終更新")}</small><div>${t.touchedD ? mdw(t.touchedD) : "—"}</div></div>
      <div class="fact" title="${tr("時間割の 🎯 集中作業・💬 連絡 に入れた時間の合計（過ぎた分。子タスクを含む）")}"><small>${tr("実績（時間割から）")}</small><div>${D.retro?.actual_h?.[t.id] ? D.retro.actual_h[t.id] + " 時間" : "—"}</div></div>
    </div>
    ${repoBlock(t.project, true) ? `<div class="d-sec">${repoBlock(t.project, true)}</div>` : ""}
    ${packSlot("task.detail", t)}
    ${(t.requirements || []).length ? `<div class="d-sec"><h4>${I.req}${tr("要求・条件")}</h4><ul class="d-list">${t.requirements.map((r) => `<li>${md(r)}</li>`).join("")}</ul></div>` : ""}
    ${t.assignee ? `<div class="d-sec"><h4>${I.users}${tr("担当")}</h4><div>${esc(t.assignee)}</div></div>` : ""}
    ${(t.people || []).length ? `<div class="d-sec"><h4>${I.users}${tr("一緒に作業する人")}</h4><div class="people">${t.people.map((n) => { const x = personOf(n); return `<button class="person" data-person="${esc(pkey(n))}">${avatar(n)}<span>${esc(n)}${x?.role ? `<small>${esc(x.role)}</small>` : ""}</span></button>`; }).join("")}</div></div>` : ""}
    ${(t.project.report_to || []).length ? `<div class="d-sec"><h4>${I.send}${tr("報告先")}</h4><div class="people">${t.project.report_to.map((n) => { const x = personOf(n); return `<button class="person" data-person="${esc(pkey(n))}">${avatar(n)}<span>${esc(n)}${x?.role ? `<small>${esc(x.role)}</small>` : ""}</span></button>`; }).join("")}</div></div>` : ""}
    ${(t.links || []).length ? `<div class="d-sec"><h4>${I.link}${tr("作業リンク")}</h4><div class="links">${t.links.map(linkChip).join("")}</div></div>` : ""}
    ${(t.project.links || []).length ? `<div class="d-sec"><h4>${I.folder}${tr("カテゴリのリンク")}</h4><div class="links">${t.project.links.map(linkChip).join("")}</div></div>` : ""}
    ${clTaskSec(t)}
    ${(t.log || []).length ? `<div class="d-sec"><h4>${I.log}${tr("進捗ログ")}</h4><ol class="log" style="--pc:${t.project.color}">${[...t.log].reverse().map((l) => `<li><time>${esc(l.date)}</time>${md(l.note)}</li>`).join("")}</ol></div>` : ""}
    <div class="d-sec sub" style="font-size:calc(12px * var(--fs, 1))">${tr("{0}は Claude に「{1} を〜して」と伝えてください", { 0: EDIT ? tr("要求・関係者・リンク・親子などの変更") : tr("変更"), 1: esc(t.id) })}</div>
  `, keep);
  drawer.dataset.task = t.id;
}
