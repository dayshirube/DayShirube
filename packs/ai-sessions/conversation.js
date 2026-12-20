/* 通常のチャットの一窓を開き、判断待ちの該当する往復に結び付ける。 */
(() => {
const { t: tr, esc } = DSUI;   // 訳・エスケープ・知らせは部品（DSUI）を通す。ほかのファイルが使うものだけ window に出す

function sessionConversation(desk, review, patch, refresh) {
  let current = null, restored = false;
  const visible = () => route() === "ai-sessions";
  const storageKey = name => "ai-sessions:" + D.root + ":" + name;
  function read(name) { try { return sessionStorage.getItem(storageKey(name)) || ""; } catch { return ""; } }
  function save(name, value) {
    try {
      if (value) sessionStorage.setItem(storageKey(name), value);
      else sessionStorage.removeItem(storageKey(name));
    } catch {}
  }
  const draftKey = t => "draft:" + (t.sid || t.job || "new");
  const active = t => t === current && visible();
  const running = t => t.pane && chatRuns().find(r => r.msgs === t.pane.msgs);
  const reading = sid => !!sid && current?.pane?.cur === sid && visible() && !document.hidden;

  function remember(t) {
    if (!active(t)) return;
    const saved = JSON.stringify({sid:t.sid, job:t.job, agent:t.pane?.agent || t.agent, project:t.pane?.proj ?? t.project});
    if (read("open") !== saved) save("open", saved);
  }
  function capture(t) {
    const p = t.pane;
    if (!p || !active(t)) return;
    const old = draftKey(t);
    if (p.cur) t.sid = p.cur;
    const run = running(t);
    if (run?.job && !run.job.startsWith("pending:")) t.job = run.job;
    if (t.sid && !run && !t.sending) t.job = "";
    if (old !== draftKey(t)) save(old, "");
    if (read(draftKey(t)) !== p.draft) save(draftKey(t), p.draft);
    remember(t);
  }

  function shell(actions) {
    const t = current;
    if (!t) return "";
    const ready = t.pane && !t.loading && !t.failed;
    if (ready) watchChatBotRequests();
    return `<section class="sd-conversation" data-sc-panel aria-label="${tr("チャット")}">
      <div class="sc-bar"><button type="button" class="btn sm" data-sc-close></button>
        <div data-sc-brief></div><span data-sc-task></span><span data-sc-confirm></span>
        ${ready ? sessionIconBtn("data-sc-full", "通常のサイズで開く", "チャットの画面で大きく開きます", I.expand, " sm") : ""}
        ${actions}</div>
      <div data-sc-warn role="status"></div>
      <div data-compact-chat>${ready ? chatPaneHtml(CH.panes.indexOf(t.pane), true) : !t.failed ? DSUI.loading("doc") : `<div class="sc-loading" role="status">${esc(t.failed) + ` <button type="button" class="btn sm" data-sc-retry>${tr("もう一度読み込む")}</button>`}</div>`}</div>
      <div data-sc-error role="alert"></div></section>`;
  }

  function receive(t, data) {
    if (Object.hasOwn(data, "turn")) {
      t.ticket = data.turn?.job && data.turn.job === t.ticket?.job ? {...t.ticket, ...data.turn} : data.turn;
      t.chatOptions = !!data.chat_options;
    } else if (review.head()?.session === t.sid && review.head().can_reply != null) t.ticket = review.head();
    if (t.ticket?.purpose) t.purpose = t.ticket.purpose;
  }

  // 既存のチャットの履歴がまだ短いときは、判断待ちに届いたその一往復を補う。
  function withReceipt(history, item) {
    if (!item?.request || item.can_reply === false) return history;
    const last = history.findLastIndex(m => m.role === "user");
    if (last >= 0 && history[last].text === item.request && history.slice(last + 1).some(m => ["assistant","error"].includes(m.role) && m.text)) return history;
    const result = {role:item.outcome === "failed" ? "error" : "assistant", text:item.result || ""};
    if (last >= 0 && history[last].text === item.request) return [...history, result];
    return [...history, {role:"user", text:item.request}, result];
  }

  async function submit(t, body) {
    capture(t);
    if (!active(t) || body.session !== (t.sid || undefined)) return api("/api/chat", body);
    t.sending = true;
    t.version++;
    try {
      if (t.sid && !t.ticket) {
        const status = await apiGet("/api/ai-sessions?conversation=" + encodeURIComponent(t.sid)).catch(() => ({}));
        if (status.turn && status.turn.job !== t.observed) throw Error(tr("新しい返事が届きました。内容を確認してから送ってください。"));
        receive(t, status);
      }
      const ticket = t.ticket;
      let response;
      if (ticket?.job && t.chatOptions) {
        const sent = await review.submit(ticket, "reply", body.message, true, body);
        response = {job:sent.reply_job};
      } else {
        response = await api("/api/chat", body);
        // 更新を待っている旧サーバーでも、添付・モデル・許可は通常の送信先にそのまま渡す。
        if (ticket?.job) {
          try { await review.submit(ticket, "seen", "", true); }
          catch (ex) { if (active(t)) t.error = ex.message; }
        }
      }
      t.ticket = null;
      t.job = response.job;
      t.observed = response.job;
      remember(t);
      return response;
    } finally { t.sending = false; t.version++; refresh(); }
  }

  async function load(t) {
    const version = ++t.version;
    const selected = () => active(t) && t.version === version;
    t.loading = true; t.failed = "";
    render(false);
    try {
      if (CH.fetching) await CH.fetching;
      await loadChat(true);
      if (!selected()) return;
      let run = CH.runs[t.job] || runOfSid(t.sid);
      if (!t.sid && !t.job && !chatAnyOk()) throw Error(tr("チャットで動かせる AI の CLI が見つかりません。"));
      if (t.job && !t.sid && !run) {
        const status = await apiGet("/api/chat?job=" + encodeURIComponent(t.job));
        if (!selected()) return;
        if (!status.session) throw Error(tr("会話の接続を確認できませんでした。"));
        t.sid = status.session;
      }
      t.sid ||= run?.sid || "";
      let history = [];
      if (t.sid) {
        const sid = encodeURIComponent(t.sid);
        const [log, status] = await Promise.all([
          run ? Promise.resolve(null) : apiGet("/api/chat?session=" + sid),
          apiGet("/api/ai-sessions?conversation=" + sid).catch(() => ({}))
        ]);
        if (!selected()) return;
        receive(t, status);
        history = withReceipt(log?.history || [], t.ticket || (!log?.history?.length && t.seed));
        run = runOfSid(t.sid) || run;
      }
      const index = t.sid ? CH.panes.findIndex(p => p.cur === t.sid) : -1;
      const previous = CH.panes[CH.ap];
      if (VOICE.on && VOICE.p === previous) voiceHalt();
      chatStash(previous);
      if (index >= 0) chatActivate(index);
      else {
        CH.panes[CH.ap] = chatPane({cur:t.sid || null, proj:t.project, agent:t.agent,
          draftSlot:storageKey("new"), ...(t.sid ? chatSetOf(t.sid) : {})});
        chatUnstash(CH.panes[CH.ap]);
      }
      const p = t.pane = CH.panes[CH.ap];
      p.msgs = run?.msgs || history;
      t.observed = run?.job || t.ticket?.job || "";
      const draft = read(draftKey(t));
      if (draft) p.draft = draft;
      p.submitChat = body => submit(t, body);
      t.purpose ||= p.msgs.find(m => m.role === "user" && m.text)?.text || "";
      if (t.sid && CH.unread.delete(t.sid)) chatSaveUnread();
      chatSavePanes();
    } catch (ex) { if (selected()) t.failed = ex.message; }
    finally {
      if (selected()) {
        t.loading = false;
        render(false);
        if (t.pane) { chatScroll(CH.panes.indexOf(t.pane)); chatTa()?.focus({preventScroll:true}); }
        refresh();
      }
    }
  }

  function detach() {
    if (!current?.pane) return;
    const p = current.pane;
    if (VOICE.on && VOICE.p === p) voiceHalt();
    delete p.submitChat;
    chatStash(p);
  }
  function open(sid, seed, saved = {}) {
    if (current) capture(current);
    detach();
    const agent = desk.sessions.get(sid)?.agent || saved.agent || desk.agent || CH.agent;
    const project = saved.project ?? CH.proj;
    const t = current = {sid:sid || "", job:saved.job || "", agent, project:chatFolders().some(f => f.pid === project) ? project : "",
      ticket:seed?.can_reply != null ? seed : null, seed, purpose:seed?.purpose || "", pane:null,
      loading:true, failed:"", error:"", sending:false, version:0, observed:"", chatOptions:false};
    remember(t);
    load(t);
  }
  function restore() {
    if (restored || !visible()) return;
    restored = true;
    let s;
    try { s = JSON.parse(read("open") || "null"); } catch {}
    if (s) open(s.sid, null, s);
  }
  function leave() { detach(); current = null; restored = false; }

  function query(params) {
    if (!current?.sid) return null;
    params.set("conversation", current.sid);
    if (current.ticket) params.set("turn", current.ticket.job);
    return {t:current, version:current.version, sid:current.sid};
  }
  function sync(data, token) {
    if (!token || !active(token.t) || token.version !== current.version || token.sid !== current.sid || current.sending) return;
    const before = current.ticket?.job;
    receive(current, data);
    const arrived = current.ticket?.job;
    if (arrived && arrived !== before && arrived !== current.observed && !running(current) && !current.loading && !current.failed) {
      load(current);
      return;
    }
    const live = desk.runs.find(r => r.id === current.sid);
    if (live && !running(current) && !current.loading && !current.failed && current.observed !== live.job) {
      current.observed = live.job;
      load(current);
    }
  }
  function paint() {
    const t = current, host = $("[data-sc-panel]");
    const queue = $(".session-desk .sd-queue");
    if (queue) queue.hidden = !!t;
    if (!host || !t) return;
    capture(t);
    const p = t.pane;
    t.purpose ||= p?.msgs.find(m => m.role === "user" && m.text)?.text || "";
    patch("[data-sc-close]", I.left + esc(tr("判断待ちに戻る")) + ` <small>${review.count()}</small>`);
    patch("[data-sc-brief]", t.purpose ? `<details data-detail-key="sc-purpose"><summary><b>${tr("最初の依頼")}</b></summary><p>${esc(t.purpose)}</p></details>` : "");
    const canConfirm = p && t.ticket?.job && !t.loading && !t.sending && !running(t);
    // もうやらなくていい会話は、返事を確認済みにして、今動いている分も判断待ちに出さない。
    const canEnd = t.sid && !t.loading && !t.sending;
    patch("[data-sc-confirm]", (canEnd ? sessionIconBtn("data-sc-end", "この会話は終わり", SESSION_END_TIP, I.archive, " sm") : "")
      + (canConfirm ? sessionIconBtn("data-sc-seen", "確認して次へ", "次の返事を開きます", I.check, " sm") : ""));
    patch("[data-sc-error]", esc(t.error));
    patch("[data-sc-task]", t.sid && desk.sessions.has(t.sid) ? taskPick(desk.sessions.get(t.sid).task) : "");
    // 送る前に、枠の空きと、同じフォルダで別の AI が書き換え中でないかを見せる。
    const others = p && !running(t) ? sessionSameFolder(desk, chatCwd(p), t.sid) : [];
    const full = reservable(t);
    patch("[data-sc-warn]", (full ? `<p class="sc-warn sc-full">${I.clock || ""}${esc(tr("{agent}の実行枠は埋まっています。送ると予約され、空いたら自動で始まります。", { agent: full.label }))}</p>` : "") + (others.length ? `<p class="sc-warn">${I.alert || ""}${esc(tr("同じフォルダで「{title}」が実行中です。同じファイルを同時に書き換えないよう、頼む範囲を分けてください。",
      { title: desk.sessions.get(others[0].id)?.title || others[0].title || tr("名前のない会話") }))}${others.length > 1 ? esc(tr("（ほか{count}件）", { count: others.length - 1 })) : ""}</p>` : ""));
  }
  // 枠が埋まっている AI に送るときは、チャットの送信の代わりに予約する。返事の途中・引き継ぎ・添付の送信中は通常の送信に任せる。
  function reservable(t) {
    const p = t?.pane;
    if (!p || !active(t) || CH.panes[CH.ap] !== p || t.loading || t.sending || running(t) || chatNextAgent(p) || attachBusy(p.files)) return null;
    const agent = chatAgentId();
    const limit = desk.limits[agent] ?? desk.limit;
    if (!limit || desk.runs.filter(r => r.agent === agent).length < limit) return null;
    return {agent, label: chatAgent(agent).label || agent};
  }
  async function reserve(t) {
    const full = reservable(t), p = t.pane, ta = $("[data-compact-chat] .chat-input");
    const text = ((ta?.value ?? p.draft ?? "") + attachNote(p.files)).trim();
    if (!full || (!text && !p.imgs?.length)) return false;
    const sess = chatSess(p.cur), agent = full.agent;
    const model = chatAgent(agent).models.some(([id]) => id === p.model) ? p.model : "";
    const effort = (chatAgent(agent).efforts || []).some(([id]) => id && id === p.effort) ? p.effort : "";
    const chat = {message:text, session:p.cur || undefined, project:p.cur ? undefined : p.proj, model:model || undefined,
      effort:effort || undefined, mode:p.mode, agent:p.cur ? undefined : agent, active_session:sess?.active_session || sess?.id,
      images:p.imgs?.length ? p.imgs.map(x => ({media_type:x.media_type, data:x.data})) : undefined};
    t.sending = true; paint();
    try {
      const res = await api("/api/ai-sessions/queue", {action:"add", agent, cwd:chatCwd(p), title:sess?.title || text.slice(0, 60), chat});
      desk.queue = res.queue;
      Object.assign(p, {draft:"", imgs:[], files:[]});
      if (ta) ta.value = "";
      chatStash(p);
      save(draftKey(t), "");
      DSUI.toast(tr(res.job ? "枠が空いたので始めました" : "予約しました。枠が空いたら自動で始めます"));
      t.sending = false;
      close();
      refresh();
    } catch (ex) { t.sending = false; t.error = ex.message; paint(); }
    return true;
  }
  // 通常の送信（ボタン・Enter）より先に受け取り、予約するときだけ止める。
  function intercept(e) {
    const t = current;
    if (!t || !reservable(t) || !e.target.closest?.("[data-sc-panel] [data-compact-chat]")) return;
    e.preventDefault(); e.stopImmediatePropagation();
    reserve(t);
  }
  document.addEventListener("click", e => { if (e.target.closest?.("[data-chat-send]")) intercept(e); }, true);
  document.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && e.target.classList?.contains("chat-input")) intercept(e);
  }, true);

  // この会話をどのタスクの仕事として扱うか。一覧のタスク別の絞り込みに使う。
  function taskPick(id) {
    const task = BY_ID[id];
    const groups = new Map();
    for (const x of TASKS.filter(x => isActive(x) || x.id === id)) {
      const name = x.project.short || x.project.name;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push({attrs:`data-sc-task-opt="${esc(x.id)}"`, name:x.id, note:x.title, on:x.id === id});
    }
    return pickHtml({icon:"target", label:task ? task.id : tr("タスクなし"), down:true, cls:"sc-taskpick", title:tr("この会話のタスクを選ぶ"),
      groups:[{items:[{attrs:`data-sc-task-opt=""`, name:tr("タスクなし"), on:!task}]}, ...[...groups].map(([h, items]) => ({h, items}))]});
  }
  async function linkTask(t, task) {
    try {
      const saved = await api("/api/ai-sessions/task", {session:t.sid, task});
      const row = desk.sessions.get(t.sid);
      if (row) desk.sessions.set(t.sid, {...row, task:saved.task});
      t.error = "";
    } catch (ex) { t.error = ex.message; }
    render(false);
  }

  function close() {
    if (current) capture(current);
    leave(); restored = true; save("open", "");
    render(false);
    $("#sq-label")?.focus({preventScroll:true});
  }
  function click(b) {
    if (b.hasAttribute("data-sd-new") || (b.hasAttribute("data-sd-open") && !b.hasAttribute("data-sd-split"))) {
      const sid = b.dataset.sdOpen;
      open(sid, sid && review.head()?.session === sid ? review.head() : null);
      $("[data-sc-panel]")?.scrollIntoView({block:"nearest"});
      return true;
    }
    const t = current;
    if (!t || !b.closest("[data-sc-panel]")) return false;
    if (b.hasAttribute("data-sc-close")) close();
    else if (b.hasAttribute("data-sc-task-opt") && t.sid) linkTask(t, b.dataset.scTaskOpt);
    else if (b.hasAttribute("data-sc-retry")) load(t);
    else if (b.hasAttribute("data-sc-full")) {
      capture(t);
      if (t.pane && !t.pane.cur) { delete t.pane.draftSlot; chatStash(t.pane); }
      location.hash = "#/chat";
    }
    else if (b.hasAttribute("data-sc-seen") && t.ticket && !t.sending) {
      t.sending = true; t.version++; paint();
      review.submit(t.ticket, "seen", "", true).then(() => { if (active(t)) close(); })
        .catch(ex => { t.error = ex.message; }).finally(() => { t.sending = false; paint(); refresh(); });
    } else if (b.hasAttribute("data-sc-end") && t.sid && !t.sending) {
      t.sending = true; t.version++; paint();
      review.submit({session: t.sid}, "close").then(() => { t.ticket = null; if (active(t)) close(); })
        .catch(ex => { t.error = ex.message; }).finally(() => { t.sending = false; paint(); refresh(); });
    } else return false;
    return true;
  }
  document.addEventListener("input", e => {
    if (current?.pane && e.target.matches("[data-compact-chat] .chat-input")) capture(current);
  });
  return {shell, paint, restore, leave, click, query, sync, reading, session: () => current?.sid};
}

Object.assign(window, { sessionConversation });
})();
