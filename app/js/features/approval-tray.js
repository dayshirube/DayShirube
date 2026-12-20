/* Approval tray: cards in the bottom right for conversations that wait for Allow / Deny while another screen is open.
 * The buttons are the same as on the card in the conversation (chat-approve.js), so the answer takes the same path.
 * Requests are answered oldest first: the oldest is open at the bottom, the next one waits above it as a summary. */
"use strict";

const approvalTray = (() => {
  // A card that just came to the front ignores presses for a moment, so a press meant for the previous one never lands on it.
  const SETTLE_MS = 600;
  // Sentences from tools/command_words.py that deserve a second look before allowing.
  const RISKY = new Set([
    "ファイルやフォルダを削除する操作が含まれています。", "まだ保存していない変更を取り消す操作が含まれています。",
    "管理者の権限を使う操作が含まれています。", "外部へ送信・公開する操作が含まれています。",
    "動いているプログラムを止める操作が含まれています。", "ファイルのアクセス権を変える操作が含まれています。",
  ]);
  const looked = new Set();   // notices already checked against the list of running conversations
  let box = null, settledAt = 0, settleTimer = 0, queue = [], front = "";
  const keyOf = ({ m }) => `${m.job}/${m.id}`;
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const EASE = "cubic-bezier(.2,.8,.2,1)";

  // Every unanswered request, in the order the tray first saw it.
  function pending() {
    const rows = new Map();
    for (const run of chatRuns()) {
      for (const m of run.msgs) if (m.role === "approve" && m.job === run.job && m.answer === undefined) rows.set(keyOf({ m }), { run, m });
    }
    queue = queue.filter((k) => rows.has(k));
    for (const k of rows.keys()) if (!queue.includes(k)) queue.push(k);
    return rows;
  }
  const titleOf = (run) => (run.sid && chatSess(run.sid)?.title) || run.title || tr("会話");

  function fill(card, { run, m }) {
    const { lines, note } = approvalLines(m);
    const data = `data-job="${esc(m.job)}" data-id="${esc(m.id)}"`;
    const source = [m.summary, ...(m.effects || [])].filter(Boolean);
    const risks = lines.map((_, i) => RISKY.has(source[i - (lines.length - source.length)]));
    const key = Math.max(0, risks.indexOf(true));   // the one line the waiting summary keeps
    const what = approvalHasWords(m) ? lines.map((s, i) => {
      const names = [risks[i] && "risky", i === key && "key"].filter(Boolean).join(" ");
      return `<p${names ? ` class="${names}"` : ""}>${risks[i] ? I.alert : ""}<span>${esc(s)}</span></p>`;
    }).join("") : `<p class="key"><span>${esc(approvalToolName(m.name))}</span></p>`;
    card.innerHTML = `<header>${aiOrb(true)}<b></b>
        <button type="button" class="btn sm" data-tray-open>${tr("会話を開く")}</button></header>
      <div class="approve-tray-body">${what}${note ? `<p class="note" dir="auto">${esc(note)}</p>` : ""}
        ${m.text ? `<code>${esc(m.text)}</code>` : ""}</div>
      <footer>${m.hasCommand && chatAppOk() ? approvalCommandButton(m.id, m.job) : ""}
        <button type="button" class="btn sm" data-chat-approve="0" ${data}>${tr("拒否")}</button>
        <button type="button" class="btn sm primary" data-chat-approve="1" ${data}>${I.check}${tr("許可")}</button></footer>`;
    card.querySelector("[data-tray-open]").onclick = () => { if (run.sid) chatNotice(run.sid); else location.hash = "#/chat"; };
  }

  // Stay above the chat composer and the small chat window, which share this corner.
  function place() {
    const width = box.offsetWidth, left = innerWidth - 20 - width;
    const tops = $$("#screenChat, .chat-box, #packAiBtn").map((el) => el.getBoundingClientRect())
      .filter((r) => r.width && r.right > left && r.bottom > innerHeight - 140).map((r) => r.top);
    const bottom = tops.length ? innerHeight - Math.min(...tops) + 10 : 20;
    // A tall chat window leaves no room above it: cover its upper part rather than leave the screen.
    box.style.setProperty("--tray-bottom", `${Math.round(Math.max(20, Math.min(bottom, innerHeight - 260)))}px`);
  }

  // The answered card slides away outside the tray, so the ones left can take its place at once.
  function leave(card, rect) {
    if (still()) { card.remove(); return; }
    card.inert = true;
    card.classList.add("leaving");
    Object.assign(card.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    document.body.append(card);
    const done = () => card.remove();
    card.animate([{ transform: "none", opacity: 1 }, { transform: "translateX(110%)", opacity: 0 }], { duration: 240, easing: "ease-in", fill: "forwards" })
      .finished.then(done, done);
  }

  // A card that stayed slides from where it was, growing when it comes to the front.
  function slide(card, from) {
    const to = card.getBoundingClientRect();
    const dy = from.bottom - to.bottom;
    if (still() || (Math.abs(dy) < 1 && Math.abs(from.height - to.height) < 1)) return;
    card.animate([{ height: `${from.height}px`, transform: `translateY(${dy}px)` }, { height: `${to.height}px`, transform: "none" }],
      { duration: 320, easing: EASE });
  }

  function settle() {
    settledAt = performance.now() + SETTLE_MS;
    box.classList.add("settling");
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => box?.classList.remove("settling"), SETTLE_MS);
  }

  function paint() {
    if (COLUMN_FRAME) return;   // the window around the columns shows the tray
    const all = pending();
    const rows = queue.map((k) => all.get(k)).filter((r) => !chatVisible(paneOfMsgs(r.run.msgs)));
    if (!rows.length && !box) return;
    if (!box) {
      box = document.createElement("section");
      box.id = "approvalTray";
      box.setAttribute("role", "region");
      box.setAttribute("aria-live", "polite");
      box.addEventListener("click", (e) => {
        if (performance.now() >= settledAt || !e.target.closest("[data-chat-approve]")) return;
        e.preventDefault(); e.stopPropagation();
      }, true);
      document.body.append(box);
    }
    box.setAttribute("aria-label", tr("許可待ち {0}件", { 0: rows.length }));
    const shown = rows.slice(0, 2);
    const keys = new Set(shown.map(keyOf));
    const cards = new Map($$(".approve-tray-card", box).map((el) => [el.dataset.key, el]));
    const before = new Map([...cards].map(([k, el]) => [k, el.getBoundingClientRect()]));
    for (const [key, card] of cards) {
      if (keys.has(key)) continue;
      if (all.has(key)) card.remove();   // its conversation is on screen now
      else leave(card, before.get(key));
      cards.delete(key);
    }
    shown.forEach((row, i) => {
      const key = keyOf(row);
      let card = cards.get(key);
      if (!card) {
        card = document.createElement("article");
        card.className = "approve-tray-card";
        card.dataset.key = key;
        fill(card, row);
      }
      card.classList.toggle("next", i > 0);
      // Moving a node replays its entrance, so only a card out of place is moved.
      if (box.children[i] !== card) box.insertBefore(card, box.children[i] || null);
      const title = card.querySelector("header b"), text = titleOf(row.run);
      if (title.textContent !== text) title.textContent = title.title = text;
    });
    let more = box.querySelector(".approve-tray-more");
    if (rows.length > shown.length) {
      if (!more) { more = document.createElement("p"); more.className = "approve-tray-more"; box.append(more); }
      const text = tr("あと {0}件", { 0: rows.length - shown.length });
      if (more.textContent !== text) more.textContent = text;
    } else more?.remove();
    if (!rows.length) { box.remove(); box = null; front = ""; return; }
    place();
    for (const [key, card] of cards) slide(card, before.get(key));
    const first = keyOf(shown[0]);
    if (first !== front) { front = first; settle(); }
  }

  // A conversation started elsewhere (a phone, another window) is not followed here yet: read the list once per notice.
  function discover(items = []) {
    if (COLUMN_FRAME) return;
    const unknown = items.filter((x) => x.kind === "chat-approval" && x.link && !looked.has(x.id) && !runOfSid(x.link));
    if (!unknown.length || CH.fetching || CH.restoring) return;
    unknown.forEach((x) => looked.add(x.id));
    loadChat(true);
  }

  // Scripts after this one are still loading: a change of screen before they are ready must not paint.
  document.addEventListener("DOMContentLoaded", () => {
    addEventListener("hashchange", () => setTimeout(paint));
    addEventListener("resize", () => { if (box) place(); });
    setInterval(() => { if (box || chatRuns().length) paint(); }, 1000);
  }, { once: true });
  return { paint, discover };
})();
