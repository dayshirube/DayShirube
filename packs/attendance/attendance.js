/* 勤怠パックの画面（#/attendance）。「今日」（打刻・在席・場所・今日の流れ・今週）・「月の勤怠」・「休暇」。 */
"use strict";
(() => {
  const id = "attendance";
  const { t: tr, esc } = DSUI, { iso, parse: pd, addDays } = DSUI.date;   // 訳・日付・知らせ・確かめるは部品（DSUI）から
  const { A, STATUS, PICKS, PLACES, KINDS, LEAVE_STATUS, todayIso, nowHm, toMin, hmText, num, worked, status, isManual, dot, placeIcon, punchButtons } = AT;
  const TABS = { today: ["clock", "今日"], month: ["cal", "月の勤怠"], leave: ["moon", "休暇"] };
  const ICON = '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M9.5 2.5h5M19 5l1.5 1.5"/>';
  let tab = "today", placeOpen = false, ticker = null;

  // 今日の流れ（勤務・休憩・会議を1本の帯に）。勤務時間の前後を少し広げて見せる。
  function strip(day) {
    const wh = P.work_hours || { start: "09:00", end: "17:30" };
    const now = toMin(nowHm());
    const meetings = (typeof meetingsFor === "function" ? meetingsFor(TODAY) : []).filter((m) => !m.off);
    const points = [toMin(wh.start), toMin(wh.end), now, ...(day.in ? [toMin(day.in)] : []), ...(day.out ? [toMin(day.out)] : [])];
    const from = Math.max(0, Math.floor((Math.min(...points) - 60) / 60) * 60), to = Math.min(1440, Math.ceil((Math.max(...points) + 60) / 60) * 60);
    const pos = (m) => `${((Math.min(Math.max(m, from), to) - from) / (to - from) * 100).toFixed(2)}%`;
    const wid = (a, b) => `${((Math.min(b, to) - Math.max(a, from)) / (to - from) * 100).toFixed(2)}%`;
    const seg = (a, b, cls, title) => b > a ? `<span class="${cls}" style="left:${pos(a)};width:${wid(a, b)}" title="${esc(title)}"></span>` : "";
    let bars = seg(toMin(wh.start), toMin(wh.end), "at-s-plan", tr("勤務時間 {a}〜{b}", { a: wh.start, b: wh.end }));
    if (day.in) {
      const end = day.out ? toMin(day.out) : now;
      bars += seg(toMin(day.in), end >= toMin(day.in) ? end : 1440, "at-s-work", tr("勤務"));
      for (const b of day.breaks || []) bars += seg(toMin(b.start), b.end ? toMin(b.end) : now, "at-s-break", tr("休憩 {a}〜{b}", { a: b.start, b: b.end || "" }));
    }
    for (const m of meetings) bars += seg(m.s, m.e, "at-s-meet", "🗓 " + m.title);
    const hours = [];
    for (let h = from / 60; h <= to / 60; h += (to - from) / 60 > 12 ? 3 : 2) hours.push(`<span style="left:${pos(h * 60)}">${h}</span>`);
    return `<div class="at-strip" aria-hidden="true"><div class="at-strip-bar">${bars}<i class="at-now" style="left:${pos(now)}"></i></div><div class="at-strip-axis">${hours.join("")}</div></div>
      <div class="at-legend"><span><i class="at-s-work"></i>${tr("勤務")}</span><span><i class="at-s-break"></i>${tr("休憩")}</span><span><i class="at-s-meet"></i>${tr("会議")}</span><span><i class="at-s-plan"></i>${tr("勤務時間")}</span></div>`;
  }

  function punch() {
    const date = todayIso(), day = A.state.days[date] || {}, st = status(), w = worked(day, date);
    const p = A.state.presence || {}, manual = isManual();
    const leaves = AT.leaveOn(date);
    const chips = PICKS.map((k) => {
      const on = k === "auto" ? !manual : manual && p.status === k;
      const text = k === "auto" ? tr("自動") + (A.auto && !manual ? `：${tr(STATUS[A.auto].label)}` : "") : tr(STATUS[k].label);
      return `<button type="button" class="at-chip ${on ? "on" : ""}" data-at-status="${k}" aria-pressed="${on}">${k === "auto" ? I.refresh : dot(k)}${esc(text)}</button>`;
    }).join("");
    const place = day.place;
    const places = Object.entries(PLACES).map(([k, [n]]) => `<button type="button" class="at-chip ${place === k ? "on" : ""}" data-at-place="${k}" aria-pressed="${place === k}">${placeIcon(k)}${tr(n)}</button>`).join("");
    const needNote = placeOpen || ((place === "out" || place === "trip") && !day.placeNote);
    const d = new Date();
    return `<section class="panel at-punch at-tone-${STATUS[st].tone}">
      <div class="at-punch-top">
        <div class="at-presence">${dot(st)}<b>${tr(STATUS[st].label)}</b>${manual ? `<small>${tr("手動")}</small>` : ""}</div>
        <input class="at-note-input" data-at-note maxlength="80" value="${esc(p.note || "")}" placeholder="${esc(tr("ひと言（例: 15時まで資料作成）"))}" aria-label="${tr("状態のひと言")}">
      </div>
      <div class="at-clock"><div class="at-clock-now"><b data-at-clock>${nowHm()}</b><span>${esc(DSUI.date.mdw(d))}</span></div>
        <div class="at-clock-stats">
          <div><span>${tr("出勤")}</span><b>${esc(day.in || "—")}</b></div>
          <div><span>${tr("退勤")}</span><b>${esc(day.out || "—")}</b></div>
          <div><span>${tr("休憩")}</span><b data-at-live-rest>${day.in ? hmText(w.rest) : "—"}</b></div>
          <div class="is-main"><span>${tr("実働")}</span><b data-at-live-work>${day.in ? hmText(w.work) : "—"}</b></div>
        </div></div>
      ${leaves.length ? `<p class="at-today-leave">${I.moon}${leaves.map((x) => esc(`${tr(KINDS[x.kind])}（${tr(LEAVE_STATUS[x.status])}）`)).join("・")}</p>` : ""}
      <div class="at-punch-act">${punchButtons()}</div>
      ${strip(day)}
      <div class="at-pickers">
        <div class="at-pick-row"><span class="at-pick-cap">${tr("状態")}</span><div class="at-chips">${chips}</div></div>
        <div class="at-pick-row"><span class="at-pick-cap">${tr("場所")}</span><div class="at-chips">${places}
          ${place && !needNote ? `<button type="button" class="at-place-note" data-at-place-edit>${day.placeNote ? esc(day.placeNote) : tr("行き先を書く")}${I.edit}</button>` : ""}</div></div>
        ${needNote && place ? `<div class="at-pick-row"><span class="at-pick-cap"></span><div class="at-place-form"><input class="at-input" data-at-place-note maxlength="80" value="${esc(day.placeNote || "")}" placeholder="${esc(tr(place === "trip" ? "行き先（例: 大阪支社）" : place === "office" ? "拠点・フロア（例: 本社 5F）" : "行き先（例: 品川の客先・15時戻り）"))}">
          <button type="button" class="btn sm" data-at-place-save>${tr("保存")}</button></div></div>` : ""}
      </div></section>`;
  }

  function week() {
    const monday = addDays(TODAY, -((TODAY.getDay() + 6) % 7));
    const days = Array.from({ length: 7 }, (_, i) => iso(addDays(monday, i)));
    const limit = (A.state.settings.dayHours || 8) * 60;
    const list = days.map((date) => ({ date, w: worked(A.state.days[date], date).work, place: A.state.days[date]?.place }));
    const max = Math.max(limit + 120, ...list.map((x) => x.w));
    const total = list.reduce((n, x) => n + x.w, 0), over = list.reduce((n, x) => n + Math.max(0, x.w - limit), 0);
    return `<section class="panel at-week"><div class="at-card-head"><h3>${tr("今週")}</h3><span class="sub">${tr("実働 {t}・残業 {o}", { t: hmText(total), o: hmText(over) })}</span></div>
      <div class="at-week-bars" style="--limit:${(limit / max * 100).toFixed(1)}%">${list.map((x) => {
        const d = pd(x.date);
        return `<div class="at-wb ${x.date === todayIso() ? "is-today" : ""} ${isWork(d) ? "" : "is-off"}" title="${esc(`${DSUI.date.md(d)} ${x.w ? hmText(x.w) : ""}`)}">
          <div class="at-wb-col"><span class="${x.w > limit ? "is-over" : ""}" style="height:${(x.w / max * 100).toFixed(1)}%"></span></div>
          <small>${esc(DSUI.date.weekday(d))}</small><i>${x.place ? placeIcon(x.place) : ""}</i></div>`;
      }).join("")}</div></section>`;
  }

  function upcoming() {
    const today = todayIso();
    const items = A.state.leaves.filter((x) => (x.to || x.from) >= today && ["draft", "requested", "approved"].includes(x.status)).sort((a, b) => a.from.localeCompare(b.from)).slice(0, 4);
    return `<section class="panel at-upcoming"><div class="at-card-head"><h3>${tr("これからの休暇")}</h3><button type="button" class="at-link" data-at-tab="leave">${tr("休暇を申請")}${I.right}</button></div>
      ${items.length ? items.map((x) => `<button type="button" class="at-up-row" data-at-open-leave="${x.id}"><b>${esc(ATLeave.when(x))}</b><small>${esc(tr(KINDS[x.kind]))}</small><span class="at-tag at-st-${x.status}">${tr(LEAVE_STATUS[x.status])}</span></button>`).join("")
        : DSUI.empty({ title: tr("予定している休暇はありません"), icon: false })}</section>`;
  }

  function todayTab() {
    return `<div class="at-grid"><div class="at-main-col">${punch()}</div><div class="at-side-col">${ATLeave.balanceCard()}${upcoming()}${week()}</div></div>`;
  }

  function view() {
    const requested = new URLSearchParams(location.hash.split("?")[1]).get("tab");
    tab = Object.hasOwn(TABS, requested) ? requested : "today";
    if (!A.state && !A.error) AT.load().then(() => { if (route() === id) render(false); });
    const s = A.state, day = s?.days[todayIso()];
    const sub = s ? [tr(STATUS[status()].label), day?.place ? tr(PLACES[day.place][0]) : ""].filter(Boolean).join(" · ") : "";
    const body = !s ? (A.error ? `<div class="at-alert" role="alert">${esc(A.error)} ${SERVED ? `<button type="button" class="btn sm" data-at-retry>${tr("読み直す")}</button>` : ""}</div>`
      : `<p class="sub" role="status">${tr("勤怠を開いています…")}</p>`)
      : tab === "month" ? ATMonth.render() : tab === "leave" ? ATLeave.render() : todayTab();
    return `<div class="at-app" data-at-root>
      <header class="page-head keep-sub at-head"><div><h1>${tr("勤怠")}</h1>${sub ? `<p class="sub">${esc(sub)}</p>` : ""}</div>
        <div class="seg at-tabs" role="tablist" aria-label="${tr("勤怠の画面")}">${Object.entries(TABS).map(([k, [ic, label]]) => `<button type="button" role="tab" class="${k === tab ? "on" : ""}" aria-selected="${k === tab}" data-at-tab="${k}">${I[ic]}${tr(label)}</button>`).join("")}</div></header>
      ${body}</div>`;
  }

  function go(next, leaveId) {
    if (leaveId) ATLeave.select?.(leaveId);
    history.replaceState(history.state, "", "#/" + id + (next === "today" ? "" : "?tab=" + next));
    render(false);
  }

  // 時計と実働は30秒ごとに書き換える（画面全体は描き直さない）。会議の始まり・終わりで状態が変わったら描き直す。
  function tick() {
    clearInterval(ticker);
    let last = A.state ? status() : "";
    ticker = setInterval(() => {
      if (!["attendance", "today"].includes(route()) || !A.state) { clearInterval(ticker); return; }
      if (status() !== last) { last = status(); render(false); return; }
      const day = A.state.days[todayIso()], w = worked(day, todayIso());
      document.querySelectorAll("[data-at-clock]").forEach((el) => el.textContent = nowHm());
      if (day?.in) {
        document.querySelectorAll("[data-at-live-work]").forEach((el) => el.textContent = hmText(w.work));
        document.querySelectorAll("[data-at-live-rest]").forEach((el) => el.textContent = hmText(w.rest));
      }
    }, 30000);
  }

  function bind({ el }) {
    const root = el.querySelector("[data-at-root]");
    if (!root) return;
    tick();
    root.querySelectorAll("[data-at-tab]").forEach((b) => b.onclick = () => go(b.dataset.atTab));
    root.querySelector("[data-at-retry]")?.addEventListener("click", async () => { A.error = ""; await AT.load(); render(false); });
    if (!A.state) return;
    ATLeave.bindBalance(root);
    root.querySelectorAll("[data-at-open-leave]").forEach((b) => b.onclick = () => go("leave", b.dataset.atOpenLeave));
    root.querySelectorAll("[data-at-status]").forEach((b) => b.onclick = async () => {
      try { await AT.save("status", { status: b.dataset.atStatus }); render(false); }
      catch (e) { DSUI.toast(e.message, { kind: "err" }); }
    });
    const note = root.querySelector("[data-at-note]");
    if (note) {
      const saveNote = async () => {
        if (note.value.trim() === (A.state.presence.note || "")) return;
        try { await AT.save("note", { note: note.value }); DSUI.toast(tr(note.value.trim() ? "ひと言を保存しました" : "ひと言を消しました")); }
        catch (e) { DSUI.toast(e.message, { kind: "err" }); }
      };
      note.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); note.blur(); } };
      note.onblur = saveNote;
    }
    root.querySelectorAll("[data-at-place]").forEach((b) => b.onclick = async () => {
      const key = b.dataset.atPlace, day = A.state.days[todayIso()] || {};
      try {
        await AT.save("place", { place: key, placeNote: day.place === key ? day.placeNote || "" : "" });
        placeOpen = key === "out" || key === "trip";
        render(false);
        root.ownerDocument.querySelector("[data-at-place-note]")?.focus();
      } catch (e) { DSUI.toast(e.message, { kind: "err" }); }
    });
    root.querySelector("[data-at-place-edit]")?.addEventListener("click", () => { placeOpen = true; render(false); document.querySelector("[data-at-place-note]")?.focus(); });
    const placeNote = root.querySelector("[data-at-place-note]");
    const savePlace = async () => {
      const day = A.state.days[todayIso()] || {};
      try { await AT.save("place", { place: day.place, placeNote: placeNote.value }); placeOpen = false; render(false); DSUI.toast(tr("場所を保存しました")); }
      catch (e) { DSUI.toast(e.message, { kind: "err" }); }
    };
    root.querySelector("[data-at-place-save]")?.addEventListener("click", savePlace);
    if (placeNote) placeNote.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); savePlace(); } };
    if (tab === "month") ATMonth.bind(root);
    if (tab === "leave") ATLeave.bind(root);
  }

  packView({ route: id, title: "勤怠", icon: ICON, group: "work", render: view });
  VIEW_AFTER[id] = bind;
})();
