// Loading, saving and events.
(() => {
  const { esc, date } = DSUI, $ = (id) => document.getElementById(id), app = $("app"), V = BurdenView;
  const S = { tab: "sum", span: "14", shown: 30, stats: null, points: { models: [], rows: [] }, checks: {}, labels: {}, prefs: {}, trials: [], weights: { back: LabStats.START.back, usd: LabStats.START.usd } };
  const TABS = [{ value: "sum", label: "まとめ" }, { value: "compare", label: "モデル" }, { value: "work", label: "仕事" }, { value: "reward", label: "報酬関数" }, { value: "pattern", label: "パターン" }, { value: "trial", label: "実験" }, { value: "records", label: "記録" }];
  const PANES = { work: LabWork.draw, reward: LabReward.draw, pattern: LabPattern.draw, trial: LabTrial.draw };
  let tabs;
  // The measured turns of the chosen period
  S.rows = () => { const first = new Date(`${S.stats.spans[S.span].daily[0].day}T00:00`) / 1000; return S.points.rows.filter((r) => r[0] >= first); };

  const read = () => Promise.all([DayShirube.call("store.get", { group: "stats", key: "latest" }), DayShirube.call("store.get"), DayShirube.call("store.get", { group: "stats", key: "points" })]);
  function take([stats, raw, points]) { S.stats = stats; if (points) S.points = points; own(raw); }
  function own(raw) { S.checks = raw?.checks || {}; S.labels = raw?.labels || {}; S.prefs = raw?.prefs || {}; S.trials = raw?.trials || []; }

  function draw() {
    if (S.stats) LabWork.apply(S);
    const s = S.stats, at = s && new Date(s.at);
    $("at").textContent = at ? `${date.mdw(date.iso(at))} ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")} の集計${s.on ? "" : "・計測はオフ"}` : "";
    const any = s?.turns.length, needs = S.tab !== "trial";
    $("filter").hidden = !any || !needs;
    if (!s) app.innerHTML = DSUI.empty({ title: "まだ集計していません", body: "この PC に残っている計測の記録から、AI の返事を読む・直す・呼び戻される手間をまとめます", button: { label: "AI に集計を頼む", data: { ask: "計測を集計して" } } });
    else if (!any) app.innerHTML = s.on ? DSUI.empty({ title: "計測は始まっています", body: "チャットで AI に頼むと、読むのにかかった時間と割り込みがここにたまります" })
      : DSUI.empty({ title: "計測がオフです", body: "オンにすると、チャットで AI に頼むたびに時間と割り込みを記録します", button: { label: "AI にオンを頼む", data: { ask: "手間の計測をオンにして" } } });
    else if (needs && !s.spans[S.span].now.n) app.innerHTML = DSUI.empty({ title: "この期間に測れた送信はありません", body: "期間を長くするか、返事を画面で読んだあとに開き直してください" });
    else app.innerHTML = (PANES[S.tab] || V[S.tab])(S);
  }

  async function check(job) {
    const t = S.stats.turns.find((x) => x.job === job), old = S.checks[job];
    if (!t) return;
    const put = (change) => save("checks", change, {});
    await DSUI.dialog({
      title: "実測を入れる", ok: "保存",
      fields: [{ row: [{ name: "min", label: "分", type: "number", min: 0, max: 600, value: old ? Math.floor(old.real / 60) : 0 }, { name: "sec", label: "秒", type: "number", min: 0, max: 59, value: old ? old.real % 60 : 0 }] },
        { name: "backs", label: "割り込みの回数", type: "number", min: 0, max: 50, value: old ? old.backs : 0, hint: "2分以上離れたあと、この会話のために戻った回数" }],
      onSave: async (v) => {
        const real = Number(v.min || 0) * 60 + Number(v.sec || 0);
        if (!real) throw new Error("かかった時間を入れてください");
        await put((c) => { c[job] = { real, backs: Number(v.backs || 0), measured: t.read + t.compose, measured_backs: t.backs, at: date.today() }; });
        draw(); DSUI.toast("保存しました。結果は上の「ストップウォッチとの照合」に出ます");
      },
      ...(old ? { more: { label: "削除", danger: true, confirm: "この実測を削除しますか？" }, onMore: async () => { await put((c) => { delete c[job]; }); draw(); } } : {}),
    });
  }
  // Read again just before writing, so a line the AI added meanwhile is never lost.
  async function save(key, change, empty) {
    for (let i = 0; ; i++) {
      const raw = await DayShirube.call("store.get"), value = JSON.parse(JSON.stringify(raw || { v: 1 }));
      change(value[key] ||= structuredClone(empty));
      try { await DayShirube.call("store.set", { value, expected: raw }); own(value); return; } catch (e) { if (i > 1) throw e; }
    }
  }

  async function answer(key, change) {
    try { await save("prefs", (prefs) => change(prefs[key] ||= []), {}); draw(); } catch (e) { DSUI.toast(`保存できませんでした: ${e.message}`, { kind: "err" }); }
  }

  let tip;
  function point(e) {
    const el = e.target.closest?.("[data-point]");
    tip?.remove(); tip = null;
    if (!el) return;
    const [head, ...lines] = JSON.parse(el.dataset.point), r = el.getBoundingClientRect();
    tip = Object.assign(document.createElement("div"), { className: "ab-tip", innerHTML: `<b>${esc(head)}</b>${lines.map(esc).join("<br>")}` });
    document.body.append(tip);
    const x = Math.min(Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2), innerWidth - tip.offsetWidth - 8), y = r.top - tip.offsetHeight - 6;
    tip.style.left = `${x + scrollX}px`; tip.style.top = `${(y < 4 ? r.bottom + 6 : y) + scrollY}px`;
  }
  for (const ev of ["pointerover", "focusin"]) document.addEventListener(ev, point);
  document.addEventListener("pointerleave", () => { tip?.remove(); tip = null; });
  app.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b?.dataset.check) check(b.dataset.check);
    else if (b?.dataset.ask) DSUI.chat(b.dataset.ask);
    else if (b?.dataset.go) { S.tab = b.dataset.go; tabs.set(S.tab); draw(); scrollTo(0, 0); }
    else if (b?.dataset.chat) DSUI.openDoc(`chat:${b.dataset.chat}`).catch((e) => DSUI.toast(`開けませんでした: ${e.message}`, { kind: "err" }));
    else if (b?.dataset.label) LabWork.edit(S, b.dataset.label, save).then(draw);
    else if (b?.dataset.right) { const t = S.stats.turns.find((x) => x.job === b.dataset.right); save("labels", (all) => { all[t.job] = { role: t.role, kind: t.kind }; }, {}).then(draw, (e) => DSUI.toast(`保存できませんでした: ${e.message}`, { kind: "err" })); }
    else if (b?.dataset.trial) LabTrial.edit(S.trials.find((t) => t.id === b.dataset.trial), save).then(draw);
    else if (b?.dataset.pref) answer(b.dataset.pref, (all) => all.push({ x: Number(b.dataset.x), yes: !!b.dataset.yes, at: date.today() }));
    else if (b?.dataset.unpref) answer(b.dataset.unpref, (all) => all.pop());
    else if (b?.dataset.try) { const k = b.dataset.try; S.weights[k] = Math.min(60, Math.round(LabStats.belief(k, S.prefs[k] || []).mid)); draw(); scrollTo(0, 0); }
    else if (b?.id === "w-reset") { S.weights = { back: LabStats.START.back, usd: LabStats.START.usd }; draw(); }
    else if (b && "more" in b.dataset) { S.shown += 50; draw(); }
  });

  app.addEventListener("change", (e) => {
    const key = e.target.dataset?.weight, v = Number(e.target.value);
    if (!key || !(v >= 0)) return;
    S.weights[key] = Math.min(60, v); $("ranked").innerHTML = LabReward.ranked(S);   // only the result, so that the field keeps its focus
  });

  // New numbers while the screen is open: redraw only when the summary changed and nobody is typing.
  setInterval(async () => {
    if (document.hidden || document.querySelector("dialog[open]")) return;
    try { const next = await read(); if (next[0]?.at !== S.stats?.at) { take(next); draw(); } } catch { /* the next round tries again */ }
  }, 20000);

  async function start() {
    app.innerHTML = DSUI.loading("stats");
    try { take(await read()); draw(); } catch (e) {
      app.innerHTML = DSUI.empty({ title: "読み込めませんでした", body: e.message, button: { label: "再試行", data: { again: "" } } });
      app.querySelector("[data-again]").onclick = start;
    }
  }
  (async () => {
    await DSUI.theme();
    tabs = DSUI.tabs($("tabs"), { value: S.tab, items: TABS, onChange: (v) => { S.tab = v; if (S.stats) draw(); scrollTo(0, 0); } });
    DSUI.seg($("span"), { value: S.span, items: [["7", "7日"], ["14", "14日"], ["30", "30日"], ["90", "90日"]].map(([value, label]) => ({ value, label })), onChange: (v) => { S.span = v; if (S.stats) draw(); } });
    start();
  })();
})();
