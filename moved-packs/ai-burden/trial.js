// The trial tab: one change to how the AI is used, and the 14 days before it against the 14 days after it.
const LabTrial = (() => {
  const { esc, date } = DSUI, V = BurdenView, L = LabStats;
  const show = (m, v) => (L.METRICS[m].unit === "time" ? V.time(v) : L.METRICS[m].unit === "usd" ? V.usd(v) : `${v.toFixed(1)}回`);
  const signed = (m, v) => `${v < 0 ? "−" : "＋"}${show(m, Math.abs(v))}`;
  const STATE = { less: "減った", more: "増えた", unclear: "まだ分からない", few: "記録が不足" };

  function draw(S) {
    const bar = `<div class="ds-bar"><button type="button" class="ds-btn primary" data-trial="new">実験を始める</button><button type="button" class="ds-btn" data-ask="AI 研究室の計測を集計して、負担を減らす実験の案を2つ出して">AI に案を頼む</button></div>`;
    if (!S.trials.length) return DSUI.empty({ title: "まだ実験がありません", body: "AI の使い方を1つ変えて、負担・割り込み・代金が減ったかを前の14日と比べます", button: { label: "実験を始める", data: { trial: "new" } } });
    return bar + [...S.trials].sort((a, b) => !!a.end - !!b.end || b.start - a.start).map((t) => card(S, t)).join("");
  }
  function card(S, t) {
    const x = L.trial(S.points.rows, t), sides = [["始める前", x.before], ["始めた後", x.after]], top = Math.max(1e-9, ...sides.map(([, s]) => s?.high || s?.mean || 0)) * 1.04;
    const day = (at) => date.mdw(date.iso(new Date(at * 1000)));
    const why = x.state === "few" ? `前後とも${L.MIN_CHATS}会話たまると判定します` : `差は ${signed(t.metric, x.diff)}（95%の範囲 ${signed(t.metric, x.low)}〜${signed(t.metric, x.high)}）`;
    return `<div class="ds-card"><div class="ds-bar"><h2 class="ds-h">${esc(t.title)}</h2><span class="ds-tag">${t.end ? "終了" : "実施中"}</span><span class="ds-spacer"></span><button type="button" class="ds-btn sm ghost" data-trial="${esc(t.id)}">${t.end ? "直す" : "直す・終える"}</button></div>
      ${t.why ? `<p>予想: ${esc(t.why)}</p>` : ""}
      <p><b>${esc(L.METRICS[t.metric].label)}: ${STATE[x.state]}</b>　${why}</p>
      <div class="ab-rows">${sides.map(([name, s]) => `<div class="ab-row ab-model"><div class="ab-name">${name}<small>${s ? `送信 ${s.n}回・会話 ${s.chats}件` : "記録なし"}</small></div>${s ? `<div class="ab-range${s.low == null ? " few" : ""}">${s.low == null ? "" : `<i style="left:${(s.low / top) * 100}%;width:${((s.high - s.low) / top) * 100}%"></i>`}<b style="left:${(s.mean / top) * 100}%"></b></div><div class="n"><b>${show(t.metric, s.mean)}</b></div>` : "<span></span><span></span>"}</div>`).join("")}</div>
      ${t.learned ? `<p>分かったこと: ${esc(t.learned)}</p>` : ""}
      <p class="ab-note">${day(t.start)} から${t.end ? ` ${day(t.end)} まで` : ""}。仕事の種類が変わっただけでも数字は動きます</p></div>`;
  }

  async function edit(old, save) {
    const put = (change) => save("trials", (all) => change(all), []);
    await DSUI.dialog({
      title: old ? "実験を直す" : "実験を始める", ok: old ? "保存" : "始める",
      fields: [{ name: "title", label: "変えること", required: true, maxlength: 60, value: old?.title || "", hint: "例: 質問は最初にまとめて聞くよう頼む" },
        { name: "why", label: "予想", maxlength: 120, value: old?.why || "", hint: "例: 実行の途中で呼び戻される回数が減る" },
        { name: "metric", label: "比べる数字", type: "select", value: old?.metric || "burden", options: Object.entries(L.METRICS).map(([value, m]) => ({ value, label: m.label })) },
        ...(old ? [{ name: "learned", label: "分かったこと", maxlength: 200, value: old.learned || "" }, { name: "done", label: "この実験を終える", type: "check", value: !!old.end }] : [])],
      onSave: async (v) => {
        const now = Math.round(Date.now() / 1000), base = { title: v.title.trim(), why: (v.why || "").trim(), metric: v.metric };
        await put((all) => {
          if (!old) return void all.push({ id: `t${now.toString(36)}`, ...base, start: now, end: null, learned: "" });
          const t = all.find((x) => x.id === old.id);
          if (!t) throw new Error("この実験は、ほかの画面で削除されました");
          Object.assign(t, base, { learned: (v.learned || "").trim(), end: v.done ? t.end || now : null });
        });
      },
      ...(old ? { more: { label: "削除", danger: true, confirm: "この実験を削除しますか？" }, onMore: () => put((all) => { const i = all.findIndex((x) => x.id === old.id); if (i >= 0) all.splice(i, 1); }) } : {}),
    });
  }
  return { draw, edit };
})();
