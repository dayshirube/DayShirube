/* 勤怠パックの共通部分: 記録の読み書き・在席の状態・表示の言葉・今日の画面の小さな欄（today.side）。
 * 記録は data/attendance.json（packs/attendance/server.py）。画面のボタンは data-at-act で受け、どの画面からでも同じ処理を通す。 */
"use strict";
window.AT = (() => {
  const { t: tr, esc } = DSUI, { iso } = DSUI.date;   // 訳・日付は部品から（docs/packs.md の「部品（pack-ui）」）
  const STATUS = {
    working: { label: "勤務中", tone: "good" },
    meeting: { label: "会議中", tone: "busy" },
    focus: { label: "集中", tone: "busy" },
    break: { label: "休憩中", tone: "away" },
    away: { label: "離席中", tone: "away" },
    off: { label: "退勤", tone: "off" },
    before: { label: "勤務前", tone: "off" },
    leave: { label: "休暇", tone: "off" },
  };
  // 手で選べる状態（休憩は打刻のボタンで出入りする）
  const PICKS = ["auto", "working", "meeting", "focus", "away"];
  const PLACES = { office: ["出社", "building"], home: ["在宅", "home"], out: ["外出", "globe"], trip: ["出張", "send"] };
  const KINDS = { paid: "有給休暇", am: "午前半休", pm: "午後半休", hourly: "時間休", special: "特別休暇", comp: "代休" };
  const LEAVE_STATUS = { draft: "下書き", requested: "申請中", approved: "承認済み", rejected: "却下", cancelled: "取り消し" };
  const A = { state: null, error: "", loading: null, auto: "" };

  const todayIso = () => iso(new Date());
  const nowHm = () => { const n = new Date(); return `${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}`; };
  const toMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  const span = (a, b) => { const x = toMin(a), y = toMin(b); return y >= x ? y - x : y + 1440 - x; };
  const hmText = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
  const num = (n) => String(Math.round(n * 100) / 100);

  // 実働と休憩（分）。退勤が無い今日は今までを数える（サーバーの attendance_worked と同じ数え方）。
  function worked(day, date) {
    if (!day?.in) return { work: 0, rest: 0 };
    const end = day.out || (date === todayIso() ? nowHm() : null);
    if (!end) return { work: 0, rest: 0 };
    const total = span(day.in, end);
    let rest = 0;
    for (const b of day.breaks || []) {
      const stop = b.end || (day.out ? null : end);
      if (b.start && stop) rest += Math.min(span(b.start, stop), total);
    }
    return { work: Math.max(0, total - rest), rest };
  }
  const leaveOn = (date, s = A.state) => (s?.leaves || []).filter((x) => ["approved", "requested"].includes(x.status) && x.from <= date && date <= (x.to || x.from));

  // 在席の状態。手で選んだもの（その日だけ）→ 休暇 → 打刻 → 今日の時間割の会議 の順に決める。
  function status() {
    const s = A.state; if (!s) return "before";
    const date = todayIso(), day = s.days[date] || {};
    const p = s.presence || {};
    A.auto = "";
    if (p.status && p.status !== "auto" && p.date === date) return p.status;
    const auto = (() => {
      if (!day.in) return leaveOn(date).some((x) => x.status === "approved" && ["paid", "special", "comp"].includes(x.kind)) ? "leave" : "before";
      if (day.out) return "off";
      if ((day.breaks || []).some((b) => !b.end)) return "break";
      try { if (typeof nowState === "function" && nowState().cur?.kind === "meeting") return "meeting"; } catch {}
      return "working";
    })();
    A.auto = auto;
    return auto;
  }
  const isManual = () => { const p = A.state?.presence || {}; return p.status && p.status !== "auto" && p.date === todayIso(); };

  async function load() {
    if (!SERVED) { A.error = tr("勤怠は編集サーバーで開きます。"); return; }
    A.loading ||= (async () => {
      try { A.state = await api("/api/attendance"); A.error = ""; }
      catch (e) { A.error = tr("勤怠の記録を読み込めませんでした。 {error}", { error: e.message }); }
      finally { A.loading = null; }
    })();
    return A.loading;
  }
  async function save(action, fields = {}) {
    const result = await api("/api/attendance", { action, ...fields });
    A.state = result;
    return result;
  }
  function rerender() { if (["attendance", "today"].includes(route())) render(false); }

  const dot = (st) => `<i class="at-dot at-${STATUS[st]?.tone || "off"}" aria-hidden="true"></i>`;
  const placeIcon = (key) => I[PLACES[key]?.[1]] || I.home;

  // 打刻のボタン。状態に合わせて主な操作を1つ・補助を1つ出す。
  function punchButtons(size = "") {
    const day = A.state?.days[todayIso()] || {};
    const onBreak = (day.breaks || []).some((b) => !b.end);
    if (!day.in) return `<button type="button" class="btn primary ${size}" data-at-act="in">${I.play}${tr("出勤")}</button>`;
    if (day.out) return `<button type="button" class="btn ${size}" data-at-act="in">${I.refresh}${tr("勤務を再開")}</button>`;
    return `${onBreak
      ? `<button type="button" class="btn primary ${size}" data-at-act="back">${I.play}${tr("休憩から戻る")}</button>`
      : `<button type="button" class="btn ${size}" data-at-act="break">${I.pause}${tr("休憩")}</button>`}
      <button type="button" class="btn ${onBreak ? "" : "primary"} ${size} at-out" data-at-act="out">${I.moon}${tr("退勤")}</button>`;
  }

  // 今日の画面に出す小さな欄。勤務の時間割では右の列（today.side）、自分時間では空き時間の下（today.personal）に横長で出す。
  function mini(day, wide) {
    if (!SERVED || !same(day, TODAY)) return "";
    if (!A.state) { if (!A.loading && !A.error) load().then(() => { if (A.state && route() === "today") render(false); }); return ""; }
    const st = status(), d = A.state.days[todayIso()] || {};
    if (!isWork(TODAY) && !d.in) return "";   // 休日は、出勤したときだけ出す
    const w = worked(d, todayIso());
    const place = d.place ? `<span class="at-mini-place">${placeIcon(d.place)}${tr(PLACES[d.place][0])}${wide && d.placeNote ? `<small>${esc(d.placeNote)}</small>` : ""}</span>` : "";
    const note = wide && A.state.presence?.note ? `<span class="at-mini-note">${esc(A.state.presence.note)}</span>` : "";
    return `<section class="panel reveal at-mini ${wide ? "at-mini-wide" : ""}" style="--i:4" aria-label="${tr("勤怠")}">
      <div class="at-mini-top"><a href="#/attendance" class="at-mini-status">${dot(st)}<b>${tr(STATUS[st].label)}</b></a>${note}${place}</div>
      <div class="at-mini-time">${d.in ? `<span>${esc(d.in)}〜${esc(d.out || "")}</span><span>${tr("実働")} <b data-at-live-work>${hmText(w.work)}</b></span>` : `<span class="sub">${tr("まだ出勤していません")}</span>`}</div>
      <div class="at-mini-act">${punchButtons("sm")}</div>
    </section>`;
  }
  packSlotAdd("today.side", (day) => mini(day, false));
  packSlotAdd("today.personal", (day) => mini(day, true));

  const PUNCH_DONE = { in: "出勤しました", out: "退勤しました。お疲れさまでした", break: "休憩に入りました", back: "おかえりなさい" };
  // どの画面のボタンも、ここで受ける（今日の欄・勤怠の画面）。
  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-at-act]");
    if (!button || button.disabled) return;
    const act = button.dataset.atAct;
    if (!PUNCH_DONE[act]) return;
    button.disabled = true;
    try {
      const wasOut = !!A.state?.days[todayIso()]?.out;
      await save(act);
      rerender();
      DSUI.toast(tr(act === "in" && wasOut ? "勤務を再開しました" : PUNCH_DONE[act]));
    } catch (e) { button.disabled = false; DSUI.toast(e.message, { kind: "err" }); }
  });

  return { A, STATUS, PICKS, PLACES, KINDS, LEAVE_STATUS, todayIso, nowHm, toMin, span, hmText, num, worked, leaveOn,
    status, isManual, load, save, rerender, dot, placeIcon, punchButtons };
})();
