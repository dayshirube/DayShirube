/* AI管制塔。状態はチャットと共有し、一覧の表示中だけ実行状況を取得する。 */
(() => {
  "use strict";
  const { t: tr, esc } = DSUI;   // 訳・エスケープ・知らせは部品（DSUI）から
  const routeId = "ai-sessions";
  const groups = {
    approval: ["承認待ち", I.shield], unread: ["未読の返事", I.mail], running: ["実行中", I.play],
    external: ["別の画面で開いている会話", I.expand], history: ["最近の会話", I.log],
  };
  const desk = { sessions: new Map(), runs: [], queue: [], agents: {}, cursor: null, limit: null, limits: {}, synced: 0, catalogAt: 0,
    filter: "all", agent: "", task: "", query: "", historyLimit: 12, error: "", notice: "", timer: null, request: null };
  const icon = '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16m3-11h6m-6 5h4"/>';
  const visible = () => route() === routeId && !document.hidden;
  const agentName = (id) => desk.agents[id] || (CH.agents || []).find((a) => a.id === id)?.label || id;
  const review = sessionReviewDesk(desk, patch, agentName);
  const conversation = sessionConversation(desk, review, patch, () => refresh(true));

  function sessionRows() {
    const rows = new Map(desk.sessions);
    for (const run of desk.runs) {
      const key = run.id || run.job;
      const session = rows.get(key) || {};
      rows.set(key, { ...session, ...run, title: session.title || run.title, run });
    }
    return [...rows.values()].map((s) => {
      const group = s.run ? (s.run.approvals ? "approval" : "running")
        : CH.unread.has(s.id) ? "unread" : s.running ? "external" : "history";
      return { ...s, group, agent: s.agent || "claude", folder: s.cwd ? chatGroupOf(s.cwd).label : "",
        title: s.title || tr("名前のない会話"), time: Date.parse(s.run?.started || s.updated) || 0 };
    });
  }

  function view() {
    const actions = `<div class="sd-head-actions">
      <button type="button" class="btn sm" data-sd-active aria-controls="sd-session-list" hidden>${I.play}<span></span></button>
      <button type="button" class="btn sm primary" data-sd-new>${I.plus}<span>${tr("新しい依頼")}</span></button>
    </div>`;
    const thread = conversation.shell(actions);
    return `<section class="session-desk">
      ${thread}
      ${review.shell(thread ? "" : actions)}
      <div class="sd-metrics" data-sd-metrics role="group" aria-label="${tr("状態で絞り込む")}"></div>
      <div class="sd-layout"><section class="sd-list" id="sd-session-list">
        <div class="sd-tools"><h2 tabindex="-1" data-sd-list-heading>${tr("会話の一覧")}</h2><span data-sd-taskpick></span><input type="search" data-sd-search aria-label="${tr("会話名・フォルダ・AIで検索")}" placeholder="${tr("会話名・フォルダ・AIで検索")}" value="${esc(desk.query)}"></div>
        <div data-sd-rows></div></section>
        <aside class="sd-aside"><h2>${tr("AIごとの実行枠")}</h2><div data-sd-agents></div><div data-sd-queued></div>
          <div class="sd-sync"><small data-sd-sync role="status"></small><button type="button" class="icon-btn sm" data-sd-refresh aria-label="${tr("一覧を更新")}" title="${tr("一覧を更新")}">${I.refresh}</button></div>
        </aside></div></section>`;
  }

  // 自動更新は変更のある領域に限定する。検索欄や、キーボードで選んでいる行を保つ。
  function patch(selector, html) {
    const el = $(selector);
    if (!el || el._sdHtml === html) return;
    const focus = el.contains(document.activeElement) && document.activeElement.closest("[data-sd-key]")?.dataset.sdKey;
    el._sdHtml = html;
    el.innerHTML = html;
    if (focus) el.querySelector(`[data-sd-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }

  function metrics(rows) {
    return ["approval", "unread", "running", "all"].map((key) => {
      const [label, symbol] = groups[key] || ["すべての会話", I.list];
      const count = key === "all" ? rows.length : rows.filter((s) => s.group === key).length;
      return `<button type="button" class="sd-metric sd-${key}" data-sd-filter="${key}" data-sd-key="filter-${key}" aria-pressed="${desk.filter === key}">
        <span>${symbol}${tr(label)}</span><strong>${desk.synced ? count : "—"}</strong></button>`;
    }).join("");
  }

  function capacities(rows) {
    const ids = new Set([...Object.keys(desk.agents), ...rows.map((s) => s.agent)]);
    if (!ids.size) return `<p class="sd-empty">${desk.synced ? tr("利用できるAIはありません") : "—"}</p>`;
    return [...ids].map((id) => {
      const installed = Object.hasOwn(desk.agents, id);
      const busy = desk.runs.filter((r) => r.agent === id).length;
      const limit = desk.limits[id] ?? desk.limit;
      let label = tr("履歴のみ");
      if (installed || busy) label = limit ? tr("{used} / {limit} 枠使用中", { used: busy, limit }) : tr("実行中 {count}件", { count: busy });
      return `<button type="button" class="sd-agent" data-sd-agent="${esc(id)}" data-sd-key="agent-${esc(id)}" aria-pressed="${desk.agent === id}" title="${esc(tr("{agent}の会話で絞り込む", { agent: agentName(id) }))}">
        <span><b>${esc(agentName(id))}</b><small>${esc(label)}</small></span>
        ${limit && (installed || busy) ? `<span class="sd-slots" aria-hidden="true">${Array.from({ length: limit }, (_, i) => `<i class="${i < busy ? "used" : ""}"></i>`).join("")}</span>` : ""}</button>`;
    }).join("");
  }

  // 枠が空くのを待っている依頼。古い順に自動で始まる。
  function queued() {
    if (!desk.queue.length) return "";
    return `<h3 class="sd-queued-h">${tr("予約")}<small>${desk.queue.length}</small></h3><ol class="sd-queued">${desk.queue.map((q) => {
      const folder = q.cwd ? chatGroupOf(q.cwd).label : "";
      return `<li${q.error ? ' class="error"' : ""}><span><b>${esc(q.title || tr("名前のない会話"))}</b>
        <small>${esc([agentName(q.agent), folder].filter(Boolean).join(" · "))}</small>${q.error ? `<small role="alert">${esc(q.error)}</small>` : ""}</span>
        ${q.error ? `<button type="button" class="btn sm" data-sd-queue="retry" data-id="${q.id}" data-sd-key="retry-${q.id}">${tr("再試行")}</button>` : ""}
        <button type="button" class="icon-btn sm" data-sd-queue="cancel" data-id="${q.id}" data-sd-key="cancel-${q.id}" aria-label="${esc(tr("「{title}」の予約を取り消す", { title: q.title || "" }))}" title="${tr("予約を取り消す")}">${I.x}</button></li>`;
    }).join("")}</ol>`;
  }

  function rowHtml(s) {
    const parent = desk.sessions.get(s.parent);
    const meta = [agentName(s.agent), s.model, s.folder].filter(Boolean).map(esc).join(" · ");
    const task = s.task && BY_ID[s.task];
    const taskChip = task ? `<button type="button" class="task-id" data-task="${esc(s.task)}" data-sd-key="task-${esc(s.id)}" title="${esc(task.title)}">${esc(s.task)}</button>` : "";
    const shared = s.run ? sessionSameFolder(desk, s.cwd, s.id).length : 0;
    const flags = (s.run?.stalled ? `<span class="sd-flag sd-stalled">${esc(tr("{min}分動きなし", { min: Math.floor(s.run.stalled / 60) }))}</span>` : "")
      + (shared ? `<span class="sd-flag sd-shared" title="${esc(tr("同じファイルを同時に書き換えると、片方の変更が失われることがあります"))}">${esc(tr("同じフォルダで{count}件実行中", { count: shared + 1 }))}</span>` : "");
    const progress = s.run && (CHAT_PHASE[s.run.phase] || CHAT_PHASE.think)({ pname: s.run.tool });
    const review = s.id && (s.group === "approval" ? "承認を確認" : s.group === "unread" ? "返事を読む" : "");
    const action = s.id ? `data-sd-open="${esc(s.id)}" data-sd-key="open-${esc(s.id)}"` : "disabled";
    const request = s.run?.request;
    const started = s.run && s.time ? new Date(s.time).toLocaleTimeString(DSUI.locale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
    return `<li class="sd-row sd-${s.group}">
      <div class="sd-info"><button type="button" class="sd-title" ${action}>${esc(s.title)}</button>
        <div class="sd-meta">${taskChip}${meta}${flags}${parent ? `<button type="button" data-sd-open="${esc(parent.id)}" data-sd-key="parent-${esc(s.id)}" title="${esc(parent.title)}">${I.corner}${esc(tr("依頼元の会話"))}</button>` : ""}</div>
        ${request ? `<p class="sd-request"><span>${tr("今回の依頼")}</span>${esc(request)}</p>` : ""}</div>
      <div class="sd-activity">${review ? `<button type="button" class="sd-review" data-sd-open="${esc(s.id)}" data-sd-key="review-${esc(s.id)}">${tr(review)}${I.right}</button>` : progress ? `<b>${esc(progress)}</b>` : ""}${started ? `<small>${esc(tr("開始 {time}", { time: started }))}</small>` : ""}${s.time ? `<small data-sd-time="${s.time}" data-elapsed="${!!s.run}"></small>` : ""}</div>
      ${s.id ? `<button type="button" class="icon-btn sm sd-split" data-sd-open="${esc(s.id)}" data-sd-split data-sd-key="split-${esc(s.id)}" aria-label="${esc(tr("「{title}」を別の窓に並べる", { title: s.title }))}" title="${tr("別の窓に並べる")}">${I.split}</button>` : ""}</li>`;
  }

  function list(rows, total) {
    if (!desk.synced) return desk.error ? `<p class="sd-empty">${tr("会話の一覧を取得できませんでした")}</p>` : DSUI.loading("list");
    const found = rows.filter((s) => desk.filter === "all" || (desk.filter === "active" ? s.run : s.group === desk.filter));
    if (!found.length) return DSUI.empty({ title: tr(desk.filter === "active" ? "進行中の会話はありません" : total ? "条件に合う会話はありません" : "まだ会話はありません"), icon: total ? "search" : "inbox" });
    return Object.entries(groups).map(([key, [label, symbol]]) => {
      const items = found.filter((s) => s.group === key);
      if (!items.length) return "";
      items.sort((a, b) => a.run ? a.time - b.time : b.time - a.time);
      const shown = key === "history" ? items.slice(0, desk.historyLimit) : items;
      return `<section class="sd-group sd-${key}"><h3>${symbol}${tr(label)}<small>${items.length}</small></h3>
        <ul>${shown.map(rowHtml).join("")}</ul>${shown.length < items.length ? `<button type="button" class="btn sm sd-more" data-sd-more data-sd-key="more">${tr("以前の会話をさらに表示")} (${items.length - shown.length})</button>` : ""}</section>`;
    }).join("");
  }

  function paintTimes() {
    const now = desk.error ? desk.synced : Date.now();
    for (const el of document.querySelectorAll("[data-sd-time]")) {
      const time = Number(el.dataset.sdTime);
      const value = el.dataset.elapsed === "true" ? chatElapsed(now - time) : agoText(time);
      if (el.textContent !== value) el.textContent = value;
    }
  }

  // ひも付いたタスクで絞り込む。一つの仕事に何件の AI が動いているかを見るため。
  function taskPick(rows) {
    const ids = [...new Set(rows.map((s) => s.task).filter((id) => BY_ID[id]))].sort();
    if (!ids.length && !desk.task) return "";
    const label = desk.task === "none" ? tr("タスクなし") : desk.task ? desk.task : tr("すべてのタスク");
    return pickHtml({ icon: "target", label, down: true, cls: "sd-taskpick", title: tr("タスクで絞り込む"), groups: [
      { items: [{ attrs: `data-sd-task-opt=""`, name: tr("すべてのタスク"), on: !desk.task }, { attrs: `data-sd-task-opt="none"`, name: tr("タスクなし"), on: desk.task === "none" }] },
      { h: tr("ひも付いたタスク"), items: ids.map((id) => ({ attrs: `data-sd-task-opt="${esc(id)}"`, name: id, note: BY_ID[id].title,
        on: desk.task === id })) }] });
  }

  function paint() {
    if (!visible()) return;
    const rows = sessionRows();
    review.paint();
    conversation.paint();
    const active = $("[data-sd-active]");
    active.hidden = !desk.runs.length && desk.filter !== "active";
    active.setAttribute("aria-pressed", String(desk.filter === "active"));
    active.querySelector("span").textContent = tr("進行中 {count}件", { count: desk.runs.length });
    $("[data-sd-list-heading]").textContent = tr(desk.filter === "active" ? "進行中の会話" : "会話の一覧");
    const target = Object.hasOwn(desk.agents, desk.agent) ? desk.agent : "";
    patch("[data-sd-new] span", esc(target ? tr("{agent}に新しい依頼", { agent: agentName(target) }) : tr("新しい依頼")));
    const query = desk.query.trim().toLocaleLowerCase();
    const filtered = rows.filter((s) => (!desk.agent || s.agent === desk.agent) &&
      (!desk.task || (desk.task === "none" ? !BY_ID[s.task] : s.task === desk.task)) &&
      (!query || [s.title, s.folder, s.cwd, agentName(s.agent), s.model, s.task, BY_ID[s.task]?.title].join(" ").toLocaleLowerCase().includes(query)));
    patch("[data-sd-metrics]", metrics(filtered));
    patch("[data-sd-agents]", capacities(rows));
    patch("[data-sd-queued]", queued());
    patch("[data-sd-taskpick]", taskPick(rows));
    patch("[data-sd-rows]", list(filtered, rows.length));
    const sync = $("[data-sd-sync]");
    if (sync) {
      const last = desk.synced && new Date(desk.synced).toLocaleTimeString(DSUI.locale(), { hour: "2-digit", minute: "2-digit" });
      const label = [desk.error || desk.notice, last ? tr("最終更新 {time}", { time: last }) : ""].filter(Boolean).join(" · ");
      if (sync.textContent !== label) sync.textContent = label;
      sync.classList.toggle("error", !!desk.error);
    }
    paintTimes();
  }

  // 既に走っているチャットの終了を待っている旧 serve でも、そのチャットを見渡せる。
  async function whileUpdating(controller, full) {
    const health = await apiGet("/api/health");
    if (!health.reload?.pending) return false;
    if (!CH.list || full || Date.now() - desk.catalogAt >= 30000) {
      if (CH.fetching) await CH.fetching;
      else await loadChat(true);
      if (!CH.list || !CH.restored) return false;
      desk.catalogAt = Date.now();
    }
    if (controller.signal.aborted) return true;
    desk.sessions = new Map(CH.list.map((s) => [s.id, s]));
    desk.agents = Object.fromEntries((CH.agents || []).filter((a) => a.ok).map((a) => [a.id, a.label]));
    desk.runs = chatRuns().map((r) => ({ job: r.job, id: r.sid, agent: r.agent || chatSess(r.sid)?.agent || "claude",
      title: chatSess(r.sid)?.title || r.title, cwd: chatSess(r.sid)?.cwd, started: r.started ? new Date(r.started).toISOString() : null,
      approvals: r.msgs.filter((m) => m.role === "approve" && m.job === r.job && m.answer === undefined).length, phase: r.phase, tool: r.pname }));
    desk.limit = null;
    desk.limits = {};
    desk.synced = Date.now();
    desk.notice = tr("サーバー切り替え待ち");
    desk.error = "";
    return true;
  }

  async function refresh(full = false) {
    if (!visible() || desk.request) return;
    const controller = new AbortController();
    desk.request = controller;
    try {
      const query = new URLSearchParams();
      const reviewRevision = review.query(query);
      const thread = conversation.query(query);
      if (full || Date.now() - desk.catalogAt >= 60000) query.set("catalog", "1");
      if (desk.cursor) query.set("after", desk.cursor);
      for (const run of desk.runs) query.append("watch", run.job);
      const response = await fetch("/api/ai-sessions?" + query, { headers: { "X-Focus": "1" }, cache: "no-store", signal: controller.signal });
      if (response.status === 404 && await whileUpdating(controller, full)) return;
      if (!response.ok) throw Error(response.status);
      const data = await response.json();
      if (!visible() || controller.signal.aborted) return;
      if (data.sessions) {
        desk.sessions = new Map(data.sessions.map((s) => [s.id, s]));
        desk.agents = data.agents;
        desk.catalogAt = Date.now();
      }
      for (const s of data.finished) {
        if (!s.id) continue;
        const saved = desk.sessions.get(s.id);
        desk.sessions.set(s.id, { ...s, ...saved, updated: new Date().toISOString() });
        if (!conversation.reading(s.id)) CH.unread.add(s.id);
      }
      if (data.finished.some((s) => s.id)) chatSaveUnread();
      // 子の会話の依頼元・引き継ぎ後のモデルは次の一覧で確定する。
      const previous = new Set(desk.runs.map((r) => r.id));
      if (!data.sessions && (data.finished.length || data.running.some((r) => r.id && !previous.has(r.id) && !desk.sessions.has(r.id)))) desk.catalogAt = 0;
      desk.runs = data.running;
      desk.queue = data.queue || [];
      desk.limit = data.limit;
      desk.limits = data.limits || {};
      desk.cursor = data.cursor;
      review.sync(data, reviewRevision);
      conversation.sync(data, thread);
      desk.synced = Date.now();
      desk.error = "";
      desk.notice = "";
    } catch (err) {
      if (!controller.signal.aborted) desk.error = tr("一覧を更新できませんでした");
    } finally {
      if (desk.request === controller) desk.request = null;
      paint();
    }
  }

  function watch() {
    if (!visible() || !SERVED) {
      clearInterval(desk.timer);
      desk.timer = null;
      desk.request?.abort();
      desk.request = null;
      if (route() !== routeId) { conversation.leave(); desk.cursor = null; desk.runs = []; }
      return;
    }
    conversation.restore();
    paint();
    if (desk.timer !== null) return;
    refresh(true);
    let ticks = 0;
    desk.timer = setInterval(() => {
      paintTimes();
      conversation.paint();
      if (++ticks % 3 === 0) refresh();
    }, 1000);
  }

  document.addEventListener("input", (event) => {
    if (!event.target.matches("[data-sd-search]")) return;
    desk.query = event.target.value;
    desk.historyLimit = 12;
    paint();
  });
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.(".session-desk button");
    if (!button) return;
    if (review.click(button)) return;
    if (conversation.click(button)) return;
    if (button.hasAttribute("data-sd-split")) {
      button.disabled = true;
      openChatSession(button.dataset.sdOpen, true, "", conversation.session())
        .catch((err) => DSUI.toast(err.message, { kind: "err" })).finally(() => { button.disabled = false; });
      return;
    }
    if (button.hasAttribute("data-sd-refresh")) { refresh(true); return; }
    if (button.hasAttribute("data-sd-active")) {
      desk.filter = desk.filter === "active" ? "all" : "active";
      if (desk.filter === "active") {
        desk.agent = desk.task = desk.query = "";
        $("[data-sd-search]").value = "";
      }
      desk.historyLimit = 12;
      paint();
      if (desk.filter === "active") {
        const heading = $("[data-sd-list-heading]");
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: "start" });
      }
      return;
    }
    if (button.hasAttribute("data-sd-queue")) {
      button.disabled = true;
      api("/api/ai-sessions/queue", { action: button.dataset.sdQueue, id: Number(button.dataset.id) })
        .then((res) => { desk.queue = res.queue; paint(); refresh(); })
        .catch((err) => { DSUI.toast(err.message, { kind: "err" }); button.disabled = false; });
      return;
    }
    if (button.hasAttribute("data-sd-filter")) desk.filter = button.dataset.sdFilter;
    if (button.hasAttribute("data-sd-task-opt")) {
      desk.task = button.dataset.sdTaskOpt;
      desk.historyLimit = 12;
      paint();
      return;
    }
    if (button.hasAttribute("data-sd-agent")) desk.agent = desk.agent === button.dataset.sdAgent ? "" : button.dataset.sdAgent;
    if (!button.matches("[data-sd-filter], [data-sd-agent], [data-sd-more]")) return;
    desk.historyLimit = button.hasAttribute("data-sd-more") ? desk.historyLimit + 30 : 12;
    paint();
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== "focus-chat-unread") return;
    try { CH.unread = new Set(JSON.parse(event.newValue || "[]")); } catch { return; }
    paint();
  });
  document.addEventListener("visibilitychange", watch);
  window.addEventListener("hashchange", () => { if (!visible()) watch(); });
  VIEW_AFTER[routeId] = watch;
  packView({ route: routeId, title: "AI管制塔", render: view, group: "ai", icon });
  // 普段のチャットで読んだ・続けて送った会話は、判断待ちから外す。管制塔の中の小窓は自分の流れで確認する。
  const readAt = new Map();
  window.addEventListener("bridge:chat-read", (event) => {
    const sid = event.detail?.sid;
    if (!sid || route() === routeId || Date.now() - (readAt.get(sid) || 0) < 3000) return;
    readAt.set(sid, Date.now());
    api("/api/ai-sessions/review", { action: "read", session: sid }).then(r => showCount(r.count)).catch(() => {});
  });
  // 判断待ちの件数。チャットを見ている間は1分ごとに数え直し、入口の印だけを書き換える。
  let pending = 0;
  function showCount(n) {
    if (!Number.isInteger(n) || n === pending) return;
    pending = n;
    for (const a of document.querySelectorAll("[data-sd-entry]")) a.outerHTML = entry(a.dataset.sdEntry === "rail");
  }
  const countNow = () => apiGet("/api/ai-sessions/count").then(r => showCount(r.count)).catch(() => {});
  setInterval(() => { if (!document.hidden && route() === "chat") countNow(); }, 60000);
  window.addEventListener("hashchange", () => { if (route() === "chat") countNow(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && route() === "chat") countNow(); });
  countNow();
  // 左の一覧から開く入口。矢印は付けず、判断待ちがあれば件数を右端（たたんだ一覧ではアイコンの角）に出す。
  function entry(compact) {
    const label = pending ? tr("AI管制塔（判断待ち {0}件）", { 0: pending }) : tr("AI管制塔");
    const badge = pending ? `<span class="sd-shortcut-n" aria-hidden="true">${pending}</span>` : "";
    return `<a class="${compact ? "icon-btn sd-rail-entry" : "sd-shortcut"}" data-sd-entry="${compact ? "rail" : "side"}" href="#/ai-sessions" title="${esc(label)}" aria-label="${esc(label)}"><svg viewBox="0 0 24 24">${icon}</svg>${compact ? "" : `<span>${esc(tr("AI管制塔"))}</span>`}${badge}</a>`;
  }
  packSlotAdd("chat.sidebar", entry);
})();
