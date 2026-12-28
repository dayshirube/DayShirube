// ================= Background commands that outlive their reply (tools/chat_held.py) =================
// A dev server that the AI started keeps running after the reply is done. It is listed above the message box of its
// conversation, where it can be stopped by itself. Messages go on as usual and leave it running.
const chatApps = (() => {
  const POLL = 5000;
  let list = [], timer = 0, stopping = new Set();
  const of = (sid) => sid ? list.filter((a) => a.session === sid) : [];
  // While a reply runs, the strip under the conversation already shows what this reply started
  const shown = (pane) => { const own = chatRunOfMsgs(pane?.msgs)?.shells; return of(pane?.cur).filter((a) => !own?.has(a.id)); };
  function html(i) {
    return shown(CH.panes[i]).map((a) => { const busy = stopping.has(a.id); return `<div class="chat-app">
      <span class="chat-app-tag">${tr("裏で起動中")}</span><span class="chat-app-t" dir="auto" title="${esc(a.desc)}">${esc(a.desc)}</span>
      <small>${chatElapsed(Date.now() - a.at)}</small>
      <button type="button" class="btn sm" data-chat-app-stop="${esc(a.id)}" data-session="${esc(a.session)}" ${busy ? "disabled" : ""}
        data-tip="${tr("止める|この作業だけを止めます。会話はそのまま続けられます")}">${busy ? tr("止めています…") : tr("止める")}</button></div>`; }).join("");
  }
  function paint() {
    document.querySelectorAll(".chat-apps[data-pane]").forEach((b) => { const h = html(+b.dataset.pane); if (b._h !== h) b.innerHTML = b._h = h; });
  }
  function wait() {
    clearTimeout(timer);
    if (list.length) timer = setTimeout(refresh, POLL);
  }
  // The end of a command can start a reply that nobody sent a message for
  async function ended(sids) {
    await loadChat(true);
    for (const P of CH.panes) {
      if (!sids.has(P.cur) || runOfSid(P.cur) || chatHistoryLoading(P)) continue;
      await chatReadHistory(P, P.cur);
      if (chatVisible() && CH.panes.includes(P)) chatPaintLog(CH.panes.indexOf(P));
    }
  }
  function set(rows) {
    const old = list;
    list = rows || [];
    const now = new Set(list.map((a) => a.id)), gone = old.filter((a) => !now.has(a.id));
    const alone = new Set(gone.filter((a) => !stopping.has(a.id)).map((a) => a.session));
    gone.forEach((a) => stopping.delete(a.id));
    paint(); wait();
    if (alone.size) setTimeout(() => ended(alone).catch(() => {}));   // after the list that brought this is in place
  }
  async function refresh() {
    if (document.hidden) return wait();
    try {
      const r = await apiGet("/api/chat?apps=1");
      set(r.apps);
      if (CH.panes.some((P) => P.cur && r.running.includes(P.cur) && !runOfSid(P.cur))) await loadChat(true);
    } catch { wait(); }
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-chat-app-stop]"); if (!b) return;
    const id = b.dataset.chatAppStop;
    stopping.add(id); paint();
    try { await api("/api/chat", { action: "stop-app", session: b.dataset.session, id }); setTimeout(refresh, 300); }
    catch (err) { stopping.delete(id); paint(); toast(tr("止められませんでした: {error}", { error: err.message }), "err"); refresh(); }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && list.length) refresh(); });
  return { html, paint, set, of };
})();
