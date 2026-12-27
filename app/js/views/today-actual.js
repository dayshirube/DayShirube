/* 今日タブのタイムライン: 左に予定（時間割。today.js の timeline）、右に実績（AI と作業していた時間帯）を 0:00〜24:00 で並べる。
 * 実績は Claude Code・Codex の会話のやりとりの時刻から作る（GET /api/activity・tools/activity.py）。大枠ごとに重なりをまとめて1本の帯にする。
 * 予定が睡眠・休みの時間に作業していたら、帯の色を変える。 */
const ACT = {};               // 日付 → { at: 取った時刻, blocks }
const ACT_PX = 1.4;           // px per minute, also used by timeline() in today.js. A 15-minute block must fit one line of text
const ACT_REST = /睡眠|就寝|休暇|有給|有休|代休|全休|休み/;
const actualVisible = () => SERVED && localStorage.getItem("focus-today-actual") !== "off";

function actualBands(raw) {
  // 大枠ごとに、重なる・5分以内に続く帯を1本にまとめる
  const by = {};
  for (const x of raw) (by[x.project || ""] ||= []).push(x);
  const out = [];
  for (const [project, xs] of Object.entries(by)) {
    xs.sort((a, b) => a.s - b.s);
    let cur = null;
    for (const x of xs) {
      if (!cur || x.s > cur.e + 5) {
        cur = { s: x.s, e: x.e, project, sessions: new Map() };
        out.push(cur);
      }
      cur.e = Math.max(cur.e, x.e);
      cur.sessions.set(x.session || x.title, { id: x.session, title: x.title });
    }
  }
  return out.map((b) => ({ ...b, sessions: [...b.sessions.values()] }));
}

function actualCol(day, planRest, minutePx, hiddenActual) {
  const d = iso(day), a = ACT[d];
  const hours = Array.from({ length: 25 }, (_, h) => `<div class="tl-act-hour" style="top:${h * 60 * minutePx}px"></div>`).join("");
  if (!a) return `<div class="tl-actual" data-act-day="${d}">${hours}<div class="tl-act-empty">${tr("読み込み中…")}</div></div>`;
  const entries = hiddenActual.length ? a.blocks.flatMap((entry) =>
    personalGaps(entry, hiddenActual).map((slot) => ({ ...entry, ...slot }))) : a.blocks;
  const bands = actualBands(entries); layoutTimelineBlocks(bands);
  const isToday = same(day, TODAY), now = nowMin();
  const html = bands.map((b) => {
    const p = PROJECTS.find((x) => x.id === b.project), off = planRest.some((r) => r.s < b.e && b.s < r.e);
    const h = (b.e - b.s) * minutePx - 2, w = 100 / (b.lanes || 1);
    const tip = `${fmtHM(b.s)}–${fmtHM(b.e)} ${p ? p.name : tr("作業フォルダ外")}\n${b.sessions.map((session) => "・" + session.title).join("\n")}${off ? "\n" + tr("予定は休み・睡眠の時間") : ""}`;
    const details = { project: p?.name || tr("作業フォルダ外"), period: `${fmtHM(b.s)}–${fmtHM(b.e)}`, sessions: b.sessions, off };
    return `<button type="button" class="tl-act ${off ? "off" : ""} ${h < 34 ? "short" : ""}" style="top:${b.s * minutePx + 1}px;height:${Math.max(h, 4)}px;left:calc(${b.lane * w}% + 2px);width:calc(${w}% - 4px);--pc:${p?.color || "var(--ink-3)"}" title="${esc(tip)}" data-actual-details='${esc(JSON.stringify(details))}'
      aria-label="${esc(`${details.project} ${details.period} ・ ${tr("会話 {0}", { 0: b.sessions.length })}`)}">
      <b>${esc(p ? p.short || p.name : tr("その他"))}</b><span>${fmtHM(b.s)}–${fmtHM(b.e)}</span> <span class="tl-act-count">· ${tr("会話 {0}", { 0: b.sessions.length })}</span></button>`;
  }).join("");
  const nowLine = isToday ? `<div class="tl-now" style="top:${now * minutePx}px;left:0"></div>` : "";
  return `<div class="tl-actual" data-act-day="${d}">${hours}${html}${bands.length ? "" : `<div class="tl-act-empty">${a.err ? tr("実績を読めませんでした（サーバーが新しいコードを読み込む前のことがあります）") : tr("AI との作業の記録はありません")}</div>`}${nowLine}</div>`;
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-actual-details]");
  if (!button) return;
  const { project, period, sessions, off } = JSON.parse(button.dataset.actualDetails);
  const options = sessions.filter((session) => session.id).map((session) => ({ value: session.id, label: session.title }));
  const body = [period, off ? tr("予定は休み・睡眠の時間") : "", ...sessions.filter((session) => !session.id).map((session) => session.title)]
    .filter(Boolean).join("\n");
  const result = await DSUI.dialog({
    title: project,
    body,
    ok: tr(options.length ? "会話を開く" : "閉じる"),
    cancel: options.length > 0,
    fields: options.length ? [{ name: "session", label: tr("会話"), type: "select", value: options[0].value, options }] : [],
  });
  if (result?.session) await openChatSession(result.session, true);
});

// 予定のうち、休み・睡眠の時間（実績が重なったら色を変える）
function planRestOf(plan, mts) {
  const xs = [...(plan?.blocks || []).map((b) => ({ s: hm(b.start), e: hm(b.end), t: b.title })), ...mts.map((m) => ({ s: m.s, e: m.e, t: m.title }))];
  return xs.filter((x) => ACT_REST.test(x.t || "")).map(({ s, e }) => ({ s, e }));
}

// 終日の予定（0:00〜24:00 を覆うもの）は、Teams・Google カレンダーのように時刻の列の上に帯で出す
const isAllDay = (b) => b.s <= 0 && b.e >= 24 * 60;
function allDayBar(plan, mts) {
  const xs = [...(plan?.blocks || []).map((b) => ({ s: hm(b.start), e: hm(b.end), title: b.title.replace(/^(🎯|🗓|💬|📝)\s*/u, "") })), ...mts]
    .filter(isAllDay).map((x) => x.title).filter((t, i, a) => a.indexOf(t) === i);
  return xs.length ? `<div class="tl-allday"><span>${tr("終日")}</span>${xs.map((t) => `<b class="${ACT_REST.test(t) ? "rest" : ""}">${esc(planTitle(t))}</b>`).join("")}</div>` : "";
}

function timelineColumns(day, planHtml, { rest, scrollAttrs, minutePx = ACT_PX, allDay = "", hiddenActual = [] }) {
  const show = actualVisible();
  const d = iso(day), a = ACT[d];
  if (show && (!a || (same(day, TODAY) && Date.now() - a.at > 60000))) loadActual(day);
  return `<div class="tl-dual" data-rest='${esc(JSON.stringify(rest))}' data-act-hidden='${esc(JSON.stringify(hiddenActual))}' data-act-minute-px="${minutePx}">
    ${allDay}
    ${show ? `<div class="tl-dual-h"><span>${tr("予定")}</span><span title="${tr("実績（AI と作業していた時間）")}"><span class="tl-actual-heading">${tr("実績（AI と作業していた時間）")}</span><span class="tl-actual-heading-short">${tr("実績")}</span></span></div>` : ""}
    <div ${scrollAttrs}><div class="tl-dual-grid${show ? "" : " plan-only"}">${planHtml}${show ? actualCol(day, rest, minutePx, hiddenActual) : ""}</div></div></div>`;
}

function dualTimeline(plan, mts, day) {
  return timelineColumns(day, timeline(plan, mts, day), {
    rest: planRestOf(plan, mts), scrollAttrs: `class="tl-scroll" data-day="${iso(day)}"`, allDay: allDayBar(plan, mts),
  });
}

async function loadActual(day) {
  const d = iso(day); if (ACT[d]?.loading) return;
  ACT[d] = { ...(ACT[d] || { at: 0, blocks: [] }), loading: true, at: ACT[d]?.at || 0 };
  const first = !ACT[d].at;
  const previousTop = first && !same(day, TODAY) ? tlHistoryTop(d) : null;
  try {
    const j = await api(`/api/activity?date=${d}`); ACT[d] = { at: Date.now(), blocks: j.blocks || [] };
  } catch { ACT[d] = { at: Date.now(), blocks: [], err: true }; }
  const col = document.querySelector(`.tl-actual[data-act-day="${d}"]`), wrap = col?.closest(".tl-dual");
  const sc = wrap?.querySelector(".tl-scroll");
  // 別の日は、初回の実績が届いたとき、まだ初期位置を見ていれば最初の作業も見せる
  const atInitialTop = previousTop !== null && sc && Math.abs(sc.scrollTop - previousTop) < 1;
  if (col) col.outerHTML = actualCol(day, JSON.parse(wrap.dataset.rest), Number(wrap.dataset.actMinutePx), JSON.parse(wrap.dataset.actHidden));
  if (atInitialTop) sc.scrollTop = tlHistoryTop(d);
}

function tlHistoryTop(d) {
  const plan = D.daily?.[d]?.blocks || [], acts = actualVisible() ? ACT[d]?.blocks || [] : [];
  const at = Math.min(...plan.map((b) => hm(b.start)), ...acts.map((x) => x.s), 9 * 60) - 30;
  return Math.max(0, at * ACT_PX);
}

// 開いたときは今の線のあたりへ。同じ日を描き直すときは、描画直前の位置を保つ
function tlScrollInit(sc, previous) {
  if (!sc) return;
  if (previous?.day === sc.dataset.day) {
    sc.scrollTop = previous.top;
    return;
  }
  const marker = sc.querySelector(".timeline .tl-now");
  sc.scrollTop = marker ? Math.max(0, marker.offsetTop - 90 * ACT_PX) : tlHistoryTop(sc.dataset.day);
}

// 1分ごと（router.js）: 今日の実績を取り直し、今の線を進める
function actualTick() {
  const col = document.querySelector(".tl-actual"); if (!col || col.dataset.actDay !== iso(TODAY)) return;
  loadActual(TODAY);
}
