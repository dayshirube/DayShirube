/* DayShirube phone — cards the PC chat opens in a panel, drawn inside the reply here:
 * delegate (ask another AI), taskreview (pick changes), decisions (how it was decided), dayplan (what if a block runs over),
 * map, guide (steps on the PC screen) and packrelease (PC only).
 * Parsing and scheduling are the PC's own code (js/features/chat-delegate-card.js, chat-review.js, chat-schedule.js, chat-map.js),
 * loaded when the first such card appears. Every field comes from a model: treat it as untrusted text. */
"use strict";

// Names those files expect from the PC's base.js
const pd = (s) => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
const fmtHM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const splitKind = (title) => { const m = String(title || "").match(/^(🎯|🗓|💬|📝)\s*/u); return m ? [m[1], title.slice(m[0].length)] : ["", title || ""]; };
const personalEntries = (day) => D?.personal_schedule?.[iso(day)] || [];
// Events of the connected calendars, as in js/core/base.js: chat-schedule.js keeps them free, and nothing is tried while they are unread
const calendarPending = (day) => { const c = D?.capacity?.external; return !!(c && (c.pending || day < c.first || day >= c.stop || Date.now() / 1000 > c.at + 1020)); };
const calendarBusy = (day) => (D?.capacity?.external?.days?.[day] || []).map(([s, e]) => ({ s, e, kind: "meeting", title: tr("外部予定") }));
const calendarNotice = () => tr("外部予定は未確認です。カレンダーの更新後にもう一度お試しください。");

const mCards = (() => {
  const loads = new Map();
  function load(src) {
    if (!loads.has(src)) loads.set(src, new Promise((ok, fail) => {
      const css = src.endsWith(".css"), el = document.createElement(css ? "link" : "script");
      if (css) { el.rel = "stylesheet"; el.href = src; } else el.src = src;
      el.onload = ok;
      el.onerror = () => { loads.delete(src); el.remove(); fail(new Error(tr("カードを読み込めませんでした"))); };
      document.head.append(el);
    }));
    return loads.get(src);
  }
  const FILES = {
    delegate: ["js/features/chat-delegate-card.js"],
    taskreview: ["js/features/chat-delegate-card.js", "js/features/chat-review.js"],
    decisions: ["js/features/chat-review.js"],
    dayplan: ["js/features/chat-review.js", "js/features/chat-schedule.js"],
    map: ["chat-map.css", "js/features/chat-map.js"],
    guide: [], packrelease: [],
  };
  const head = (icon, title, note = "") => `<div class="m-card-head">${icon}<b>${esc(title)}</b>${note ? `<small>${esc(note)}</small>` : ""}</div>`;
  const text = (v) => (typeof v === "string" ? v.trim() : "");

  // What was already applied from a reply, so a card drawn again does not offer it twice
  const APPLIED = "m-card-applied";
  const applied = () => { try { return JSON.parse(localStorage.getItem(APPLIED)) || {}; } catch { return {}; } };
  function setApplied(key, value) {
    const all = Object.entries({ ...applied(), [key]: value }).slice(-200);
    try { localStorage.setItem(APPLIED, JSON.stringify(Object.fromEntries(all))); } catch {}
  }

  async function draft(message) {
    const box = $("#m-chat-in"); if (!box) return;
    const now = box.value.trim();
    if (now && now !== message && !await DSUI.confirm(tr("入力欄の文を置き換えますか？"), { body: message, ok: tr("置き換える") })) return;
    box.value = message;
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
    toast(tr("入力欄に入れました。確かめて送ってください"));
  }

  // ---- Ask another AI ----
  const agentLabel = (id) => (M.agents || []).find((a) => a.id === id)?.label || (id === "claude" ? "Claude Code" : id);
  async function sentRequests(sid) {
    const j = await api("api/chat?bot_requests=" + encodeURIComponent(sid));
    return Object.values(j.sessions || {}).flat();
  }
  function delegate(el, src) {
    const { agent, message } = chatDelegateParse(src);
    if (!message) return false;
    const sid = M.chat.sid, to = agent || (M.agents || []).find((a) => a.ok)?.id || "claude";
    const ok = !M.agents?.length || M.agents.some((a) => a.id === to && a.ok);
    el.innerHTML = head(IC.spark, tr("{0} に頼む（新しいチャット）", { 0: agentLabel(to) })) + `<div class="m-card-quote" dir="auto"></div>
      <textarea class="m-input" rows="6" maxlength="4000" aria-label="${esc(tr("依頼文"))}" hidden></textarea>
      <p class="m-card-note">${esc(ok ? tr("押すと同じフォルダで新しいチャットが動き、終わると結果がこの会話に届いて続きます。") : tr("{0} が見つからないため頼めません。", { 0: agentLabel(to) }))}</p>
      <div class="m-card-acts"><button type="button" class="m-btn" data-go>${tr("依頼する")}</button><button type="button" class="m-btn ghost" data-edit>${tr("直してから頼む")}</button></div>`;
    const quote = $(".m-card-quote", el), box = $("textarea", el), go = $("[data-go]", el), edit = $("[data-edit]", el);
    quote.textContent = message; box.value = message;
    const id = chatDelegateId(sid || "", to, message);
    const sent = () => { go.disabled = true; go.textContent = tr("依頼しました"); edit.hidden = true; box.hidden = true; quote.hidden = false; quote.textContent = box.value.trim() || message; };
    go.disabled = !ok || !sid;
    edit.disabled = !ok || !sid;
    edit.onclick = () => { quote.hidden = true; box.hidden = false; edit.hidden = true; box.focus(); };
    go.onclick = async () => {
      const words = box.value.trim();
      if (!words) { box.focus(); return; }
      go.disabled = true;
      try {
        // One card is one request, edited or not: pressing it again after a lost answer never starts a second chat
        await api("api/chat", { action: "delegate", session: sid, request: id, targets: [{ kind: "new-chat", id: to, message: words }], auto_resume: true });
        sent();
        toast(tr("{0} に頼みました", { 0: agentLabel(to) }));
      } catch (err) { go.disabled = false; toast(tr(err.message), { err: true }); }
    };
    if (sid && ok) sentRequests(sid).then((rows) => {
      const row = rows.find((r) => r.batch_id === id);
      if (!row) return;
      if (text(row.message)) box.value = row.message;
      sent();
    }, () => {});
  }

  // ---- Pick changes to tasks ----
  function taskreview(el, src) {
    const spec = chatReview.parse("taskreview", src);
    if (!spec) return false;
    const projects = mobileTaskProjects(), done = applied();
    const rows = spec.items.map((x) => {
      const task = x.action !== "add" ? taskById(x.id) : null, key = chatDelegateId(M.chat.sid || "", "review", JSON.stringify([src, x]));
      const was = done[key], from = String(task?.due || "").slice(0, 10);
      const meeting = chatReview.meetingInfo(x, task, spec.items);
      return { x, key, was, from, meeting, off: meeting.blocked || !!was || (x.action === "due" && (!task || from === x.due)),
        title: chatReview.change(x) || x.action === "meeting" ? x.id + " " + x.title : x.action === "due" ? `${x.id} ${task?.title || tr("タスクが見つかりません")}` : x.title };
    });
    el.innerHTML = head(IC.check, tr("選んで反映"), rows.length + tr("件")) + rows.map((r, i) => `<div class="m-card-row${r.was ? " done" : ""}" data-row="${i}">
        <label><input type="checkbox" ${r.off ? "disabled" : ""}><span><b dir="auto">${esc(r.title)}</b>
          <small>${chatReview.rowLabel(r.x)}${r.x.action === "due" ? ` · ${esc(r.from || "—")} → ${esc(r.x.due)}` : r.x.action === "add" ? " · " + esc(r.x.due || tr("期限なし")) : ""}</small>
          ${text(r.x.reason) ? `<small dir="auto">${esc(r.x.reason)}</small>` : ""}</span></label>
        ${r.meeting.html}
        ${r.x.action === "add" && !r.off ? `<select class="m-input" aria-label="${esc(tr("大枠"))}"><option value="">${esc(tr("大枠を選ぶ"))}</option>${projects.map((p) =>
          `<option value="${esc(p.id)}" ${p.id === r.x.project ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select><small data-match></small>` : ""}
        <output>${r.was ? esc(`${tr("反映済み")} ${r.was}`) : ""}</output></div>`).join("")
      + `<div class="m-card-acts"><button type="button" class="m-btn" data-go disabled>${tr("選んだ変更を反映")}</button></div>`;
    const go = $("[data-go]", el), at = (i) => $(`[data-row="${i}"]`, el);
    rows.forEach((r, i) => { r.el = at(i); r.pick = $("select", r.el); });
    const picked = () => rows.filter((r) => $("input", r.el).checked && !$("input", r.el).disabled);
    const check = () => {
      const conflict = chatReview.checkAdds(rows, mobileTaskProjects());
      const xs = picked();
      go.disabled = conflict || !xs.length || xs.some(r => r.x.action === "add" && !r.pick.value);
    };
    check();
    el.onchange = check;
    go.onclick = async () => {
      check();
      if (go.disabled || el.inert) return;
      const batch = picked();
      el.inert = true;
      let latest;
      for (const r of batch) {
        const out = $("output", r.el), { x } = r;
        try {
          const j = await apiOnce("/api/task", chatReview.reviewRequest(r, r.from));
          latest = j.data;
          setApplied(r.key, j.result.id);
          out.textContent = `${tr("反映済み")} ${j.result.id}`;
          r.el.classList.add("done");
          $("input", r.el).checked = false; $("input", r.el).disabled = true;
          $("select", r.el)?.remove();
          $("[data-match]", r.el)?.remove();
        } catch (err) { out.textContent = tr(err.message); break; }   // keep the rest unsent: the person decides
      }
      el.inert = false;
      if (latest) { D = latest; mcache.set("data", D); }
      check();
    };
  }

  // ---- How it was decided ----
  const KIND = { decision: "決定", proposal: "提案", withdrawn: "取り消し", pending: "要確認" };
  async function source(item, where) {
    const id = item.source, task = taskById(id);
    let content = "", button = "";
    if (task) {
      content = (task.log || []).filter((l) => String(l.date) === item.date).map((l) => l.note).join("\n");
      button = `<button type="button" class="m-doclink" data-task-open="${esc(id)}">${tr("タスクを開く")}</button>`;
    } else if (id.startsWith("memo:")) content = (await api("api/memo?id=" + encodeURIComponent(id.slice(5)))).text;
    else {
      const path = mdocLocal(id, chatCwd())?.path;
      if (path && /\.(md|markdown)$/i.test(path)) {
        content = (await api("api/md?path=" + encodeURIComponent(path))).text;
        button = `<button type="button" class="m-doclink" data-mdoc="${esc(path)}">${tr("原文を開く")}</button>`;
      }
    }
    const at = String(content || "").indexOf(item.quote), end = at + item.quote.length;
    where.innerHTML = (at < 0 ? `<p class="m-card-warn">${tr("原文で引用を確認できません")}</p>`
      : `<blockquote>${esc(content.slice(Math.max(0, at - 120), at))}<mark>${esc(item.quote)}</mark>${esc(content.slice(end, end + 120))}</blockquote>`) + button;
  }
  function decisions(el, src) {
    const spec = chatReview.parse("decisions", src);
    if (!spec) return false;
    const rows = [...spec.items].sort((a, b) => a.date.localeCompare(b.date));
    el.innerHTML = head(IC.clock, tr("決定の経緯"), rows.length + tr("件")) + rows.map((x) => {
      const kind = Object.hasOwn(KIND, x.kind) ? x.kind : "pending";
      return `<details class="m-card-source"><summary><small><time>${esc(x.date)}</time> · <span class="k-${kind}">${tr(KIND[kind])}</span></small><b dir="auto">${esc(x.title)}</b></summary><div></div></details>`;
    }).join("");
    el.querySelectorAll("details").forEach((d, i) => { d.ontoggle = async () => {
      if (!d.open || d.dataset.read) return;
      d.dataset.read = "1";
      const box = $("div", d);
      box.innerHTML = loadingShape("lines");
      try { await source(rows[i], box); }
      catch { delete d.dataset.read; box.innerHTML = `<p class="m-card-warn">${tr("原文で引用を確認できません")}</p>`; }
    }; });
  }

  // ---- What if a block runs over: a trial only. Changing the day is asked of the AI ----
  function dayplan(el, src) {
    const spec = chatReview.parse("dayplan", src);
    if (!spec) return false;
    const day = spec.date, blocks = (D?.daily?.[day]?.blocks || []).filter((b) => b.start && b.end).map((b) => ({ ...b }));
    const name = (b) => planTitle(splitKind(b.title)[1]), live = (b) => !/不参加/.test(b.title);
    if (!blocks.some(live)) { el.innerHTML = head(IC.cal, tr("もしも時間割"), day) + `<p class="m-card-note">${tr("この日の時間割はありません")}</p>`; return; }
    const end = hm(prof().work_hours?.end || "17:30"), outside = chatSchedule.anchors(day, blocks);
    const locks = new Set(blocks.flatMap((b, i) => (chatSchedule.fixed(b) || hm(b.end) > end ? [i] : [])));
    let target = blocks.findIndex((b) => live(b) && b.start === spec.start), extra = [15, 30, 60].includes(spec.extra) ? spec.extra : 30;
    if (target < 0) target = blocks.findIndex(live);
    el.innerHTML = head(IC.cal, tr("もしも時間割"), day) + `<label class="m-card-field">${tr("延長する予定")}<select class="m-input">${blocks.map((b, i) =>
      (live(b) ? `<option value="${i}" ${i === target ? "selected" : ""}>${esc(`${b.start} ${name(b)}`)}</option>` : "")).join("")}</select></label>
      <div class="m-card-seg" role="group" aria-label="${esc(tr("延長する時間"))}">${[15, 30, 60].map((n) => `<button type="button" data-extra="${n}">${tr("{count}分", { count: n })}</button>`).join("")}</div>
      <div data-result aria-live="polite"></div>`;
    const paint = () => {
      const r = calendarPending(day) ? { error: calendarNotice() } : chatSchedule.simulate(blocks, target, extra, locks, outside, end, false), out = $("[data-result]", el);
      el.querySelectorAll("[data-extra]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.extra === extra)));
      if (r.error) { out.innerHTML = `<p class="m-card-warn">${esc(r.error)}</p>`; return; }
      const xs = r.changed.map((b) => ({ name: name(b), from: `${blocks[b.i].start}–${blocks[b.i].end}`, to: `${fmtHM(b.s)}–${fmtHM(b.e)}` }));
      out.innerHTML = xs.map((x) => `<div class="m-card-row"><b dir="auto">${esc(x.name)}</b><small>${esc(x.from)} → ${esc(x.to)}</small></div>`).join("")
        + `<div class="m-card-acts"><button type="button" class="m-btn" data-go>${tr("この変更を下書きに入れる")}</button></div>`;
      $("[data-go]", out).onclick = () => draft(tr("{0}の時間割を次のように変更してください。他の予定は維持してください。", { 0: day }) + "\n" + xs.map((x) => `${x.name}　${x.from} → ${x.to}`).join("\n"));
    };
    $("select", el).onchange = (e) => { target = +e.target.value; paint(); };
    el.querySelectorAll("[data-extra]").forEach((b) => { b.onclick = () => { extra = +b.dataset.extra; paint(); }; });
    paint();
  }

  function map(el, src) {
    try { cmapParse(src); } catch { return false; }
    el.innerHTML = cmapHtml(src);
    cmapDraw($(".cmap-box", el));
  }

  // The lights of a guide only work on the PC screen, so the steps are words here
  function guide(el, src) {
    let spec;
    try { spec = JSON.parse(src); } catch { return false; }
    const steps = (Array.isArray(spec?.steps) ? spec.steps : []).map((s) => text(s?.say)).filter(Boolean).slice(0, 30);
    if (!steps.length) return false;
    el.innerHTML = head(IC.play, text(spec.title) || tr("PC の画面での手順")) + `<ol class="m-card-steps">${steps.map((s) => `<li dir="auto">${esc(s)}</li>`).join("")}</ol>
      <p class="m-card-note">${tr("PC でこの会話を開くと、押す場所を光らせて案内します。")}</p>`;
  }
  function packrelease(el) {
    el.innerHTML = head(IC.check, tr("同梱パックの公開判断")) + `<p class="m-card-note">${tr("検査結果の確認と判断は、PC でこの会話を開いて行います。")}</p>`;
  }

  const DRAW = { delegate, taskreview, decisions, dayplan, map, guide, packrelease };
  // The reply is built as text and inserted later, so each card draws itself once it is on the page
  customElements.define("m-chat-card", class extends HTMLElement {
    async connectedCallback() {
      if (this.drawn) return;
      this.drawn = true;
      const { kind, body: src } = this.dataset;
      const plain = () => { const pre = document.createElement("pre"); pre.textContent = src; this.replaceChildren(pre); };
      if (!Object.hasOwn(DRAW, kind)) { plain(); return; }
      try {
        if (FILES[kind].length) this.innerHTML = loadingShape("lines");
        for (const file of FILES[kind]) await load(file);
        if (this.isConnected && DRAW[kind](this, src) === false) plain();
      } catch (err) {
        plain();
        const note = document.createElement("p"); note.className = "m-card-warn"; note.textContent = tr(err.message);
        this.append(note);
      }
    }
  });

  /** From mchatHtml: code blocks -> cards. While the reply is still arriving, one line says it is coming. */
  function decorate(root, done) {
    for (const code of root.querySelectorAll("pre > code")) {
      const kind = (code.className.match(/language-([\w-]+)/) || [])[1];
      if (!Object.hasOwn(DRAW, kind || "") || code.closest("blockquote")) continue;
      const card = document.createElement(done ? "m-chat-card" : "div");
      card.className = "m-card";
      if (done) { card.dataset.kind = kind; card.dataset.body = code.textContent.replace(/\n$/, ""); }
      else card.innerHTML = `<span class="m-cw-wait">${esc(tr("返事が終わったら表示します"))}</span>`;
      code.parentElement.replaceWith(card);
    }
  }
  return { decorate };
})();
