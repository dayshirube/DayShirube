/* Bridge — 今日（表示する日・いまの枠・今日の画面）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 表示する日（今日画面の日付切り替え） =================
// 自分時間では毎日、勤務の時間割では営業日と予定のある日を移動先にする。
const VDAY = () => (state.day ? pd(state.day) : TODAY);
const hasExc = (d) => (P.schedule_exceptions || []).some((x) => String(x.date).slice(0, 10) === iso(d));
const viewable = (d) => personalToday() || isWork(d) || !!D.daily?.[iso(d)] || hasExc(d) || personalEntries(d).length > 0;
const isTentative = (plan) => /仮/.test(plan?.meta || "");
function stepDay(dir) {
  let d = VDAY();
  for (let i = 0; i < 14; i++) { d = addDays(d, dir); if (viewable(d)) break; }
  state.day = same(d, TODAY) ? null : iso(d); state.tlExtra = 0;
}
function dayKind(d) {
  const plan = D.daily?.[iso(d)];
  if (same(d, TODAY)) return { cls: "today", label: tr("今日") };
  const hasPlan = !!plan || personalEntries(d).length > 0;
  if (d < TODAY) return hasPlan ? { cls: "past", label: tr("実績") } : { cls: "none", label: tr("記録なし") };
  if (!hasPlan) return { cls: "none", label: tr("未作成") };
  return isTentative(plan) ? { cls: "tent", label: tr("仮") } : { cls: "plan", label: tr("計画") };
}
function dayStrip(personal = false) {
  const v = VDAY(); const first = weekStart(v);
  const days = [...Array(7)].map((_, i) => addDays(first, i)).filter((d) => viewable(d) || same(d, v));
  return `<div class="day-strip">
    ${iconBtn(I.left, tr("前の日（←）"), 'data-dstep="-1"')}
    <div class="ds-days">${days.map((d) => { const k = personal ? personalDayKind(d) : dayKind(d); return `<button class="ds-day ${k.cls} ${same(d, v) ? "on" : ""}" data-vday="${iso(d)}" aria-pressed="${same(d, v)}"><b>${md_(d)}<small>(${uiLanguage === "ja" ? WD[d.getDay()] : uiWeekday(d)})</small></b><span>${k.label}</span></button>`; }).join("")}</div>
    ${iconBtn(I.left, tr("次の日（→）"), 'data-dstep="1"', { cls: "sm ds-next" })}
    ${state.day ? `<button class="btn sm" data-vday="">${tr("今日へ")}</button>` : ""}
  </div>`;
}

// ================= いまの枠（今日の時間割から、今と次の枠を出し、そこから作業・メモ・朝の確認・棚卸を始める） =================
const blockKind = (title) => /🗓/.test(title) ? "meeting" : /💬/.test(title) ? "comm" : /🎯/.test(title) ? "focus" : /週報|KPT|\/weekly/.test(title) ? "weekly" : /📝|棚卸|\/review/.test(title) ? "review" : /昼/.test(title) ? "lunch" : "other";
const BK_PRI = { meeting: 0, comm: 1, focus: 2, weekly: 3, review: 3, other: 4, lunch: 5 };
// 今日から1週間以内の週報（締め日＝profile の week_end の日付）。KPT の Keep が書かれていれば済み
const weeklyDone = () => { const W = (D.weekly || []).find((x) => x.date >= iso(TODAY) && x.date <= iso(addDays(TODAY, 6))); const k = W?.kpt?.keep || []; return !!k.length && !(k.length === 1 && /未記入/.test(k[0])); };
function nowState() {
  const plan = D.daily?.[iso(TODAY)], now = nowMin();
  let bl = (plan?.blocks || []).filter((b) => !/不参加/.test(b.title)).map((b) => ({ s: hm(b.start), e: hm(b.end), title: b.title, action: b.action, task: BY_ID[firstTaskId(b.task)] }));
  if (!bl.length) bl = meetingsFor(TODAY).filter((m) => !m.off).map((m) => ({ s: m.s, e: m.e, title: "🗓 " + m.title }));
  const wh = P.work_hours || { start: "09:00", end: "17:30" };
  const dayEnd = Math.max(hm(wh.end), ...bl.map((b) => b.e));
  bl.forEach((b) => (b.kind = blockKind(b.title)));
  bl.push(...personalEntries(TODAY).map((b) => ({
    s: hm(b.start), e: hm(b.end), title: b.title, task: BY_ID[b.task], kind: "other",
  })));
  bl.push(...calendarBusy(iso(TODAY)));
  bl.sort((a, b) => a.s - b.s);
  const cur = bl.filter((b) => b.s <= now && now < b.e).sort((a, b) => BK_PRI[a.kind] - BK_PRI[b.kind])[0] || null;
  const next = bl.find((b) => b.s > now && b !== cur) || null;
  // 終業前の棚卸の通知（設定の「終業の何分前に棚卸を知らせるか」）と同じ時刻から、棚卸のボタンを出す
  const rAt = String(P.preferences?.review_notify_at || ""), reviewAt = /^(1[2-9]|2[0-3]):[0-5]\d$/.test(rAt) ? hm(rAt) : hm(wh.end) - (+P.preferences?.review_notify_minutes || 10);
  return { plan, now, cur, next, bl, start: hm(wh.start), dayEnd, reviewAt };
}
const hmStr = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const minsStr = uiMinutes;
const canStartWork = (task) => SERVED && task && !["done", "dropped"].includes(task.status);
function workStartButton(task) {
  return `<button type="button" class="btn sm primary" data-start-work="${esc(task.id)}" title="${tr("このタスクの作業フォルダでチャットを開き、次の一手・再開メモを渡して始める")}">${I.target}${tr("作業開始")}</button>`;
}
function nowPanel() {
  const workPlan = isWork(TODAY) || !!D.daily?.[iso(TODAY)];
  if (!SERVED && !workPlan && !personalEntries(TODAY).length) return "";
  const S = nowState(), { cur, next, now, plan } = S;
  const morningDone = /朝の確認[:：]\s*済/.test(plan?.meta || "");
  const reviewDone = !!plan?.review;
  const label = (b) => esc(planTitle(b.title.replace(/^(🎯|🗓|💬|📝)\s*/u, "")));
  const icon = (k) => ({ meeting: I.cal, comm: I.note, focus: I.target, review: I.log, weekly: I.note, lunch: I.moon }[k] || I.clock);
  const acts = [], more = [];   // acts: what to press now. more: the "…" menu
  const banded = plan?.blocks?.length && !isPlanDraft(plan) && morningPending();   // the morning band above already offers "AI と直す" (features/plan-draft.js)
  if (SERVED && workPlan && !morningDone && !banded && now < 13 * 60) acts.push(`<button class="btn sm ${cur ? "" : "primary"}" data-day-skill="morning" title="${tr("ワークスペースでチャットを開き、/morning で今日の計画を確認する")}">${I.play}${tr("朝の確認")}</button>`);
  if (cur && SERVED) {
    if (cur.kind === "meeting") acts.push(`<button class="btn sm primary" data-now-memo title="${tr("メモ帳を開き、この会議の枠で新しいメモを書く（あとで /memo で議事録に）")}">${I.note}${tr("会議メモを書く")}</button>`);
    else if (canStartWork(cur.task)) {
      acts.push(workStartButton(cur.task));
      const resume = VIEWS.browser?.workButton?.(cur.task, true);
      if (resume) more.push(resume);
      if (launchWork.entry(cur.task.id)) more.push(menuItem(I.pkg, tr("続き・仕事セット"), `data-lw="task" data-lw-id="${esc(cur.task.id)}"`));
    }
  }
  // 週報と KPT: 枠の時間になったら出し、KPT を書くまで（枠を過ぎても）出し続ける
  const wb = S.bl.find((b) => b.kind === "weekly");
  if (SERVED && wb && now >= wb.s && !weeklyDone()) acts.push(`<button class="btn sm ${cur === wb || now >= wb.e ? "primary" : ""}" data-day-skill="weekly" title="${tr("ワークスペースでチャットを開き、/weekly で週報を作って KPT で振り返る")}">${I.note}${tr("週報と KPT")}${now >= wb.e ? tr("（未実施）") : ""}</button>`);
  if (EDIT && !reviewDone && plan?.blocks?.length) more.push(menuItem(I.clock, tr("午後を組み直す"), "data-midday"));
  const closing = cur?.kind === "review" || now >= Math.min(S.dayEnd - 30, S.reviewAt);
  if (EDIT && hasQuickReview(plan)) (closing ? acts : more).push(menuItem(I.check, tr("1分の棚卸"), "data-quick-review", closing && !acts.length ? "primary" : ""));
  else if (SERVED && workPlan && !reviewDone && closing) acts.push(`<button class="btn sm ${cur?.kind === "review" || now >= S.dayEnd ? "primary" : ""}" data-day-skill="review" title="${tr("ワークスペースでチャットを開き、/review で棚卸と翌営業日の計画を作る")}">${I.check}${tr("棚卸を始める")}</button>`);
  if (SERVED) acts.push(nextStepButton());
  if (EDIT && !personalToday()) more.push("-", menuItem(I.cal, tr("会議の準備"), 'data-prep-open="meeting-prep"'), menuItem(I.spark, tr("業務の先回り"), 'data-prep-open="work-ahead"'));
  acts.push(moreMenu("now-more", more));
  const taskChip = (t) => t ? `<button class="task-id" data-task="${esc(t.id)}" title="${tr("タスクを開く")}">${esc(t.id)}</button>${t.status === "done" ? `<span class="badge st-done">${tr("完了")}</span>` : ""}` : "";
  let main;
  if (cur) {
    const pct = Math.min(100, Math.round(((now - cur.s) / Math.max(1, cur.e - cur.s)) * 100));
    main = `<div class="now-cur k-${cur.kind}"><div class="now-body">
      <div class="now-time">${icon(cur.kind)}${hmStr(cur.s)}–${hmStr(cur.e)}<span>${tr("あと{time}", { time: minsStr(cur.e - now) })}</span></div>
      <div class="now-title">${taskChip(cur.task)}<b>${label(cur)}</b></div>
      ${cur.action && cur.action !== "-" ? `<div class="now-act">${I.arrow}<span>${md(cur.action)}</span></div>` : ""}
      ${cur.kind === "focus" ? shortSteps.resume(cur.task) : ""}
      ${barLine(pct, { slim: true, cls: "now-bar", color: "var(--kc)" })}</div></div>`;
  } else {
    const freeMsg = calendarPending() ? calendarNotice() : next ? tr("空き時間です（次の枠まで{time}）", { time: minsStr(next.s - now) }) : tr("この後の枠はありません");
    const msg = !workPlan ? freeMsg : now < S.start ? (next ? tr("始業前です。最初の枠は {time} から", { time: hmStr(next.s) }) : tr("始業前です")) : now >= S.dayEnd ? (reviewDone ? tr("今日の棚卸は済んでいます。お疲れさまでした") : tr("今日の枠は終わりました。棚卸をして、翌営業日の計画を作りましょう"))
      : freeMsg;
    const limit = Math.min(30, S.dayEnd - now, next ? next.s - now - 5 : 30);
    const pick = !calendarPending() && workPlan && !reviewDone && now >= S.start && limit >= 5 ? shortSteps.picks(limit)[0] : null;
    main = `<div class="now-cur k-free"><div class="now-body"><div class="now-title"><b>${msg}</b></div>${pick ? shortSteps.card(pick) : ""}</div></div>`;
  }
  const nx = next ? `<div class="now-next"><small>${tr("次")}</small><span class="now-nt">${hmStr(next.s)}</span>${icon(next.kind)}${taskChip(next.task)}<span class="now-nl">${label(next)}</span>${cur && next.s === cur.e ? "" : `<span class="sub">${tr("あと{time}", { time: minsStr(next.s - now) })}</span>`}</div>` : "";   // back to back: the time left is already above
  // Sits inside the blue card at the top (viewWorkToday). router.js replaces this element every minute.
  return `<section class="now-card" id="now-card" aria-label="${tr("今の予定")}">${main}<div class="now-foot">${acts.length ? `<div class="now-acts">${acts.join("")}</div>` : ""}${nx}</div>${nextStepResult()}</section>`;
}

// ================= ビュー: 今日 =================
function viewToday() {
  return todayViewSwitch() + (same(VDAY(), TODAY) ? syncBanner() + taskSyncBanner() + secretDueBanner() + startBanner() : "") + (personalToday() ? viewPersonalTime() : viewWorkToday());
}

// PC 間の同期が止まっているときの知らせ（tools/pcsync.py の problem。直ると消える）
function syncBanner() {
  if (!D.sync_problem) return "";
  // Quiet one-liner: muted text, no colored box (sync retries on its own)
  return `<div class="sync-note reveal" role="status" style="display:flex;align-items:center;gap:6px;margin:0 4px 10px;font-size:calc(12px * var(--fs, 1));color:var(--ink-2)">${I.alert.replace("<svg ", '<svg style="width:14px;height:14px;color:var(--warning)" ')}<span>${tr("PC 間の同期")}: ${esc(D.sync_problem)}</span></div>`;
}

// Differences between the PCs that wait for a choice (features/task-sync.js shows them). Gone once they are chosen
function taskSyncBanner() {
  if (!D.task_sync_waiting) return "";
  return `<div class="sync-note reveal ts-today" role="status">${I.alert}<span>${tr("ほかの PC と違う内容が {count} 件あります", { count: D.task_sync_waiting })}</span>
    <a href="#/settings?tab=account">${tr("選ぶ")}</a></div>`;
}

function viewWorkToday() {
  const ts = active();
  const day = VDAY(); const isT = same(day, TODAY);
  const googleCalendar = googleCalendarRange(day, addDays(day, 1));
  const icsCalendar = icsCalendarRange(day, addDays(day, 1));
  const todayPlan = D.daily?.[iso(TODAY)];
  const plan = D.daily?.[iso(day)];
  const kind = dayKind(day);
  const hour = new Date().getHours();
  const greet = !isT ? (day < TODAY ? tr("過去の記録") : kind.cls === "tent" ? tr("予定（仮）") : tr("予定")) : hour < 11 ? tr("おはようございます") : hour < 17 ? tr("こんにちは") : tr("お疲れさまです");
  const office = (P.office_days || []).includes(WK[day.getDay()]);
  // 計画で「（不参加）」にした会議は、会議数・作業可能時間に数えない
  const skipped = (plan?.blocks || []).filter((b) => /不参加/.test(b.title));
  const mts = meetingsFor(day).filter((m) => !skipped.some((b) => hm(b.start) === m.s && b.title.includes(m.title.replace(/（.*$/, ""))));

  const overdue = ts.filter(isOverdue);
  const dueToday = ts.filter((t) => same(t.dueD, TODAY));
  const planned = new Set((todayPlan?.blocks || []).flatMap((b) => String(b.task || "").match(/[A-Z][A-Z0-9]*-\d+/g) || []));
  const firstDay = isT && D.initial_work?.day === iso(day);
  const focus = ts.filter((t) => (firstDay && t.status === "todo" && Object.hasOwn(D.initial_work.tasks, t.id))
    || overdue.includes(t) || isPastTarget(t) || dueToday.includes(t) || planned.has(t.id)
    || (t.status === "doing" && !isBg(t))
    || (t.kind === "long-term" && t.status !== "waiting" && isNear(t)));
  const waiting = ts.filter((t) => t.status === "waiting");
  const bg = ts.filter((t) => isBg(t) && t.status !== "waiting" && !focus.includes(t));
  const stale = ts.filter((t) => isStale(t) && !bg.includes(t)).sort((a, b) => (a.dueD || 8.64e15) - (b.dueD || 8.64e15));
  const week = ts.filter((t) => t.dueD && t.dueD > TODAY && bizDays(TODAY, t.dueD) <= 5);
  const inbox = ts.filter((t) => t.inbox);

  const stats = [
    { k: "over", label: tr("期限超過"), v: overdue.length, cls: overdue.length ? "is-critical" : "", icon: I.alert },
    { k: "today", label: tr("今日が期限"), v: dueToday.length, cls: dueToday.length ? "is-serious" : "", icon: I.flame },
    { k: "week", label: tr("5営業日以内"), v: week.length, cls: week.length ? "is-warning" : "", icon: I.clock },
    { k: "doing", label: tr("進行中"), v: ts.filter((t) => t.status === "doing").length, cls: "is-accent", icon: I.play },
  ];
  const freeMin = isWork(day) ? freeBlocks(mts).reduce((s, b) => s + b.e - b.s, 0) : 0;
  const past = day < TODAY;
  const nowCard = isT ? nowPanel() : "";   // today: the current block is the headline, the date steps back to one small line
  const goals = plan?.goals?.length ? `<div class="hero-goals">${isT ? `<h2>${tr("今日のゴール")}</h2>` : ""}<ol class="goals">${plan.goals.map((g, i) => `<li><b>${i + 1}</b><span>${md(g)}</span></li>`).join("")}</ol></div>` : "";

  return `
  <section class="hero day-hero reveal ${nowCard ? "has-now" : ""}">
    <div class="hero-row">
      <div class="hero-day">
        ${nowCard ? "" : `<div class="eyebrow">${greet}</div>`}
        <h1>${uiDayTitle(day)}${!isT ? `<span class="hero-kind ${kind.cls}">${kind.label}</span>` : ""}</h1>
        <div class="hero-tags">
          <span class="hero-tag">${office ? I.building + tr("出社日") : I.home + tr("在宅")}</span>
          <span class="hero-tag">${I.cal}${tr("会議 {count}件", { count: mts.filter((m) => !m.off).length })}</span>
          <span class="hero-tag">${I.clock}${tr("作業可能")} ${Math.floor(freeMin / 60)}h${freeMin % 60 ? (freeMin % 60) + "m" : ""}</span>
          ${!isWork(day) ? `<span class="hero-tag">${I.moon}${tr("休日")}</span>` : ""}
        </div>
      </div>
      <div class="clock" id="clock"></div>
    </div>
    ${nowCard || goals ? `<div class="hero-main">${nowCard}${goals}</div>` : ""}
  </section>
  ${planMorningBand(plan, day)}
  ${isT && EDIT ? meetingPrepSlot() : ""}
  ${(top => top ? `<div class="today-top-slot">${top}</div>` : "")(packSlot("today.top", day))}

  <div class="day-stats-box"><section class="stats day-stats reveal" style="--i:1">
    ${stats.map((s) => `<div class="stat ${s.cls} ${s.v ? "" : "is-zero"}" data-jump="${s.k}">
      <div class="stat-label">${s.icon}${s.label}</div><div class="stat-value" data-count="${s.v}">0<small>${tr("件")}</small></div>${s.k === "over" && isT ? overdueTriageButton(ts) : ""}</div>`).join("")}
  </section></div>

  <div class="grid-2">
    <section class="panel reveal tl-panel" style="--i:3">
      <div class="panel-head"><h2>${I.clock}${tr("タイムライン")}</h2>${planStateTags(plan, day)}</div>
      ${dayStrip()}
      ${isTentative(plan) && !isPlanDraft(plan) ? `<div class="tl-tent">${I.alert}${tr("仮の予定です。前日の棚卸（/review）で確定します")}</div>` : ""}
      ${EDIT && !past ? `<div class="tl-hint">${I.grip}<span>${tr("ドラッグで移動・下端で長さ変更・クリックで編集・空きをクリックで追加")}</span>${scheduleShotBtn(day)}</div>` : ""}
      ${dualTimeline(plan, mts, day)}
      ${workDoneSec(day)}
      ${plan?.changes?.length ? `<div class="d-sec" style="margin-top:14px"><h4>${I.log}${tr("変更履歴")}</h4><ul class="d-list">${plan.changes.map((c) => `<li>${md(planChange(c))}</li>`).join("")}</ul></div>` : ""}
      ${plan?.notes?.length ? `<ul class="notes">${plan.notes.map((n) => `<li>${I.alert}<span>${md(n)}</span></li>`).join("")}</ul>` : ""}
      ${plan?.review ? `<div class="d-sec" style="margin-top:14px"><h4>${I.log}${tr("棚卸")}</h4><div class="d-list" style="white-space:pre-wrap;font-size:calc(13px * var(--fs, 1));background:var(--surface-2);padding:12px;border-radius:12px">${md(plan.review)}</div></div>` : ""}
    </section>
    <div class="stack" style="gap:20px">
      <section class="panel reveal" style="--i:4" id="sec-focus">
        <div class="panel-head"><h2>${I.target}${tr("今日のフォーカス")} <span class="count">${focus.length}</span></h2></div>
        ${taskList(focus, { empty: tr("今日やるべきタスクはありません 🎉") })}
      </section>
      ${googleCalendarDayPanel(googleCalendar, day)}
      ${icsDayPanel(icsCalendar, day)}
      ${capPanel(false, 4)}
      ${isT ? planningOutlook.goalPanel() : ""}
      ${packSlot("today.side", day)}
      ${inbox.length ? `<section class="panel reveal" style="--i:5"><div class="panel-head"><h2>${I.plus}${tr("未整理")} <span class="count">${inbox.length}</span></h2><span class="sub">${tr("開いて「編集」で期限・次の一手を決める（棚卸でも整理）")}</span></div>${taskList(inbox)}</section>` : ""}
      ${packSlot("today.tasks", day)}
      ${waiting.length ? `<section class="panel reveal" style="--i:5" id="sec-waiting"><div class="panel-head"><h2>${I.pause}${tr("待ち・催促候補")} <span class="count">${waiting.length}</span></h2><span class="sub">${tr("{count}営業日 返答なしで催促候補", { count: P.nudge_days || 3 })}</span></div>${taskList(waiting)}</section>` : ""}
      ${reportPanel(5)}
      ${stale.length ? `<section class="panel reveal" style="--i:6"><div class="panel-head"><h2>${I.zz}${tr("放置気味")} <span class="count">${stale.length}</span></h2><span class="sub">${tr("{count}営業日以上 触っていない", { count: staleDays() })}</span></div>${taskList(todayMore("stale") ? stale : stale.slice(0, TODAY_FOLD), { compact: true })}${moreBtn("stale", stale.length)}</section>` : ""}
      ${bg.length ? `<section class="panel reveal bg-panel" style="--i:7"><div class="panel-head"><h2>${I.moon}${tr("長期・バックグラウンド")} <span class="count">${bg.length}</span></h2><span class="sub">${tr("期限が近づくとフォーカスへ")}</span></div><div class="bg-list">${(todayMore("bg") ? bg : bg.slice(0, TODAY_FOLD)).map(bgRow).join("")}</div>${moreBtn("bg", bg.length)}</section>` : ""}
    </div>
  </div>`;
}

const lunchFor = (d) => ((P.lunch_by_weekday || {})[WK[d.getDay()]]) || P.lunch;
function freeBlocks(mts, day = VDAY()) {
  const L = lunchFor(day);
  const wh = P.work_hours || { start: "09:00", end: "17:30" };
  const busy = mts.map((m) => [m.s, m.e]);
  if (L) busy.push([hm(L.start), hm(L.end)]);
  busy.sort((a, b) => a[0] - b[0]);
  let cur = hm(wh.start); const end = hm(wh.end); const out = [];
  for (const [s, e] of busy) { if (s > cur) out.push({ s: cur, e: Math.min(s, end) }); cur = Math.max(cur, e); }
  if (cur < end) out.push({ s: cur, e: end });
  return out.filter((b) => b.e > b.s);
}

function layoutTimelineBlocks(blocks) {
  // 時間が重なるブロックは横に並べる（重なりのまとまりごとに列を割り当て、幅を等分）
  const order = blocks.map((b, i) => i).sort((a, b) => blocks[a].s - blocks[b].s || blocks[b].e - blocks[a].e);
  let group = [], groupEnd = -1, laneEnd = [];
  const closeGroup = () => { const n = laneEnd.length; group.forEach((i) => (blocks[i].lanes = n)); group = []; laneEnd = []; };
  for (const i of order) {
    const b = blocks[i];
    if (b.s >= groupEnd) { closeGroup(); groupEnd = -1; }
    let l = laneEnd.findIndex((e) => e <= b.s); if (l < 0) l = laneEnd.length;
    laneEnd[l] = b.e; b.lane = l; group.push(i); groupEnd = Math.max(groupEnd, b.e);
  }
  closeGroup();
}

function timeline(plan, mts, day = TODAY) {
  const canEdit = EDIT && !(day < TODAY);
  const wh = P.work_hours || { start: "09:00", end: "17:30" };
  // 表示範囲: 0:00〜24:00（右の実績の列と並べる。開いたときは今の時刻のあたりへスクロール。today-actual.js）
  const start = 0;
  const end = 24 * 60;
  const PX = ACT_PX; // px per minute, shared with the actuals column (today-actual.js)
  const scheduled = mts.map((m) => ({ s: m.s, e: m.e, title: m.title, type: m.off ? "leave" : "meeting" }));
  let blocks;
  if (plan?.blocks?.length) {
    blocks = plan.blocks.map((b, bi) => {
      const s = hm(b.start), e = hm(b.end), t = BY_ID[firstTaskId(b.task)];
      const isMtg = /🗓/.test(b.title) || mts.some((m) => !m.off && m.s === s && b.title.includes(m.title));
      const type = /不参加/.test(b.title) ? "meeting skipped" : isMtg ? "meeting" : /昼/.test(b.title) ? "lunch" : "";
      return { s, e, title: b.title.replace(/^(🎯|🗓|💬|📝)\s*/u, ""), action: b.action, task: t, type, bi };
    });
    blocks.push(...scheduled.filter((m) => !blocks.some((b) =>
      b.s === m.s && b.title.includes(m.title.replace(/（.*$/, "")))));
  } else if (!isWork(day)) {
    blocks = scheduled;
  } else {
    blocks = [...scheduled,
      ...(lunchFor(day) ? [{ s: hm(lunchFor(day).start), e: hm(lunchFor(day).end), title: tr("昼休み"), type: "lunch" }] : []),
      ...freeBlocks(mts).map((b) => ({ ...b, title: tr("空き時間"), action: tr("{count}分", { count: b.e - b.s }), type: "free" }))];
  }
  blocks.push(...personalEntries(day).map((b) => ({
    s: hm(b.start), e: hm(b.end), title: b.title, task: BY_ID[b.task], type: "tl-personal", personalId: b.id,
  })));
  // 自分時間の予定は時刻の列から編集できるようにし、その他の終日予定は上の帯に出す。範囲の外にはみ出す予定は範囲に切る
  blocks = blocks.filter((b) => b.e > start && b.s < end && (b.personalId || !isAllDay(b))).map((b) => ({ ...b, s0: b.s, e0: b.e, s: Math.max(b.s, start), e: Math.min(b.e, end) }));
  layoutTimelineBlocks(blocks);
  const now = nowMin(); const isToday = same(day, TODAY) && (same(TODAY, pd(iso(new Date()))) || params.get("today"));
  let html = "";
  const nowShown = isToday && now >= start && now <= end;
  // The current time takes the place of an hour label right next to it
  for (let h = start; h <= end; h += 60) html += `<div class="tl-hour" style="top:${(h - start) * PX}px">${nowShown && Math.abs(now - h) < 12 ? "" : `<span>${fmtHM(h)}</span>`}</div>`;
  // Drawn before the blocks, so the red line runs behind them and never crosses a title
  if (nowShown) html += `<div class="tl-now" style="top:${(now - start) * PX}px"><span>${fmtHM(now)}</span></div>`;
  blocks.forEach((b, i) => {
    const h = (b.e - b.s) * PX - 3; const short = h < 66;
    const cur = isToday && now >= b.s && now < b.e && !/skipped/.test(b.type), past = isToday && now >= b.e;
    const ed = canEdit && b.bi != null;
    const personalEdit = b.personalId && SERVED && day >= TODAY && !D.personal_schedule_error;
    const tag = personalEdit ? "button" : "div";
    const period = `${fmtHM(b.s0)}–${fmtHM(b.e0)}`;
    const editAttrs = personalEdit ? `type="button" data-personal-edit="${esc(b.personalId)}" aria-label="${esc(tr("{title}を編集（{time}）", { title: planTitle(b.title), time: period }))}"`
      : b.task ? `data-task="${esc(b.task.id)}"` : "";
    const notes = /meeting/.test(b.type) ? (D.meeting_notes || []).filter((n) => n.date === iso(day) && n.start === fmtHM(b.s)) : [];
    const noteHtml = notes.map((n) => n.minutes ? `<button class="tl-note" data-doc="${esc(n.minutes)}" title="${tr("議事録を開く")}">${I.note}${tr("議事録")}</button>` : `<button class="tl-note" data-memo-go="${esc(n.memo)}" data-src="${esc(n.source || "")}" title="${n.source ? tr("この会議の {0} の要約（整理待ち）", { 0: recapLabel(n.source) }) : tr("この会議のメモ（未整理）")}">${I.edit}${n.source ? tr("要約") : tr("メモ")}</button>`).join("");
    html += `<${tag} class="tl-block reveal ${b.type} ${short ? "short" : ""} ${h < 26 ? "tiny" : ""} ${cur ? "current" : ""} ${past ? "past" : ""}" data-s="${b.s0}" data-e="${b.e0}" style="top:${(b.s - start) * PX + 1}px;height:${h}px;${b.lanes > 1 ? `left:calc(${(b.lane / b.lanes) * 100}% + ${b.lane ? 3 : 0}px);right:auto;width:calc(${100 / b.lanes}% - ${b.lane ? 3 : 0}px - ${b.lane < b.lanes - 1 ? 3 : 0}px);` : ""}--i:${i};${cur ? `--done:${Math.round(((now - b.s) / (b.e - b.s)) * 100)}%;` : ""}${b.task ? `--pc:${b.task.project.color}` : ""}" ${editAttrs} ${ed ? `data-bi="${b.bi}"` : ""} ${b.type === "free" ? `data-free="${b.s}-${b.e}"` : ""}>
      <span class="tl-time">${period}${b.task ? `<span class="task-id">${b.task.parentT ? `${esc(b.task.parentT.id)} › ` : ""}${esc(b.task.id)}</span>` : ""}</span>
      <span class="tl-title">${esc(planTitle(b.title))}${noteHtml}${ed && !b.task && !b.type && !/空き/.test(b.title) ? `<button class="tl-note tl-link" data-tl-link="${b.bi}" title="${tr("この枠にタスクを付ける（付けた枠の時間が、見積と実績に数えられます）")}">${I.plus}${tr("タスク")}</button>` : ""}</span>${b.action ? `<div class="tl-action">${md(b.action)}</div>` : ""}${ed ? `<i class="tl-resize" title="${tr("ドラッグで終了時刻を変更")}"></i>` : ""}</${tag}>`;
  });
  // 定時以降は薄い帯で「残業」と分かるようにする
  const we = hm(wh.end);
  if (end > we) html = `<div class="tl-overtime" style="top:${(we - start) * PX}px;height:${(end - we) * PX}px"><span>${tr("定時後")}</span></div>` + html;
  return `<div class="timeline ${canEdit ? "tl-edit" : ""} ${day < TODAY ? "tl-past-day" : ""}" data-t0="${start}" data-px="${PX}" style="height:${(end - start) * PX}px">${html}</div>`;
}

// 今日の画面の長い一覧（放置気味・長期）は、最初の数件だけ出して畳む。今日の時間割と今日やることが埋もれないように
const TODAY_FOLD = 5, TODAY_OPEN = new Set();
const todayMore = (k) => TODAY_OPEN.has(k);
const moreBtn = (k, n) => n > TODAY_FOLD ? `<button class="btn sm more-btn" data-today-more="${k}">${todayMore(k) ? tr("畳む") : tr("残り {count}件を表示", { count: n - TODAY_FOLD })}</button>` : "";
document.addEventListener("click", (e) => { const b = e.target instanceof Element && e.target.closest("[data-today-more]"); if (!b) return; const k = b.dataset.todayMore; TODAY_OPEN.has(k) ? TODAY_OPEN.delete(k) : TODAY_OPEN.add(k); render(false); });

// Meeting prep and work ahead show themselves on Today only when they hold something to check (quick-review.css).
// Their lists open from the "…" menu of the current block.
document.addEventListener("click", (e) => {
  const name = e.target.closest?.("[data-prep-open]")?.dataset.prepOpen;
  if (!name) return;
  const list = document.querySelector(`${name} :is([data-prep="list"], [data-ahead="list"])`);
  if (list) list.click(); else toast(tr("読み込み中…"));
});
// Only load the local editor on a writable work day.
function meetingPrepSlot() {
  for (const name of ["meeting-prep", "work-compare", "work-ahead"]) {
    if (customElements.get(name) || document.querySelector(`script[data-prep-loader="${name}"]`)) continue;
    const labels = document.createElement("script");
    labels.async = false;
    labels.src = "js/locales/"+name+".js";
    const script = document.createElement("script");
    script.async = false;
    script.dataset.prepLoader = name;
    script.src = "js/features/"+name+".js";
    script.onerror = () => script.remove();
    document.head.append(labels,script);
  }
  return '<div class="ahead-actions"><meeting-prep></meeting-prep><work-ahead></work-ahead></div>';
}
