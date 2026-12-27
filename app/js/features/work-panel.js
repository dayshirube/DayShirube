/* Right edge panel: what is running now and what finished today, over any screen (data: tools/work_now.py).
 * Hidden like the sidebar and the top bar. It opens after a short rest on the edge, because scroll bars live there,
 * and a thin mark stays on the edge while something runs. Conversations open with a press and can be stopped here.
 * Changes made on the screen (tools/operations.py) are listed below and can be taken back one by one. */
"use strict";

const workPanel = (() => {
  if (!SERVED || document.documentElement.hasAttribute("data-column-frame")) return null;
  const REST_MS = 180, LEAVE_MS = 260, ARM_MS = 4000, OPEN_POLL = 2000, IDLE_POLL = 6000, FEW = 5;
  const wide = matchMedia("(min-width: 861px) and (hover: hover)");
  let dock, panel, body, data = null, failed = false, open = false, timer = 0, poll = 0, asking = false, armed = "", armTimer = 0, stopping = new Set(), all = false, switching = "", settled = 0;
  const keyOf = (r) => `${r.kind}:${r.id}`;
  const live = () => (data?.active || []).filter((r) => !stopping.has(keyOf(r)));

  // The conversation on this screen knows more (sub-agents, approvals just asked) than the list from the server.
  function doing(r) {
    if (stopping.has(keyOf(r))) return tr("止めています…");
    const run = r.kind === "chat" && CH.runs[r.id];
    if (run) return chatRunLine(run);
    const time = r.started ? chatElapsed(Date.now() - r.started * 1000) : "";
    const what = r.kind === "chat" ? (r.phase === "approval" ? tr("許可待ち") : (CHAT_PHASE[r.phase] || CHAT_PHASE.think)({ phase: r.phase, pname: r.tool || "" }))
      : r.kind === "bot" ? tr("定時の AI") : r.kind === "job" ? workJob.stage(r) : tr("空いた枠の作業");
    return [what, time].filter(Boolean).join(" · ");
  }
  const waiting = (r) => r.kind === "chat" && (CH.runs[r.id] ? !!chatWaitingApproval(CH.runs[r.id]) : r.phase === "approval");
  const titleOf = (r) => (r.session && chatSess(r.session)?.title) || r.title || tr("新しい会話");
  const clock = (at) => new Date(at * 1000).toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit" });

  function activeRow(r) {
    const key = keyOf(r), can = !stopping.has(key);
    const stop = armed === key ? `<button type="button" class="btn sm danger" data-work-stop="${esc(key)}">${tr("止める？")}</button>`
      : `<button type="button" class="btn sm" data-work-stop="${esc(key)}">${tr("止める")}</button>`;
    return `<li class="work-row${waiting(r) ? " wait" : ""}"><button type="button" class="work-open" data-work-open="${esc(key)}">
      ${waiting(r) ? I.alert : `<span class="chat-spin"></span>`}<span class="work-text"><b dir="auto">${esc(titleOf(r))}</b><small data-work-doing="${esc(key)}">${esc(doing(r))}</small></span></button>
      ${can ? stop : ""}</li>`;
  }
  function recentRow(r) {
    const took = r.started && r.ended ? chatElapsed((r.ended - r.started) * 1000) : "";
    const who = [chatAgent(r.agent).label, r.interrupted ? tr("途中で終了") : took].filter(Boolean).join(" · ");
    return `<li class="work-row${CH.unread.has(r.session) ? " new" : ""}"><button type="button" class="work-open" data-work-open="${esc(keyOf(r))}">
      <time>${esc(clock(r.ended))}</time><span class="work-text"><b dir="auto">${esc(titleOf(r))}</b><small>${esc(who)}</small>${r.did ? `<small>${esc(didText(r.did))}</small>` : ""}</span></button></li>`;
  }

  // ---- Changes made on the screen ----
  const FIELD = { title: "タイトルを変更", next_action: "次の一手を変更", waiting_for: "待ちの内容を変更", due_type: "期限の種類を変更" };
  const day = (s) => { const [, m, d] = String(s).split("-"); return m && d ? `${+m}/${+d}` : tr("なし"); };
  const KIND_TEXT = {
    add: () => tr("タスクを足した"), nudge: () => tr("催促を記録"), work_start: () => tr("作業を開始"), work_log: () => tr("作業を記録"),
    triage: (o) => tr("期限超過を振り分け（{0}件）", { 0: o.count }), backlog: (o) => tr("バックログの手入れ（{0}件）", { 0: o.count }), quick_review: () => tr("1分の棚卸"),
    morning_ok: () => tr("朝の確認"), confirm_draft: () => tr("下書きを計画として確定"), daily: () => tr("時間割を変更"), week_schedule: () => tr("時間割を変更"),
  };
  function changeText({ key, from, to }) {
    if (key === "status") return `${tr(STATUS[from] || from)} → ${tr(STATUS[to] || to)}`;
    if (key === "due") return tr("期限 {0} → {1}", { 0: day(from), 1: day(to) });
    if (key === "priority") return tr("優先度 {0} → {1}", { 0: tr(PRI[from] || "なし"), 1: tr(PRI[to] || "なし") });
    if (key === "estimate_h") return tr("見積 {0} → {1}", { 0: from ? `${from}h` : tr("なし"), 1: to ? `${to}h` : tr("なし") });
    return tr(FIELD[key] || "タスクを変更");
  }
  const opText = (o) => KIND_TEXT[o.kind]?.(o) || (o.changes || []).map(changeText).join("・") || tr("タスクを変更");
  const opTitle = (o) => o.title || o.id || (o.date ? tr("{0} の計画", { 0: day(o.date) }) : tr("タスク"));
  const chatTitleOf = (o) => chatSess(o.session)?.title || o.chat || "";
  function opRow(o) {
    const at = new Date(o.at * 1000), today = at.toDateString() === new Date().toDateString();
    const text = [opText(o), o.id].filter(Boolean).join(" · ");
    const chat = o.by === "ai" && [tr("AI が操作"), chatTitleOf(o)].filter(Boolean).join(" · ");
    const by = !chat ? "" : o.session ? `<button type="button" class="work-by" data-work-by="${esc(o.op)}" title="${esc(tr("会話を開く"))}">${I.spark}<span dir="auto">${esc(chat)}</span></button>`
      : `<span class="work-by">${I.spark}<span dir="auto">${esc(chat)}</span></span>`;
    return `<li class="work-row op${o.undone ? " undone" : ""}${chat ? " ai" : ""}"><button type="button" class="work-open" data-work-op="${esc(o.op)}">
      <time>${esc(today ? clock(o.at) : `${at.getMonth() + 1}/${at.getDate()}`)}</time><span class="work-text"><b dir="auto">${esc(opTitle(o))}</b><small title="${esc(text)}">${esc(o.undone ? tr("戻しました") : text)}</small></span></button>
      <button type="button" class="btn sm" data-work-switch="${esc(o.op)}" ${switching === o.op ? "disabled" : ""}>${o.undone ? tr("やり直す") : tr("元に戻す")}</button>${by}</li>`;
  }
  function opsHtml(ops) {
    if (!ops.length) return "";
    const more = ops.length - FEW;
    return `<h2>${tr("操作履歴")}</h2><ul>${(all ? ops : ops.slice(0, FEW)).map(opRow).join("")}</ul>
      ${more > 0 ? `<button type="button" class="work-more" data-work-more aria-expanded="${all}">${all ? tr("たたむ") : tr("ほか {0}件", { 0: more })}</button>` : ""}`;
  }
  async function switchOp(op) {
    const o = data?.operations?.find((x) => x.op === op);
    if (!o || switching || performance.now() < settled) return;
    if (!EDIT) return editOffToast();
    switching = op; paint();
    try {
      const j = await api("/api/work", { action: o.undone ? "redo" : "undo", id: op });
      o.undone = j.result.undone;
      apply(j.data);
    } catch (e) { toast(e.message, "err"); }
    // The button now does the opposite: a double press must not take effect twice.
    switching = ""; settled = performance.now() + 700; paint();
  }
  // What the AI did in a conversation that ended today, in one line
  function didText(did) {
    if (!did) return "";
    const tasks = did.tasks.length > 2 ? tr("タスク {0}件に記録", { 0: did.tasks.length }) : did.tasks.length ? tr("{0} に記録", { 0: did.tasks.join("・") }) : "";
    return [tasks, did.decisions && tr("決定 {0}件", { 0: did.decisions }), did.allowed && tr("許可 {0}件", { 0: did.allowed })].filter(Boolean).join(" · ");
  }

  function html() {
    if (!data) return failed ? `<p class="work-empty">${tr("処理の一覧を読み込めませんでした")}</p>` : loadingShape("list");
    const active = data.active;
    return `<h2>${tr("動いている処理")}${active.length ? `<span>${active.length}</span>` : ""}</h2>
      ${active.length ? `<ul>${active.map(activeRow).join("")}</ul>` : `<p class="work-empty">${tr("いまはありません")}</p>`}
      ${opsHtml(data.operations || [])}
      ${data.recent.length ? `<h2>${tr("今日終わった会話")}</h2><ul>${data.recent.map(recentRow).join("")}</ul>` : ""}`;
  }
  function paint() {
    const active = live();
    dock.classList.toggle("busy", active.length > 0);
    dock.classList.toggle("wait", active.some(waiting));
    if (!open) return;
    // Elapsed times change every second: only a change of rows redraws, so the focus and a press in progress survive.
    const shape = JSON.stringify([data?.active.map((r) => [keyOf(r), titleOf(r), waiting(r), stopping.has(keyOf(r))]),
      data?.recent.map((r) => [r.id, titleOf(r), CH.unread.has(r.session), r.did]), data?.operations?.map((o) => [o.op, o.undone, o.by && chatTitleOf(o)]), all, switching, armed, failed && !data]);
    if (body._shape !== shape) {
      const el = body.contains(document.activeElement) ? document.activeElement : null;
      const at = el && ["workStop", "workOpen", "workSwitch", "workOp", "workBy", "workMore"].find((k) => el.dataset[k]);
      const again = at && [at, el.dataset[at]];
      body.innerHTML = html(); body._shape = shape;
      if (again) [...body.querySelectorAll("button")].find((b) => b.dataset[again[0]] === again[1])?.focus({ preventScroll: true });
      return;
    }
    for (const line of body.querySelectorAll("[data-work-doing]")) {
      const r = data.active.find((x) => keyOf(x) === line.dataset.workDoing), text = r && doing(r);
      if (text && line.textContent !== text) line.textContent = text;
    }
  }

  async function load() {
    clearTimeout(poll);
    if (wide.matches && !document.hidden && !asking) {
      asking = true;
      try {
        data = await apiGet("/api/work"); failed = false;
        workJob.follow(data.active);
        for (const key of stopping) if (!data.active.some((r) => keyOf(r) === key)) stopping.delete(key);
      } catch { failed = true; } finally { asking = false; }
      paint();
    }
    clearTimeout(poll);
    poll = setTimeout(load, open ? OPEN_POLL : IDLE_POLL);
  }

  function show(on) {
    clearTimeout(timer);
    if (open === on || (on && !wide.matches)) return;
    open = on;
    panel.classList.toggle("open", on);
    if (on) { paint(); load(); } else { armed = ""; all = false; }
  }
  const later = (on, ms) => { clearTimeout(timer); timer = setTimeout(() => show(on), ms); };

  async function stop(key) {
    const r = data?.active.find((x) => keyOf(x) === key);
    if (!r) return;
    clearTimeout(armTimer);
    if (armed !== key) {
      armed = key; armTimer = setTimeout(() => { armed = ""; paint(); }, ARM_MS);
      return paint();
    }
    armed = ""; stopping.add(key); paint();
    try {
      await (r.kind === "chat" ? api("/api/chat", { action: "stop", job: r.id })
        : r.kind === "bot" ? api("/api/bots", { action: "stop", bot: r.id }) : r.kind === "job" ? workJob.stop(r) : api("/api/spare", { action: "stop" }));
    } catch (e) { stopping.delete(key); toast(e.message, "warn"); }
    load();
  }
  function go(key) {
    const r = [...data.active, ...data.recent].find((x) => keyOf(x) === key);
    if (!r) return;
    show(false);
    if (r.kind === "bot") location.hash = "#/bots";
    else if (r.kind === "job") { if (BY_ID[r.task]) openTask(r.task); }
    else if (r.kind === "spare") location.hash = "#/claude";
    else if (r.session) chatNotice(r.session);
    else location.hash = "#/chat";
  }

  function goOp(op) {
    const o = data.operations.find((x) => x.op === op);
    if (!o) return;
    if (o.id && BY_ID[o.id]) { show(false); return openTask(o.id); }
    if (!o.date) return;
    show(false);
    state.day = o.date === iso(TODAY) ? null : o.date;
    if (route() === "today") render(false); else location.hash = "#/today";
  }

  document.addEventListener("DOMContentLoaded", () => {
    dock = document.createElement("div");
    dock.id = "workDock";
    dock.innerHTML = `<div class="work-edge" aria-hidden="true"><i></i></div>
      <aside id="workPanel" aria-label="${esc(tr("動いている処理"))}"><div class="work-body"></div>
        <a class="work-all" href="#/ai-history">${tr("すべての履歴")}${I.right}</a></aside>`;
    document.body.append(dock);
    panel = dock.querySelector("#workPanel"); body = dock.querySelector(".work-body");
    const edge = dock.querySelector(".work-edge");
    // Dragging a scroll bar or a selection to the edge must not open it.
    edge.addEventListener("pointermove", (e) => { if (!open && !e.buttons && e.pointerType === "mouse") later(true, REST_MS); });
    edge.addEventListener("pointerleave", () => { if (!open) clearTimeout(timer); });
    edge.addEventListener("click", () => show(true));
    dock.addEventListener("pointerenter", () => { if (open) clearTimeout(timer); });
    dock.addEventListener("pointerleave", () => { if (open && !panel.querySelector(":focus-visible")) later(false, LEAVE_MS); });
    panel.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) show(true); });
    panel.addEventListener("focusout", (e) => { if (!panel.contains(e.relatedTarget) && !dock.matches(":hover")) later(false, LEAVE_MS); });
    panel.addEventListener("click", (e) => {
      const b = e.target.closest("[data-work-stop], [data-work-open], [data-work-switch], [data-work-op], [data-work-by], [data-work-more], .work-all");
      if (b?.dataset.workSwitch) switchOp(b.dataset.workSwitch);
      else if (b?.dataset.workOp) goOp(b.dataset.workOp);
      else if (b?.dataset.workBy) { const o = data.operations.find((x) => x.op === b.dataset.workBy); if (o) { show(false); chatNotice(o.session); } }
      else if (b?.matches("[data-work-more]")) { all = !all; paint(); }
      else if (b?.dataset.workStop) stop(b.dataset.workStop);
      else if (b?.dataset.workOpen) go(b.dataset.workOpen);
      else if (b) show(false);
    });
    addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.defaultPrevented || !open || document.querySelector("dialog[open]")) return;
      if (panel.contains(document.activeElement)) document.activeElement.blur();
      show(false);
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
    wide.addEventListener("change", () => { if (!wide.matches) show(false); else load(); });
    setInterval(() => { if (open) paint(); }, 1000);
    load();
  }, { once: true });
  return { show, load };
})();
