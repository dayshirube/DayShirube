/* 勤怠パック: 月の勤怠（日ごとの出勤・退勤・休憩・実働・残業・場所）と、1日分を直すダイアログ。 */
"use strict";
window.ATMonth = (() => {
  const { t: tr, esc } = DSUI, { iso, parse: pd } = DSUI.date;
  const { A, PLACES, KINDS, hmText, worked, leaveOn, todayIso } = AT;
  let month = todayIso().slice(0, 7);

  const daysOf = (ym) => {
    const [y, m] = ym.split("-").map(Number), n = new Date(y, m, 0).getDate();
    return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`);
  };
  const shift = (ym, by) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + by, 1); return iso(d).slice(0, 7); };
  const label = (ym) => { const [y, m] = ym.split("-").map(Number); return uiLanguage === "ja" ? `${y}年${m}月` : new Date(y, m - 1, 1).toLocaleDateString(uiLocale(), { year: "numeric", month: "long" }); };

  function rows() {
    const s = A.state, limit = (s.settings.dayHours || 8) * 60, today = todayIso();
    return daysOf(month).map((date) => {
      const day = s.days[date] || {}, w = worked(day, date);
      const leaves = leaveOn(date).filter((x) => x.status === "approved");
      return { date, day, w, over: day.in && (day.out || date === today) ? Math.max(0, w.work - limit) : 0, leaves,
        work: isWork(pd(date)), future: date > today, open: day.in && !day.out && date < today };
    });
  }

  function render() {
    const list = rows();
    const used = list.filter((r) => r.day.in);
    const total = used.reduce((n, r) => n + r.w.work, 0), over = used.reduce((n, r) => n + r.over, 0);
    const count = (key) => list.filter((r) => r.day.place === key && r.day.in).length;
    const leaveDays = list.filter((r) => r.leaves.length).length;
    const kpis = [["出勤日数", `${used.length}<small>${tr("日")}</small>`], ["実働", hmText(total)], ["残業", hmText(over)],
      ["出社 / 在宅", `${count("office")}<small>/</small>${count("home")}`], ["休暇", `${leaveDays}<small>${tr("日")}</small>`]];
    const body = list.map((r) => {
      const d = pd(r.date), dow = DSUI.date.weekday(d);
      const place = r.day.place ? `<span class="at-place-tag">${AT.placeIcon(r.day.place)}${tr(PLACES[r.day.place][0])}${r.day.placeNote ? `<small>${esc(r.day.placeNote)}</small>` : ""}</span>` : "";
      const leave = r.leaves.map((x) => `<span class="at-tag at-tag-leave">${tr(KINDS[x.kind])}</span>`).join("");
      const cls = [r.work ? "" : "is-off", r.date === todayIso() ? "is-today" : "", r.future ? "is-future" : "", r.open ? "is-open" : ""].join(" ");
      return `<tr class="${cls}" data-at-day="${r.date}" tabindex="0" title="${esc(tr("押すと直せます"))}">
        <th scope="row">${Number(r.date.slice(8))}<small>${esc(dow)}</small></th>
        <td>${place}${leave}</td>
        <td class="num">${esc(r.day.in || "")}</td><td class="num">${r.open ? `<span class="at-tag at-tag-warn">${tr("未打刻")}</span>` : esc(r.day.out || "")}</td>
        <td class="num">${r.day.in && r.w.rest ? hmText(r.w.rest) : ""}</td><td class="num"><b>${r.day.in ? hmText(r.w.work) : ""}</b></td>
        <td class="num ${r.over ? "at-over" : ""}">${r.over ? hmText(r.over) : ""}</td><td class="at-note">${esc(r.day.note || "")}</td></tr>`;
    }).join("");
    return `<div class="at-month">
      <div class="at-month-head"><div class="at-monthnav"><button type="button" class="icon-btn sm" data-at-month="-1" aria-label="${tr("前の月")}">${I.left}</button>
        <h2>${esc(label(month))}</h2><button type="button" class="icon-btn sm" data-at-month="1" aria-label="${tr("次の月")}">${I.right}</button>
        ${month !== todayIso().slice(0, 7) ? `<button type="button" class="btn sm" data-at-month="0">${tr("今月")}</button>` : ""}</div>
        <button type="button" class="btn sm" data-at-copy-month>${I.copy}${tr("表をコピー")}</button></div>
      <div class="at-kpis">${kpis.map(([k, v]) => `<div><span>${tr(k)}</span><b>${v}</b></div>`).join("")}</div>
      <div class="panel at-table-wrap"><table class="at-table"><thead><tr><th>${tr("日")}</th><th>${tr("場所・休暇")}</th><th class="num">${tr("出勤")}</th><th class="num">${tr("退勤")}</th>
        <th class="num">${tr("休憩")}</th><th class="num">${tr("実働")}</th><th class="num">${tr("残業")}</th><th>${tr("メモ")}</th></tr></thead><tbody>${body}</tbody></table></div>
      <p class="at-foot">${tr("残業は1日の勤務時間（{h}時間）を超えた分。会社の勤怠システムと月末に照らし合わせるときは「表をコピー」で表計算に貼れます。", { h: AT.num(A.state.settings.dayHours || 8) })}</p></div>`;
  }

  // 表計算に貼れる形（タブ区切り）。
  function tsv() {
    const head = ["日付", "場所", "出勤", "退勤", "休憩", "実働", "残業", "休暇", "メモ"].map((x) => tr(x)).join("\t");
    return [head, ...rows().filter((r) => r.day.in || r.day.place || r.leaves.length).map((r) => [r.date, r.day.place ? tr(PLACES[r.day.place][0]) : "", r.day.in || "", r.day.out || "",
      r.day.in ? hmText(r.w.rest) : "", r.day.in ? hmText(r.w.work) : "", r.over ? hmText(r.over) : "", r.leaves.map((x) => tr(KINDS[x.kind])).join(" "), (r.day.note || "").replace(/\s+/g, " ")].join("\t"))].join("\n");
  }

  // 1日分を直す（打刻の忘れ・間違い）。保存に失敗したら、書いた値とエラーを残して開き直す。
  async function edit(date) {
    const day = A.state.days[date] || {};
    const breaks = [...(day.breaks || []), {}, {}].slice(0, Math.max(2, (day.breaks || []).length + 1));
    const d = pd(date);
    let values = { in: day.in || "", out: day.out || "", place: day.place || "", note: day.note || "" };
    breaks.forEach((b, i) => { values["bs" + i] = b.start || ""; values["be" + i] = b.end || ""; });
    let error = "";
    for (;;) {
      const v = await DSUI.dialog({ title: `${DSUI.date.mdw(d)}${tr("の勤怠を直す")}`, ok: tr("保存"), values, error,
        more: day.in ? { label: tr("出退勤を消す"), danger: true } : null,
        fields: [
          { row: [{ name: "in", label: tr("出勤"), type: "time" }, { name: "out", label: tr("退勤"), type: "time" }] },
          ...breaks.map((_, i) => ({ row: [{ name: "bs" + i, label: tr("休憩の始まり"), type: "time" }, { name: "be" + i, label: tr("休憩の終わり"), type: "time" }] })),
          { name: "place", label: tr("場所"), type: "select", options: [{ value: "", label: "—" }, ...Object.entries(PLACES).map(([k, [n]]) => ({ value: k, label: tr(n) }))] },
          { name: "note", label: tr("メモ"), placeholder: tr("例: 打刻を忘れたので後から入力") },
        ] });
      if (!v) return;
      let fields;
      if (v.$more) {
        if (!(await DSUI.confirm(tr("{d} の出勤・退勤・休憩を消しますか？", { d: DSUI.date.md(d) }), { body: tr("場所とメモは残ります"), ok: tr("消す"), danger: true }))) { values = v; continue; }
        fields = { in: "", out: "", breaks: [], place: day.place || "", note: day.note || "" };
      } else {
        fields = { in: v.in, out: v.out, place: v.place, note: v.note.slice(0, 200),
          breaks: breaks.map((_, i) => ({ start: v["bs" + i], end: v["be" + i] })).filter((b) => b.start) };
      }
      try { await AT.save("day", { date, ...fields }); AT.rerender(); DSUI.toast(tr("{d} の勤怠を保存しました", { d: DSUI.date.md(d) })); return; }
      catch (e) { values = v; error = e.message; }
    }
  }

  function bind(root) {
    root.querySelectorAll("[data-at-month]").forEach((b) => b.onclick = () => {
      const by = Number(b.dataset.atMonth);
      month = by ? shift(month, by) : todayIso().slice(0, 7);
      AT.rerender();
    });
    root.querySelector("[data-at-copy-month]")?.addEventListener("click", () => DSUI.copy(tsv(), tr("{m} の勤怠をコピーしました", { m: label(month) })));
    root.querySelectorAll("[data-at-day]").forEach((row) => {
      row.onclick = () => edit(row.dataset.atDay);
      row.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); edit(row.dataset.atDay); } };
    });
  }
  return { render, bind, edit };
})();
