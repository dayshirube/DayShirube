/* Conversations that stopped halfway: Today asks about a few of them (/api/loose-ends, docs/loose-ends.md). */
"use strict";

const looseEnds = (() => {
  let data = null, at = 0, loading = false, busy = false;
  const shown = () => ["today", "chat"].includes(route());

  function load() {
    if (!SERVED || loading || busy || Date.now() - at < 60000) return;
    loading = true; at = Date.now();
    const before = JSON.stringify(data);
    api("/api/loose-ends").then((d) => { data = d; }).catch(() => {})
      .finally(() => { loading = false; if (route() === "today" && JSON.stringify(data) !== before) render(false); });
  }
  async function act(body, done) {
    if (busy) return false;
    busy = true;
    let ok = true;
    try { data = await api("/api/loose-ends", body); at = Date.now(); if (done) toast(done); }
    catch (e) { ok = false; toast(e.message, "err"); }
    busy = false;
    if (shown()) render(false);
    return ok;
  }
  const row = (x) => `<li class="spare-result" data-loose="${esc(x.chat)}"><b>${esc(x.what)}</b>
      <small class="sub">${esc(uiStamp(Date.parse(x.updated) / 1000))}・${x.kind === "yours" ? tr("あなたの番") : tr("AI が続けられます")}</small>
      ${x.stopped ? `<p>${esc(x.stopped)}</p>` : ""}<p><b>${tr("次の一手")}</b> ${esc(x.next)}</p>
      <div class="spare-act"><button type="button" class="btn sm primary" data-loose-do="open" title="${esc(x.title)}">${tr("会話を続ける")}</button>
        <button type="button" class="btn sm" data-loose-do="task">${tr("タスクにする")}</button>
        <button type="button" class="btn sm" data-loose-do="later" title="${tr("3日後にまた聞きます")}">${tr("あとで")}</button>
        <button type="button" class="btn sm" data-loose-do="drop" title="${tr("この会話のことは、もう聞きません")}">${tr("もういい")}</button></div></li>`;
  function panel() {
    load();
    const rows = data?.items || [];
    return rows.length ? `<section class="panel reveal" id="sec-loose"><div class="panel-head"><h2>${I.clock}${tr("途中の話")} <span class="count">${data.total}</span></h2>
      <a class="sub" href="#/settings?tab=auto">${tr("設定")}</a></div><ul class="bot-props">${rows.map(row).join("")}</ul></section>` : "";
  }

  // The switch in the menu of a conversation: never read it, and never ask about it.
  function menuItem(sid) {
    load();
    if (!data) return null;
    const off = data.off.includes(sid);
    return { name: off ? tr("途中の話として拾う") : tr("途中の話として拾わない"), attrs: `data-loose-switch="${esc(sid)}" data-loose-to="${off ? "show" : "hide"}"` };
  }

  document.addEventListener("click", async (e) => {
    const el = e.target instanceof Element ? e.target : null;
    const sw = el?.closest("[data-loose-switch]");
    if (sw) {
      const hide = sw.dataset.looseTo === "hide";
      act({ action: sw.dataset.looseTo, chat: sw.dataset.looseSwitch }, hide ? tr("この会話は読まず、聞きません") : tr("この会話も、途中で止まっていたら聞きます"));
      return;
    }
    const button = el?.closest("[data-loose-do]"), chat = button?.closest("[data-loose]").dataset.loose;
    const x = chat && data?.items.find((r) => r.chat === chat);
    if (!x) return;
    const action = button.dataset.looseDo;
    if (action === "later") act({ action, chat }, tr("3日後にまた聞きます"));
    else if (action === "drop") act({ action, chat }, tr("この会話のことは、もう聞きません"));
    else if (action === "open") {
      await act({ action, chat });
      location.hash = "#/chat";
      await chatOpen(chat);
    } else if (action === "task") {
      const task = await addTask({ title: x.what, project: x.project, next_action: x.next, note: tr("[画面] 途中の話からタスクにした（会話「{0}」）。止まっている所: {1}", { 0: x.title, 1: x.stopped }) });
      if (task) act({ action, chat, task });
    }
  });
  return { panel, menuItem };
})();
