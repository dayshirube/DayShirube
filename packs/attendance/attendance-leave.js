/* 勤怠パック: 休暇（有給の残り・失効・年5日、申請の一覧と状態、申請文、付与の記録と設定）。
 * 申請そのものは会社の仕組み（勤怠システム・上司へのメールや Teams）で行う。ここは記録と申請文の下書きまで。 */
"use strict";
window.ATLeave = (() => {
  const { t: tr, esc } = DSUI, { iso, parse: pd, addDays } = DSUI.date;
  const { A, KINDS, LEAVE_STATUS, num, todayIso } = AT;
  let form = { kind: "paid", from: "", to: "", hours: 2, reason: "" };
  let selected = null;   // 申請文を見ている休暇の ID

  const dateText = (s) => DSUI.date.mdw(s);
  const when = (x) => x.kind === "hourly" ? `${dateText(x.from)} ${num(x.hours)}${tr("時間")}` :
    x.to && x.to !== x.from ? `${dateText(x.from)}〜${dateText(x.to)}` : dateText(x.from);
  const daysOf = (x) => A.state.leaveDays?.[x.id] ?? 0;

  // 申請の文面（上司へのメール・チャット向け）。AI に整えてもらう前の素の形。
  function requestText(x) {
    const s = A.state.settings, to = (s.approver || "").trim();
    const d = pd(x.from), full = uiLanguage === "ja" ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${WD[d.getDay()]}）` : iso(d);
    const range = x.to && x.to !== x.from ? (() => { const e = pd(x.to); return `${full}〜${e.getMonth() + 1}月${e.getDate()}日（${WD[e.getDay()]}）`; })() : full;
    const amount = x.kind === "hourly" ? `${num(x.hours)}時間` : x.kind === "am" || x.kind === "pm" ? "半日" : `${num(daysOf(x))}日`;
    return [`件名: ${KINDS[x.kind]}の申請（${DSUI.date.md(d)}）`, "", to ? `${to}さん` : "", "お疲れさまです。", `下記のとおり${KINDS[x.kind]}を取得したく、申請いたします。`, "",
      `・日付: ${range}`, `・種類: ${KINDS[x.kind]}（${amount}）`, `・理由: ${x.reason || "私用のため"}`, "",
      "不在中の対応は事前に調整し、急ぎの連絡はチャットで受けられるようにしておきます。", "よろしくお願いいたします。"].filter((l, i) => l || i !== 2).join("\n");
  }

  function balanceCard() {
    const b = A.state.balance, s = A.state;
    if (!s.grants.length) return `<section class="panel at-bal at-bal-empty"><h3>${tr("有給の残り")}</h3>
      ${DSUI.empty({ icon: false, body: tr("付与された日と日数を入れると、残り・失効の予定・年5日の取得の進み具合を出します。"),
        button: { label: tr("付与を記録"), icon: "plus", primary: false, data: { atGrantOpen: "" } } })}</section>`;
    const grants = [...s.grants].sort((a, b) => b.date.localeCompare(a.date));
    const year = b.year ? Math.min(5, b.year.used) : 0;
    return `<section class="panel at-bal"><h3>${tr("有給の残り")}</h3>
      <div class="at-bal-num"><b>${num(b.left)}</b><span>${tr("日")}</span>${b.pending ? `<small>${tr("申請中 {n}日を引いた数", { n: num(b.pending) })}</small>` : ""}</div>
      ${b.expiring ? `<p class="at-bal-exp ${b.expiring.date <= iso(addDays(new Date(), 90)) ? "is-soon" : ""}">${I.alert}${tr("{date}に {n}日が失効", { date: dateText(b.expiring.date), n: num(b.expiring.days) })}</p>` : ""}
      ${b.year ? `<div class="at-bal-year"><div><span>${tr("年5日の取得（{from} から1年）", { from: DSUI.date.md(b.year.from) })}</span><b>${num(b.year.used)} / 5</b></div>
        <div class="at-meter" role="img" aria-label="${esc(tr("{n}日 / 5日", { n: num(b.year.used) }))}"><span style="width:${year / 5 * 100}%"></span></div></div>` : ""}
      <details class="at-grants"><summary>${tr("付与の記録 {n}件", { n: grants.length })}</summary>
        ${grants.map((g) => `<div class="at-grant"><span>${esc(dateText(g.date))}</span><b>${num(g.days)}${tr("日")}</b><button type="button" class="icon-btn sm" data-at-grant-del="${g.id}" aria-label="${esc(tr("{d} の付与を消す", { d: dateText(g.date) }))}">${I.trash}</button></div>`).join("")}</details>
      <button type="button" class="at-link" data-at-grant-open>${tr("付与と設定")}${I.right}</button></section>`;
  }

  function newForm() {
    const today = todayIso();
    const one = form.kind !== "paid" && form.kind !== "special" && form.kind !== "comp";
    return `<section class="panel at-new"><h3>${tr("休暇を申請する")}</h3>
      <div class="ds-chips at-kinds" role="group" aria-label="${tr("休暇の種類")}">${Object.entries(KINDS).map(([k, n]) => DSUI.chip({ label: tr(n), data: { atKind: k } }, form.kind === k)).join("")}</div>
      <div class="at-new-fields">
        <label>${tr(one ? "日付" : "開始日")}<input class="at-input" type="date" data-at-f="from" value="${esc(form.from || "")}" min="${iso(addDays(new Date(), -60))}"></label>
        ${one ? "" : `<label>${tr("終了日")}<input class="at-input" type="date" data-at-f="to" value="${esc(form.to || "")}" placeholder="${today}"></label>`}
        ${form.kind === "hourly" ? `<div class="at-field">${tr("時間")}${DSUI.stepper({ value: form.hours, min: 1, max: (A.state.settings.dayHours || 8) - 1, unit: tr("時間"), label: tr("時間"), data: { atF: "hours" } })}</div>` : ""}
        <label class="at-wide">${tr("理由（省くと「私用のため」）")}<input class="at-input" data-at-f="reason" maxlength="200" value="${esc(form.reason)}"></label>
      </div>
      <div class="at-new-foot"><span class="sub">${tr("下書きを作ると申請文ができます。会社の仕組みで申請したら「申請済みにする」。")}</span>
        <button type="button" class="btn primary" data-at-leave-add>${I.plus}${tr("下書きを作る")}</button></div></section>`;
  }

  function list() {
    const today = todayIso();
    const items = [...A.state.leaves].sort((a, b) => b.from.localeCompare(a.from));
    const upcoming = items.filter((x) => (x.to || x.from) >= today && !["rejected", "cancelled"].includes(x.status)).reverse();
    const past = items.filter((x) => !upcoming.includes(x));
    const row = (x) => `<button type="button" class="at-leave ${selected === x.id ? "on" : ""}" data-at-leave="${x.id}" aria-pressed="${selected === x.id}">
      <span class="at-leave-when"><b>${esc(when(x))}</b><small>${esc(tr(KINDS[x.kind]))}${KINDS[x.kind] && ["paid", "am", "pm", "hourly"].includes(x.kind) ? ` · ${num(daysOf(x))}${tr("日")}` : ""}</small></span>
      <span class="at-tag at-st-${x.status}">${tr(LEAVE_STATUS[x.status])}</span></button>`;
    return `<section class="panel at-leaves"><h3>${tr("これからの休暇")}</h3>
      ${upcoming.length ? upcoming.map(row).join("") : DSUI.empty({ title: tr("予定している休暇はありません"), icon: false })}
      ${past.length ? `<details class="at-past"><summary>${tr("過去・取り消し {n}件", { n: past.length })}</summary>${past.map(row).join("")}</details>` : ""}</section>`;
  }

  function detail() {
    const x = A.state.leaves.find((l) => l.id === selected);
    if (!x) return "";
    const next = { draft: [["requested", "申請済みにする", "primary"]], requested: [["approved", "承認された", "primary"], ["rejected", "却下された", ""]],
      approved: [], rejected: [["draft", "下書きに戻す", ""]], cancelled: [["draft", "下書きに戻す", ""]] }[x.status] || [];
    const cancel = ["draft", "requested", "approved"].includes(x.status) ? `<button type="button" class="btn sm danger" data-at-leave-set="cancelled">${tr("取り消す")}</button>` : "";
    return `<section class="panel at-detail"><div class="at-detail-head"><h3>${esc(when(x))} ${esc(tr(KINDS[x.kind]))}</h3><span class="at-tag at-st-${x.status}">${tr(LEAVE_STATUS[x.status])}</span></div>
      <pre class="at-letter" data-at-letter>${esc(requestText(x))}</pre>
      <div class="at-detail-act"><button type="button" class="btn sm" data-at-letter-copy>${I.copy}${tr("文面をコピー")}</button>
        <button type="button" class="btn sm" data-at-letter-ai>${I.spark}${tr("AI に整えてもらう")}</button>
        <span style="flex:1"></span>${next.map(([st, label, cls]) => `<button type="button" class="btn sm ${cls}" data-at-leave-set="${st}">${tr(label)}</button>`).join("")}${cancel}
        ${x.status === "draft" ? `<button type="button" class="icon-btn sm" data-at-leave-del aria-label="${tr("下書きを消す")}" title="${tr("下書きを消す")}">${I.trash}</button>` : ""}</div></section>`;
  }

  function render() {
    if (!selected) selected = A.state.leaves.filter((x) => (x.to || x.from) >= todayIso() && !["rejected", "cancelled"].includes(x.status)).sort((a, b) => a.from.localeCompare(b.from))[0]?.id || null;
    return `<div class="at-leave-grid"><div class="at-leave-main">${newForm()}${detail()}</div><div class="at-leave-side">${balanceCard()}${list()}</div></div>`;
  }

  // 付与を足すのと設定（1日の勤務時間・申請の宛名）。付与の記録の一覧と消すのは、有給の残りのカード（balanceCard）で。
  async function grants() {
    const s = A.state;
    let values = { grantDate: "", days: null, dayHours: s.settings.dayHours || 8, approver: s.settings.approver || "" }, error = "";
    for (;;) {
      const v = await DSUI.dialog({ title: tr("有給の付与と設定"), ok: tr("保存"), values, error, focus: s.grants.length ? "dayHours" : "grantDate",
        validate: (x) => !x.grantDate !== (x.days == null) ? tr("付与日と日数は両方入れてください") : "",
        fields: [
          { row: [{ name: "grantDate", label: tr("付与日"), type: "date" }, { name: "days", label: tr("日数"), type: "number", placeholder: "10" }] },
          { row: [{ name: "dayHours", label: tr("1日の勤務時間"), type: "number" }, { name: "approver", label: tr("申請の宛名"), placeholder: tr("例: 田中") }] },
        ],
        body: tr("付与を足すときは付与日と日数を入れます。付与日から2年で失効します。前の年度からの繰り越しは、その付与日で記録してください。") });
      if (!v) return;
      try {
        if (v.grantDate) await AT.save("grant-add", { grantDate: v.grantDate, days: v.days });
        await AT.save("settings", { dayHours: v.dayHours, approver: v.approver.slice(0, 40) });
        AT.rerender(); DSUI.toast(tr(v.grantDate ? "付与を記録しました" : "設定を保存しました")); return;
      } catch (e) { values = v; error = e.message; }
    }
  }

  // 有給の残りのカード（今日・休暇の両方の画面に出る）のボタン。
  function bindBalance(root) {
    root.querySelectorAll("[data-at-grant-open]").forEach((b) => b.onclick = grants);
    root.querySelectorAll("[data-at-grant-del]").forEach((b) => b.onclick = async () => {
      const g = A.state.grants.find((x) => x.id === b.dataset.atGrantDel); if (!g) return;
      if (!(await DSUI.confirm(tr("{d} の付与（{n}日）を消しますか？", { d: dateText(g.date), n: num(g.days) }), { ok: tr("消す"), danger: true }))) return;
      try { await AT.save("grant-delete", { id: g.id }); AT.rerender(); } catch (e) { DSUI.toast(e.message, { kind: "err" }); }
    });
  }

  // 申請文をチャットの下書きに入れて開く（送るのは本人）。
  function toChat(x) {
    const text = `/draft ${tr("この休暇の申請文を、宛先との関係に合わせて整えてください。")}\n\n${requestText(x)}`;
    DSUI.chat(text, { draft: true });
  }

  function bind(root) {
    root.querySelectorAll("[data-at-kind]").forEach((b) => b.onclick = () => { form.kind = b.dataset.atKind; AT.rerender(); });
    root.querySelectorAll("[data-at-f]").forEach((input) => input.oninput = () => {
      const key = input.dataset.atF; form[key] = key === "hours" ? Number(input.value) : input.value;
      if (key === "from" && form.to && form.to < form.from) { form.to = ""; const to = root.querySelector('[data-at-f="to"]'); if (to) to.value = ""; }
    });
    root.querySelector("[data-at-leave-add]")?.addEventListener("click", async (e) => {
      const button = e.currentTarget;
      if (!form.from) { DSUI.toast(tr("日付を選んでください"), { kind: "err" }); root.querySelector('[data-at-f="from"]')?.focus(); return; }
      button.disabled = true;
      try {
        const res = await AT.save("leave-add", { kind: form.kind, from: form.from, to: form.to || null, reason: form.reason, ...(form.kind === "hourly" ? { hours: form.hours } : {}) });
        selected = res.made?.id || selected;
        form = { ...form, from: "", to: "", reason: "" };
        AT.rerender();
        DSUI.toast(tr("下書きを作りました。文面を確かめて申請してください"));
      } catch (ex) { button.disabled = false; DSUI.toast(ex.message, { kind: "err" }); }
    });
    root.querySelectorAll("[data-at-leave]").forEach((b) => b.onclick = () => { selected = b.dataset.atLeave; AT.rerender(); });
    const x = A.state.leaves.find((l) => l.id === selected);
    if (!x) return;
    root.querySelector("[data-at-letter-copy]")?.addEventListener("click", () => DSUI.copy(requestText(x), tr("申請文をコピーしました")));
    root.querySelector("[data-at-letter-ai]")?.addEventListener("click", () => toChat(x));
    root.querySelectorAll("[data-at-leave-set]").forEach((b) => b.onclick = async () => {
      const st = b.dataset.atLeaveSet;
      if (st === "cancelled" && !(await DSUI.confirm(tr("{w} の休暇を取り消しますか？", { w: when(x) }), { ok: tr("取り消す"), danger: true }))) return;
      try { await AT.save("leave-set", { id: x.id, status: st }); AT.rerender(); DSUI.toast(tr("「{s}」にしました", { s: tr(LEAVE_STATUS[st]) })); }
      catch (e) { DSUI.toast(e.message, { kind: "err" }); }
    });
    root.querySelector("[data-at-leave-del]")?.addEventListener("click", async () => {
      if (!(await DSUI.confirm(tr("{w} の下書きを削除しますか？", { w: when(x) }), { ok: tr("削除する"), danger: true }))) return;
      try { await AT.save("leave-delete", { id: x.id }); selected = null; AT.rerender(); } catch (e) { DSUI.toast(e.message, { kind: "err" }); }
    });
  }
  return { render, bind, bindBalance, when, grants, balanceCard, select(id) { selected = id; } };
})();
