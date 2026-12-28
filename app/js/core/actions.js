/* Bridge — 状態の変更・API・ダイアログ
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 状態の変更（serve 経由で YAML に書き込む） =================
// In a pack's screen, a press that waits for the answer shows "Loading…" unless the pack draws it (loadingWait in loading.js).
function api(path, body) {
  return packWait(apiAnswer(path, body), !!body && savingAction(body));
}
function packWait(job, saving = false) {
  const at = typeof route === "function" ? route() : "";
  return (D?.packs || []).some((p) => p.enabled && p.routes?.includes(at)) ? loadingWait(job, { inPack: true, saving }) : job;
}
const savingAction = (body) => !/^(get|list|read|search|preview|check|talk)/.test(body.action || "");
async function apiAnswer(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json", "X-Focus": "1", ...window.screenAuthor?.headers() }, body: JSON.stringify(body) } : { cache: "no-store", headers: { "X-Focus": "1" } });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw Object.assign(new Error(j.error ? tr(String(j.error)) : `HTTP ${r.status}`), { code: j.code, raw: j.error });   // raw: the server's own words (Japanese), for code that looks for a phrase
  if (body && (path === "/api/status" || path === "/api/daily" ||
      (path === "/api/task" && ["add", "update"].includes(body.action)) ||
      (path === "/api/chat" && !body.action && body.message && j.job))) window.usageWork?.();
  return j;
}
// 背景を押して離したときだけ閉じる。ダイアログ内の操作やドラッグは残す。
function showDismissibleDialog(dialog) {
  const onBackdrop = (event) => {
    if (event.target !== dialog) return false;
    const { left, top, right, bottom } = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", (event) => { pressedOutside = event.isPrimary && event.button === 0 && onBackdrop(event); });
  dialog.addEventListener("pointercancel", () => { pressedOutside = false; });
  dialog.addEventListener("click", (event) => {
    if (pressedOutside && onBackdrop(event)) dialog.close();
    pressedOutside = false;
  });
  dialog.showModal();
}
function ask({ title, label, value = "", placeholder = "", ok = "OK", required = false, rows = 3, hint = "", singleLine = false, maxLength, fieldAction }) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask";
    const fieldHtml = singleLine ? `<input type="text" placeholder="${esc(placeholder)}" value="${esc(value)}">`
      : `<textarea rows="${rows}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`;
    dlg.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3><label>${esc(label)}${fieldHtml}</label>${hint ? `<p class="ask-hint">${esc(hint)}</p>` : ""}
      ${askActions(ok)}</form>`;
    document.body.appendChild(dlg);
    const field = $(singleLine ? "input" : "textarea", dlg);
    if (fieldAction) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.textContent = fieldAction.label;
      button.addEventListener("click", () => fieldAction.run(field, button));
      field.closest("label").after(button);
    }
    if (required) field.required = true;
    if (maxLength != null) field.maxLength = maxLength;
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing && (singleLine || e.ctrlKey || e.metaKey)) { e.preventDefault(); $("button[value=ok]", dlg).click(); }
    });
    dlg.addEventListener("close", () => { const v = dlg.returnValue === "ok" ? field.value.trim() : null; dlg.remove(); resolve(v); });
    dlg.showModal(); field.focus(); field.select();
  });
}
// はい／いいえを聞く（ブラウザの confirm の代わり。画面の中に出すので、confirm を出さないブラウザでも使える）。はいなら true
// msg の1行目を題、2行目から（と題の終わりの「（…）」）を説明にする。ok: はいのボタンの文字（無ければ文から: 削除する・捨てる など）
// danger: 消すなど戻せない操作（はいを赤く・最初の選択はキャンセル）
const ASK_OK_VERB = [[/削除/, "削除する"], [/捨て/, "捨てる"], [/外し/, "外す"], [/上書き/, "上書きする"], [/取り消/, "取り消す"], [/破棄/, "破棄する"], [/保存/, "保存する"], [/入れ/, "入れる"]];
function askOk(msg, { ok = (ASK_OK_VERB.find(([re]) => re.test(String(msg).split("\n")[0])) || [, "OK"])[1], danger = /削除|捨て|外し|上書き|取り消|破棄/.test(msg) } = {}) {
  return new Promise((resolve) => {
    let [head, ...rest] = String(msg).split("\n");
    const note = head.match(/^(.+?)\s*[（(]([^（()）]+)[）)]$/); if (note) { head = note[1]; rest.unshift(note[2]); }
    const dlg = document.createElement("dialog"); dlg.className = "ask ask-ok";
    dlg.innerHTML = `<form method="dialog"><h3>${esc(head)}</h3>${rest.length ? `<p class="ask-hint">${esc(rest.join("\n"))}</p>` : ""}
      ${askActions(ok, { danger })}</form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener("close", () => { const v = dlg.returnValue === "ok"; dlg.remove(); resolve(v); });
    dlg.showModal(); $(`button[value=${danger ? "cancel" : "ok"}]`, dlg).focus();
  });
}
// Turn edit mode on or off (stored per browser; reloads so every screen and pack picks it up)
function toggleEdit() {
  if (!SERVED) { toast(tr("ファイルを直接開いているので編集できません（python3 tools/tasks.py serve で開く）"), "warn"); return; }
  localStorage.setItem("focus-edit", EDIT ? "off" : "on");
  sessionStorage.setItem("edit-toggled", "1");
  if (route() === "today") sessionStorage.setItem("edit-view-day", iso(VDAY()));
  location.reload();
}
// Edit mode is off: say so and offer to turn it on in place
function editOffToast() {
  if (!SERVED) { toast(tr("表示専用です。serve で開くと編集できます"), "warn"); return; }
  toast(tr("編集モードがオフです"), "warn", { label: tr("オンにする"), lead: I.edit, run: toggleEdit });
}
// 状態を変える。成功したら true。待ち・中止は理由を聞く
async function changeStatus(id, to, { silent = false, nextUp = false } = {}) {
  const t = BY_ID[id]; if (!t || t.status === to) return false;
  if (!EDIT) { editOffToast(); return false; }
  if (to === "doing" && !await taskAdvice.confirmStart(t)) return false;
  const body = { id, status: to, ...(nextUp ? { next_up: true } : {}) };
  if (to === "waiting") {
    const v = await ask({ title: tr("{0} を「待ち」に", { 0: id }), label: tr("誰の・何を待っていますか"), value: t.waiting_for || "", placeholder: tr("例: 田中さんの資料レビューの返事"), ok: tr("待ちにする"), required: true });
    if (v == null) return false; body.waiting_for = v;
  }
  if (to === "dropped") {
    const v = await ask({ title: tr("{0} を「中止」に", { 0: id }), label: tr("理由（ログに残ります）"), placeholder: tr("例: 方針変更で不要になった"), ok: tr("中止にする"), required: true });
    if (v == null) return false; body.note = v;
  }
  try {
    const j = await api("/api/status", body);
    const prev = { id, status: t.status, ...j.result.prev };
    apply(j.data);
    if (!silent) toast(tr("{0} を「{1}」にしました", { 0: id, 1: tr(STATUS[to]) }), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo, prev) });
    return true;
  } catch (err) { toast(tr("更新できませんでした: {0}", { 0: err.message }), "err"); return false; }
}
async function undoChange(token, fallback) {
  try { apply((await api("/api/status", { undo: token, fallback })).data); toast(tr("元に戻しました")); }
  catch (err) { toast(tr("元に戻せませんでした: {0}", { 0: err.message }), "err"); }
}
// Use the visible project when adding a task, unless the caller chose a specific destination.
function taskAddProject(projects, suggested) {
  const single = state.proj.size === 1 ? [...state.proj][0] : null;
  return [suggested, single, localStorage.getItem("focus-add-proj"), "misc"]
    .find(id => id && projects.some(p => p.id === id)) || projects[0]?.id;
}

function taskDlg(t, suggestion) {
  const isNew = !t;
  const ps = PROJECTS.filter((p) => p.status !== "done");
  const defProj = isNew && taskAddProject(ps, suggestion?.project);
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask tl-dlg";
    dlg.innerHTML = `<form method="dialog">
      <h3>${isNew ? tr("タスクを追加") : tr("{0} を編集", { 0: esc(t.id) })}</h3>
      <label>${tr("担当")}<input name="assignee" maxlength="100" value="${esc(t?.assignee || "")}"></label>
      <label>${tr("タイトル")}<input name="title" value="${esc(t?.title || suggestion?.title || "")}" placeholder="${tr("例: 経費精算を出す")}" required></label>
      ${isNew ? `<label>${tr("大枠")}<select name="project">${ps.map((p) => `<option value="${esc(p.id)}" ${p.id === defProj ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>` : ""}
      <div class="row2 task-terms"><div class="ask-field">${tr("期限")}<div class="task-due"><input type="date" aria-label="${tr("期限")}" name="due" value="${esc(t?.due ? String(t.due).slice(0, 10) : "")}"></div></div><div class="ask-field">${tr("見積（残り・時間）")}${DSUI.stepper({ name: "estimate_h", value: t?.estimate_h ?? "", min: 0, max: 999, step: 0.25, unit: tr("時間"), placeholder: "1.5", label: tr("見積（残り・時間）") })}</div></div>
      ${isNew || ["todo", "doing"].includes(t.status) ? '<button type="button" class="btn sm" data-estimate-suggestion hidden></button>' : ""}
      <label class="docs-check" title="${tr("自分で決めた目安の期限にする（過ぎても期限超過に数えない）")}"><input type="checkbox" name="due_target" ${t?.due_type === "target" ? "checked" : ""}>${tr("この期限は目安（約束ではない）")}</label>
      <label>${tr("優先度")}<select name="priority">${Object.entries(PRI).map(([k, l]) => `<option value="${k}" ${k === (t?.priority || "mid") ? "selected" : ""}>${tr(l)}</option>`).join("")}</select></label>
      <label>${tr("次の一手")}${isNew ? tr("（任意）") : ""}<input name="next_action" value="${esc(t?.next_action || suggestion?.next_action || "")}" placeholder="${tr("15〜60分で着手できる具体的な行動")}" ${isNew ? "" : "required"}></label>
      ${!isNew && t.status === "waiting" ? `<label>${tr("待っているもの")}<input name="waiting_for" value="${esc(t.waiting_for || "")}"></label>` : ""}
      ${isNew ? `<p class="ask-hint">${tr("タイトルだけでも追加できます。次の一手が空のときは「未整理」として入り、棚卸で整理します。")}</p>` : ""}
      ${askActions(isNew ? tr("追加") : tr("保存"))}
    </form>`;
    document.body.appendChild(dlg);
    const f = $("form", dlg);
    bindEstimateSuggestion(f, t);
    if (isNew || t.status === "todo") taskAdvice.preview(f, t);
    // Keep the native field when the calendar module is unavailable.
    import("./due-calendar.js").then(({ bindDueCalendar }) => {
      if (dlg.open) bindDueCalendar(f.due);
    }).catch(err => console.warn("Task calendar unavailable", err));
    // Enter は「キャンセル」ではなく保存にする
    f.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT" && !e.isComposing) { e.preventDefault(); $("button[value=ok]", dlg).click(); } });
    dlg.addEventListener("close", () => {
      const v = dlg.returnValue === "ok" ? { title: f.title.value.trim(), due: f.due.value || null, estimate_h: f.estimate_h.value === "" ? null : +f.estimate_h.value, priority: f.priority.value, next_action: f.next_action.value.trim(), due_type: f.due_target.checked ? "target" : null } : null;
      if (v && f.assignee.value.trim() !== (t?.assignee || "")) v.assignee = f.assignee.value.trim();
      if (v && f.project) v.project = f.project.value;
      if (v && f.waiting_for) v.waiting_for = f.waiting_for.value.trim();
      dlg.remove(); resolve(v);
    });
    dlg.showModal(); f.title.focus(); if (!isNew) f.next_action.focus();
  });
}
// Returns the new id, or undefined when nothing was added.
async function addTask(suggestion) {
  if (!EDIT) { editOffToast(); return; }
  const v = await taskDlg(null, suggestion); if (!v) return;
  localStorage.setItem("focus-add-proj", v.project);
  try {
    const j = await api("/api/task", { action: "add", ...v, ...(suggestion?.note ? { note: suggestion.note } : {}) });
    apply(j.data);
    toast(tr("{0} を追加しました{1}", { 0: j.result.id, 1: j.result.inbox ? tr("（未整理）") : "" }), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
    return j.result.id;
  } catch (err) { toast(tr("追加できませんでした: {0}", { 0: err.message }), "err"); }
}
async function editTask(id) {
  const t = BY_ID[id]; if (!t) return;
  const v = await taskDlg(t); if (!v) return;
  try {
    const j = await api("/api/task", { action: "update", id, fields: v });
    if (!j.result.changed.length) { toast(tr("変更はありません")); return; }
    apply(j.data, false);
    toast(tr("{0} を更新しました", { 0: id }), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
  } catch (err) { toast(tr("更新できませんでした: {0}", { 0: err.message }), "err"); }
}
async function nudgeTask(id) {
  try {
    const j = await api("/api/task", { action: "nudge", id });
    apply(j.data, false);
    toast(tr("{0} の催促を記録しました", { 0: id }), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
  } catch (err) { toast(tr("記録できませんでした: {0}", { 0: err.message }), "err"); }
}
// 新しいデータを反映して描画（ボードはカードが列の間を滑らかに移動する）
function apply(data, animate = true, opts = {}) {
  if (!animate || packFrameHeld($("#view"))) { hydrate(data); renderChrome(); render(false, opts); bridgeEmit("data"); if (drawer.classList.contains("open") && drawer.dataset.task && BY_ID[drawer.dataset.task]) openTask(drawer.dataset.task, true); return; }
  const paint = () => {
    hydrate(data); renderChrome(); const html = viewHtml(route()); LAST_VIEW = { r: route(), html }; $("#view").innerHTML = html; afterPaint(true); viewAfter(route(), true); bridgeEmit("data");
    if (drawer.classList.contains("open") && drawer.dataset.task && BY_ID[drawer.dataset.task]) openTask(drawer.dataset.task, true);
  };
  if (animate && document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) startScreenTransition(paint);
  else paint();
}
// チェック: 弾けるアニメーション → 完了に
async function tickTask(btn) {
  const id = btn.dataset.tick, t = BY_ID[id]; if (!t) return;
  const to = t.status === "done" ? "todo" : "done";
  if (!EDIT) { editOffToast(); return; }
  const card = btn.closest(".task");
  if (to === "done") {
    btn.classList.add("on", "pop"); burst(btn, t.project.color); card?.classList.add("completing");
    await new Promise((r) => setTimeout(r, 420));
  }
  const ok = await changeStatus(id, to);
  if (!ok) { btn.classList.remove("on", "pop"); card?.classList.remove("completing"); }
}
function burst(el, color) {
  const r = el.getBoundingClientRect();
  for (let k = 0; k < 10; k++) {
    const p = document.createElement("i"); p.className = "spark";
    const a = (Math.PI * 2 * k) / 10 + Math.random() * 0.4, d = 18 + Math.random() * 16;
    Object.assign(p.style, { left: `${r.left + r.width / 2}px`, top: `${r.top + r.height / 2}px`, background: k % 2 ? color : "var(--good)", "--dx": `${Math.cos(a) * d}px`, "--dy": `${Math.sin(a) * d}px` });
    document.body.appendChild(p); setTimeout(() => p.remove(), 650);
  }
}

// ---- ドラッグ（ポインタで自前実装: 持ち上げ・傾き・列のハイライト） ----
let drag = null, suppressClick = false;
document.addEventListener("pointerdown", (e) => {
  suppressClick = false;
  if (!EDIT || e.button !== 0) return;
  const card = e.target.closest(".board .b-card");
  if (!card || e.target.closest("[data-tick], [data-person], a, button")) return;
  drag = { card, id: card.dataset.task, from: card.closest("[data-col]")?.dataset.col || card.dataset.status, x0: e.clientX, y0: e.clientY, on: false };
});
document.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
  if (!drag.on) {
    if (Math.hypot(dx, dy) < 6) return;
    const r = drag.card.getBoundingClientRect();
    const g = drag.card.cloneNode(true); g.classList.add("drag-ghost"); g.classList.remove("reveal"); g.style.viewTransitionName = "none";
    Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px` });
    document.body.appendChild(g); drag.ghost = g; drag.rect = r; drag.on = true;
    drag.card.classList.add("drag-src"); document.body.classList.add("dragging");
    $(`.b-col[data-col="${drag.from}"]`)?.classList.add("origin");
  }
  drag.ghost.style.transform = `translate(${dx}px, ${dy}px) rotate(${Math.max(-4, Math.min(4, dx / 40))}deg) scale(1.03)`;
  const col = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-col]");
  $$("[data-col].over").forEach((c) => c !== col && c.classList.remove("over"));
  if (col && col.dataset.col !== drag.from) col.classList.add("over");
  // 端に寄せたら自動スクロール
  if (e.clientY > innerHeight - 60) scrollBy(0, 12); else if (e.clientY < 60) scrollBy(0, -12);
});
const endDrag = async (e, cancel = false) => {
  if (!drag) return; const d = drag; drag = null;
  if (!d.on) return;
  suppressClick = true;
  const released = () => setTimeout(() => (suppressClick = false), 0);
  // Esc gives up while the button is still held: letting go afterwards must not open the card
  if (e.type === "keydown") document.addEventListener("pointerup", released, { once: true }); else released();
  const col = cancel ? null : document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-col]");
  $$("[data-col].over, .b-col.origin").forEach((c) => c.classList.remove("over", "origin"));
  document.body.classList.remove("dragging");
  const to = col?.dataset.col;
  const back = () => { d.ghost.classList.add("returning"); d.ghost.style.transform = ""; setTimeout(() => { d.ghost.remove(); d.card.classList.remove("drag-src"); }, 320); };
  if (!to || to === d.from) { back(); return; }
  // 落とした列へ吸い込まれる
  const list = $(".b-list", col) || col; const lr = list.getBoundingClientRect();
  d.ghost.classList.add("landing"); d.ghost.style.transform = `translate(${lr.left - d.rect.left}px, ${lr.top - d.rect.top}px) scale(.96)`; d.ghost.style.opacity = to === "dropped" ? "0" : "";
  const ok = await moveBoardCard(d.id, to);
  if (ok) { d.ghost.remove(); } else { d.ghost.classList.remove("landing"); back(); }
};
document.addEventListener("pointerup", (e) => endDrag(e));
document.addEventListener("pointercancel", (e) => endDrag(e, true));
document.addEventListener("click", (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; } }, true);
