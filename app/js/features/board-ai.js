/* What the AI is doing now, on the cards of the board (data: tools/work_now.py, GET /api/work?links=1).
 * A conversation belongs to the task its AI logged work to last, or to the task named in its title ("作業: PROJ-1 …").
 * Conversations without a visible card (no task yet, folded away, in the backlog) go to one line above the columns. */
"use strict";

const boardAi = (() => {
  if (!SERVED) return null;
  const POLL_MS = 3000, FEW = 3, GIVE_UP = 3;
  const ORDER = { ask: 0, stop: 1, done: 2, run: 3 };
  const LABEL = { ask: () => tr("許可待ち"), stop: () => tr("途中で終了"), done: () => tr("確認待ち"), run: () => tr("AI が作業中") };
  let data = null, timer = 0, asking = false, failed = 0, all = false;

  // Read from storage: in a side-by-side column, CH.unread is only as new as the moment that column loaded.
  const unread = () => { try { return new Set(JSON.parse(localStorage.getItem("focus-chat-unread") || "[]")); } catch { return new Set(); } };
  function taskOf(sid, title) {
    const id = data.links?.[sid]?.task;
    if (id && BY_ID[id]) return id;
    return (title.match(/[A-Z][A-Z0-9]*-\d+/g) || []).find((x) => BY_ID[x]) || "";
  }
  function conversations() {
    const found = new Map(), fresh = unread();
    const add = (sid, state, title, started) => {
      if (!sid || found.has(sid)) return;
      const name = chatSess(sid)?.title || title || data.links?.[sid]?.title || tr("新しい会話");
      found.set(sid, { sid, state, title: name, started, task: taskOf(sid, name) });
    };
    for (const r of data.active) if (r.kind === "chat") add(r.session, r.phase === "approval" ? "ask" : "run", r.title, r.started);
    for (const r of data.recent) if (fresh.has(r.session)) add(r.session, r.interrupted ? "stop" : "done", r.title);
    for (const sid of Object.keys(data.links || {})) if (fresh.has(sid)) add(sid, "done");
    return [...found.values()].sort((a, b) => ORDER[a.state] - ORDER[b.state]);
  }
  // "作業: PROJ-1 Title" on the card of PROJ-1 repeats the card.
  const short = (c) => { const at = c.task ? c.title.indexOf(`: ${c.task} `) : -1; return at > 0 && at < 20 ? c.title.slice(at + c.task.length + 3) : c.title; };
  const chip = (c, withTask) => `<button type="button" class="b-ai ${c.state}" data-board-ai="${esc(c.sid)}" title="${esc(`${LABEL[c.state]()} · ${c.title}\n${tr("会話を開く")}`)}">
    ${c.state === "run" ? `<i class="chat-spin"></i>` : c.state === "done" ? `<i class="b-ai-dot"></i>` : I.alert}
    ${withTask && c.task ? `<span class="task-id">${esc(c.task)}</span>` : ""}<span class="b-ai-title" dir="auto">${esc(short(c))}</span>
    <small>${c.state === "run" && c.started ? `<time data-since="${c.started}"></time>` : LABEL[c.state]()}</small></button>`;
  const chips = (list, withTask) => (all ? list : list.slice(0, FEW)).map((c) => chip(c, withTask)).join("")
    + (list.length > FEW ? `<button type="button" class="b-ai-more" data-board-ai-more aria-expanded="${all}">${all ? tr("たたむ") : tr("ほか {0}件", { 0: list.length - FEW })}</button>` : "");
  // Rewrite only when something other than the clock changed, so a press or the focus is not lost.
  function fill(el, html) {
    if (el.boardAi !== html || (html && !el.firstElementChild)) { el.innerHTML = html; el.boardAi = html; }
  }
  function paint() {
    const strip = $("[data-board-ai-strip]");
    if (!strip) return;
    const byTask = new Map(), outside = [];
    const cards = new Map($$(".board .b-card[data-task]").filter((el) => !el.closest("details:not([open])")).map((el) => [el.dataset.task, el]));
    for (const c of data ? conversations() : []) {
      if (!cards.has(c.task)) outside.push(c);
      else byTask.has(c.task) ? byTask.get(c.task).push(c) : byTask.set(c.task, [c]);
    }
    $$(".board .b-ai-box").forEach((el) => { if (!byTask.has(el.closest("[data-task]")?.dataset.task)) el.remove(); });
    for (const [id, list] of byTask) {
      const card = cards.get(id);
      let box = card.querySelector(".b-ai-box");
      if (!box) { box = document.createElement("div"); box.className = "b-ai-box"; card.append(box); }
      fill(box, chips(list, false));
    }
    strip.hidden = !outside.length;
    fill(strip, outside.length ? `<span class="b-ai-head">${tr("カードのない会話")}</span>${chips(outside, true)}` : "");
    $$(".b-ai time[data-since]").forEach((el) => {
      const text = chatElapsed(Date.now() - el.dataset.since * 1000);
      if (el.textContent !== text) el.textContent = text;
    });
  }
  async function load() {
    clearTimeout(timer);
    if (route() !== "board") return;
    if (!document.hidden && !asking) {
      asking = true;
      try { data = await apiGet("/api/work?links=1"); failed = 0; }
      catch { if (++failed >= GIVE_UP) data = null; }   // an old "working" is worse than no mark
      asking = false;
      paint();
    }
    clearTimeout(timer);
    timer = setTimeout(load, POLL_MS);
  }
  // Runs before the card's own click, which would open the task.
  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-board-ai], [data-board-ai-more]");
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    if (b.dataset.boardAi) return chatNotice(b.dataset.boardAi);
    const place = b.parentElement;
    all = !all; paint(); place.querySelector("[data-board-ai-more]")?.focus();
  }, true);
  document.addEventListener("toggle", (e) => { if (e.target instanceof Element && e.target.closest(".board")) paint(); }, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
  return { after() { paint(); load(); } };   // called by the router after each paint of the board
})();
