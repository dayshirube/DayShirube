// Report how long the person works in each chat, as seconds only (tools/attention.py). Nothing runs until the
// workspace turned it on: DayShirube Dev, or `tasks.py attention on`. No text, keys or times of single actions are sent.
const chatAttention = (() => {
  if (typeof SERVED === "undefined" || !SERVED) return null;
  const CAPS = [30, 60, 120], SEND_MS = 15000, IDLE_MS = CAPS.at(-1) * 1000;
  const zero = () => CAPS.map(() => 0);
  const held = new Map();       // pane → seconds written in a new chat before it has an id
  let stay = null;              // { pane, chat, from, read, compose, engaged, voice }: what this window is showing now
  let lastOp = 0, counted = zero(), writing = false, reportId = 0, enabled = false;
  const questions = new Map();  // chat → card, retired jobs and most recent report

  const post = async (body) => {
    try {
      const r = await fetch("/api/attention", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json", "X-Focus": "1" }, body: JSON.stringify(body) });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  const front = () => document.visibilityState === "visible" && document.hasFocus();
  const pane = () => (chatVisible() ? CH.panes[CH.ap] || null : null);
  const speaking = () => (typeof VOICE !== "undefined" && VOICE.on) || !!document.querySelector('[data-talk-toggle][aria-pressed="true"]');

  function count(now) {
    CAPS.forEach((cap, i) => {
      const total = Math.min(now - lastOp, cap * 1000);
      stay[writing ? "compose" : "read"][i] += Math.max(0, total - counted[i]);
      counted[i] = Math.max(counted[i], total);
    });
  }
  function begin(now) {
    const p = pane();
    stay = { pane: p, chat: p?.cur || null, from: now, read: zero(), compose: zero(), engaged: false, voice: false };
    lastOp = now; counted = zero(); writing = !!(p && chatTa()?.value.trim());
  }
  function flush(now, left = false) {
    count(now);
    const s = stay, secs = (list) => list.map((ms) => Math.round(ms) / 1000);
    if (s.pane && !s.chat && s.compose.at(-1)) {
      const h = held.get(s.pane)?.msgs === s.pane.msgs ? held.get(s.pane) : { compose: zero(), voice: false };
      held.set(s.pane, { msgs: s.pane.msgs, compose: h.compose.map((v, i) => v + s.compose[i]), voice: h.voice || s.voice });
    }
    const id = ++reportId, chat = s.chat;
    post({ chat, start_ago: (now - s.from) / 1000, op_ago: (now - lastOp) / 1000, left, engaged: s.engaged, voice: s.voice,
      read: secs(chat ? s.read : zero()), compose: secs(chat ? s.compose : zero()) }).then((r) => { if (chat && r?.ask) ask(chat, r.ask, r.away, id); });
    if (left) stay = null;
    else Object.assign(s, { from: now, read: zero(), compose: zero(), engaged: false, voice: false });
  }
  function settle() {   // the id can arrive after the person left
    for (const [p, h] of held) {
      if (p.msgs !== h.msgs) held.delete(p);   // the draft was dropped for another chat
      else if (p.cur) { held.delete(p); post({ chat: p.cur, wrote: h.compose.map((ms) => Math.round(ms) / 1000), voice: h.voice }); }
    }
  }
  function look() {   // once a second, and on every action
    const now = Date.now();
    if (!front()) { if (stay) flush(now, true); return; }
    if (!stay) { begin(now); return; }
    const p = pane(), text = !!(p && chatTa()?.value.trim());
    if (p !== stay.pane || (p?.cur || null) !== stay.chat) {
      if (p && p === stay.pane && !stay.chat) {   // the new chat just got its id
        flush(now); stay.chat = p.cur; writing = text;
      } else {
        const op = lastOp, done = counted;
        flush(now); begin(now);
        if (now - op < IDLE_MS) { lastOp = op; counted = done; }   // changing chats is not an action by itself
      }
      return;
    }
    if (speaking()) stay.voice = true;
    if (text !== writing) { flush(now); writing = text; return; }   // what comes before the first letter was reading
    const more = now - lastOp < IDLE_MS || counted.at(-1) < IDLE_MS;
    if (more && (now - stay.from >= SEND_MS || now - lastOp >= IDLE_MS)) flush(now);
  }
  function op(e) {
    if (!e.isTrusted || !front()) return;   // the AI operating the screen is not the person
    look();
    const now = Date.now();
    if (now - lastOp >= IDLE_MS) begin(now);
    count(now); lastOp = now; counted = zero(); stay.engaged = true;
  }
  function question(chat) {
    if (!questions.has(chat)) questions.set(chat, { card: null, retired: new Set(), latest: 0 });
    return questions.get(chat);
  }
  function retire(state) {
    if (!state.card) return;
    state.retired.add(state.card.job);
    state.card.box.remove();
    state.card = null;
  }
  function sent(chat) {
    if (!enabled || !chat) return;
    const state = question(chat);
    state.latest = reportId;
    retire(state);
  }
  function ask(chat, job, away, id) {
    const state = question(chat);
    if (id <= state.latest || state.retired.has(job)) return;
    state.latest = id;
    if (state.card?.job === job) return;
    retire(state);
    const box = document.createElement("div");
    box.className = "chat-att"; box.setAttribute("role", "group"); box.setAttribute("aria-label", tr("ひとつ前の返事について"));
    const choices = [[0, tr("していない")], [60, tr("約1分")], [300, tr("約5分")], [600, tr("10分以上")]];
    const minutes = Math.max(1, Math.round(away / 60));
    box.innerHTML = `<span>${esc(tr("前の返事のあと、約{0}分チャットを離れていました。その返事の確認や手直しをしましたか？", { 0: minutes }))}</span>`
      + choices.map(([v, label]) => `<button type="button" class="btn sm" data-att="${v}">${esc(label)}</button>`).join("")
      + `<button type="button" class="chat-att-x" aria-label="${esc(tr("閉じる"))}">${I.x}</button>`;
    box.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      retire(state);
      post(b.dataset.att === undefined ? { close: true, job } : { answer: Number(b.dataset.att), job });
    };
    state.card = { box, job }; place();
  }
  function place() {   // a repaint of the chat may drop it
    for (const [chat, { card }] of questions) {
      if (!card) continue;
      const i = CH.panes.findIndex((p, index) => p.cur === chat && chatVisible(index));
      const spot = i >= 0 ? document.querySelector(`.chat-status[data-pane="${i}"]`) : null;
      if (!spot) card.box.remove();
      else if (card.box.nextElementSibling !== spot) spot.before(card.box);
    }
  }

  post({}).then((r) => {
    if (!r?.enabled) return;
    enabled = true;
    for (const type of ["keydown", "pointerdown", "wheel", "touchmove", "input"]) document.addEventListener(type, op, { capture: true, passive: true });
    for (const type of ["focus", "blur"]) window.addEventListener(type, look);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("pagehide", () => { if (stay) flush(Date.now(), true); });
    setInterval(() => { look(); settle(); place(); }, 1000);
    look();
  });
  return { look, place, sent };
})();
