// Loading, saving and events.
(() => {
  const { esc, date } = DSUI, C = Coach, $ = (id) => document.getElementById(id);
  const S = { tab: "now", span: 14, ai: "", by: "model", order: "time", open: null, trace: null, work: null, days: [], latest: null, plans: [], raw: null };
  const app = $("app");
  let tabs;

  async function load() {
    const [latest, history, work, raw] = await Promise.all([
      DayShirube.call("store.get", { group: "usage", key: "latest" }), DayShirube.call("store.get", { group: "usage", key: "history" }), DayShirube.call("store.get", { group: "usage", key: "work" }), DayShirube.call("store.get")]);
    Object.assign(S, { latest, work, days: history?.days || [], raw, plans: raw?.plans || [] });
  }
  // Read again just before writing, so a line the AI added meanwhile is never lost.
  async function save(change) {
    for (let i = 0; ; i++) {
      const raw = await DayShirube.call("store.get"), value = JSON.parse(JSON.stringify(raw || { v: 1, plans: [] }));
      value.plans ||= [];
      change(value.plans);
      try {
        await DayShirube.call("store.set", { value, expected: raw });
        S.raw = value; S.plans = value.plans;
        return;
      } catch (e) { if (i) throw e; }
    }
  }
  const fail = (e) => DSUI.toast(`保存できませんでした: ${e.message}`, { kind: "err" });

  function head() {
    const live = S.plans.filter((p) => p.state === "trying" || p.state === "idea").length;
    tabs = DSUI.tabs($("tabs"), { value: S.tab, items: [{ value: "now", label: "いま" }, { value: "review", label: "見直し" }, { value: "share", label: "任せ方" }, { value: "try", label: "試す", count: live || undefined }, { value: "learn", label: "学び" }], onChange: go });
    const at = S.latest && new Date(S.latest.at), old = at && Date.now() - at > 26 * 36e5;
    $("at").innerHTML = at ? `${esc(date.mdw(date.iso(at)))} ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")} の集計${old ? ` <button type="button" class="ds-btn sm ghost" data-ask="refresh">AI に更新を頼む</button>` : ""}` : "";
  }
  function draw() {
    $("filter").hidden = !S.latest || S.open || !["now", "review", "share"].includes(S.tab);
    if (!S.latest) { app.innerHTML = DSUI.empty({ title: "まだ集計していません", body: "会話履歴の利用は初期オフです。「設定 → AI」で許可すると、この PC の Claude Code と Codex の記録から使用量と代金の目安を出せます。", button: { label: "AI に集計を頼む", data: { ask: "refresh" } } }); return; }
    if (S.open) {
      app.innerHTML = CoachFlow.flow(S);
      DSUI.seg($("order"), { value: S.order, items: [{ value: "time", label: "時間順" }, { value: "cost", label: "代金順" }], onChange: (v) => { S.order = v; const y = scrollY; draw(); scrollTo(0, y); } });
      return;
    }
    app.innerHTML = { now: CoachView.now, review: CoachView.review, share: CoachFlow.share, try: CoachView.trying, learn: CoachView.learned }[S.tab](S);
    const by = $("by");
    if (by) DSUI.seg(by, { value: S.by, items: [{ value: "model", label: "モデル" }, { value: "folder", label: "フォルダ" }, { value: "tool", label: "道具" }], onChange: (v) => { S.by = v; $("rank").innerHTML = CoachView.breakdown(S); } });
  }
  function go(tab) { S.tab = tab; S.open = null; draw(); scrollTo(0, 0); }
  let listAt = 0;
  async function open(id) {
    const x = S.latest.sessions.find((v) => v.id === id);
    listAt = scrollY;
    app.innerHTML = DSUI.loading("stats");
    $("filter").hidden = true;
    scrollTo(0, 0);
    try {
      const trace = await DayShirube.call("store.get", { group: "traces", key: id });
      if (S.tab !== "now") return;   // another tab was opened meanwhile
      if (!trace) throw Error("この会話の流れは、次の集計で作り直されます");
      Object.assign(S, { open: x, trace, order: "time" });
    } catch (e) { DSUI.toast(e.message, { kind: "warn" }); }
    draw();
  }
  function back() { S.open = S.trace = null; draw(); scrollTo(0, listAt); }
  // A request is filled in when it is opened: long conversations have thousands of steps.
  document.addEventListener("toggle", (e) => {
    const d = e.target;
    if (d.dataset?.turn && d.open && !d.lastElementChild.innerHTML) d.lastElementChild.innerHTML = CoachFlow.runs(S, +d.dataset.turn);
  }, true);

  const ais = () => [...new Set(S.days.filter((r) => r.cost >= .5).map((r) => r.ai))];
  async function edit(plan, state) {
    const isNew = !S.plans.some((p) => p.id === plan.id);
    await DSUI.dialog({
      title: isNew ? "試すことを決める" : "直す", ok: state === "trying" && isNew ? "今日から試す" : "保存",
      fields: [{ name: "title", label: "試すこと", required: true, maxlength: 80 }, { name: "how", label: "やり方", rows: 2, maxlength: 300 },
        { row: [{ name: "ai", label: "対象の AI", type: "select", options: [{ value: "", label: "すべて" }, ...ais().map((a) => ({ value: a, label: a }))] },
          { name: "measure", label: "効果を見る数字", type: "select", options: Object.entries(C.MEASURES).map(([value, m]) => ({ value, label: m.label })) }] },
        ...(isNew ? [] : [{ name: "learned", label: "学んだこと", rows: 2, maxlength: 300 }])],
      values: plan,
      ...(isNew ? {} : { more: { label: "削除", danger: true, confirm: "この記録を削除しますか？" }, onMore: async () => { await save((ps) => { const i = ps.findIndex((p) => p.id === plan.id); if (i >= 0) ps.splice(i, 1); }); } }),
      onSave: async (v) => {
        await save((ps) => {
          const now = ps.find((p) => p.id === plan.id);
          if (now) Object.assign(now, v); else ps.push({ ...plan, ...v, state, start: date.today() });
        });
        return true;
      },
    });
    head(); draw();
  }
  async function move(id, state) {
    const before = JSON.parse(JSON.stringify(S.plans.find((p) => p.id === id)));
    const put = (next) => save((ps) => { const i = ps.findIndex((p) => p.id === id); if (i >= 0) ps[i] = next(ps[i]); });
    const r = S.latest.plans?.[id];
    await put((p) => ({ ...p, state, ...(state === "trying" ? { start: date.today() } : { end: date.today(), result: r ? { before: r.before, after: r.after, verdict: r.verdict, days: r.days } : undefined }) }));
    head(); draw();
    DSUI.toast({ trying: "今日から比べます", kept: "「学び」に残しました", dropped: "やめたこととして残しました" }[state], { undo: () => put(() => before).then(() => { head(); draw(); }).catch(fail) });
  }

  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-go],button[data-open],button[data-back],button[data-try],button[data-edit],button[data-state],button[data-apply],button[data-ask]");
    if (!b) return;
    const d = b.dataset;
    try {
      if (d.open) await open(d.open);
      else if ("back" in d) back();
      else if (d.go) { tabs.set(d.go); go(d.go); }
      else if (d.try) { const p = CoachFlow.PARTS.find((x) => x.key === d.try), f = p ? { how: p.how, measure: p.key } : C.FINDINGS.find((x) => x.key === d.try); await edit({ id: `p${Date.now().toString(36)}`, title: f.how.split("。")[0], how: f.how, why: "", ai: S.ai, measure: f.measure, by: "me" }, "trying"); }
      else if (d.edit) await edit(S.plans.find((p) => p.id === d.edit));
      else if (d.state) await move(d.id, d.state);
      else if (d.apply) { const p = S.plans.find((x) => x.id === d.apply); await DSUI.chat(`トークンの見直しの「${p.title}」（${p.id}）を、ルールや設定に入れて試し始めて。変える場所と文を先に見せて。`, { beside: true }); }
      else if (d.ask) await DSUI.chat("トークンの使い方を集計し直して", { beside: true });
    } catch (err) { fail(err); }
  });

  async function start() {
    app.innerHTML = DSUI.loading("stats");
    try {
      await load();
      head();
      DSUI.seg($("span"), { value: String(S.span), items: [["7", "7日"], ["14", "14日"], ["28", "28日"]].map(([value, label]) => ({ value, label })), onChange: (v) => { S.span = +v; draw(); } });
      if (ais().length > 1) DSUI.seg($("ai"), { value: S.ai, items: [{ value: "", label: "すべて" }, ...ais().slice(0, 3).map((a) => ({ value: a, label: a }))], onChange: (v) => { S.ai = v; draw(); } });
      draw();
    } catch (e) {
      app.innerHTML = DSUI.empty({ title: "読み込めませんでした", body: e.message, button: { label: "再試行", data: { retry: "1" } } });
      app.querySelector("[data-retry]")?.addEventListener("click", start);
    }
  }
  // The numbers refresh in the background: pick them up when the person comes back.
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden || !S.latest || document.querySelector("dialog[open]")) return;
    const was = S.latest.at, plans = JSON.stringify(S.plans);
    await load().catch(() => {});
    if (S.latest && (S.latest.at !== was || JSON.stringify(S.plans) !== plans)) { head(); draw(); }
  });
  // The app hands over its colours only, so light or dark is read from the surface.
  const root = document.documentElement, probe = Object.assign(document.createElement("i"), { hidden: true });
  probe.style.color = "var(--surface)";
  document.body.append(probe);
  const shade = () => {
    const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number), mode = r + g + b < 384 ? "dark" : "light";
    if (root.dataset.theme !== mode) root.dataset.theme = mode;
  };
  new MutationObserver(shade).observe(root, { attributes: true, attributeFilter: ["style"] });
  DSUI.theme().then(() => { shade(); start(); });
})();
