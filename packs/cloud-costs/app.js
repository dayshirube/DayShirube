// Cloud environments, costs and health. Data: data/pack-store/cloud-costs.json (kept by the cloud-costs skill and host.js).
(async () => {
  const { esc, yen } = DSUI;
  await DSUI.theme();
  const view = document.getElementById("view");
  // A failed first read must not leave the loading shape moving forever.
  const read = async () => {
    for (;;) {
      try { return await DayShirube.call("store.get"); }
      catch (err) {
        view.innerHTML = DSUI.empty({ title: "読み込めませんでした", body: String(err.message || err), button: { label: "再試行", data: { act: "retry" } } });
        await new Promise((go) => { view.querySelector("[data-act=retry]").onclick = go; });
        view.innerHTML = DSUI.loading?.("stats") ?? "";
      }
    }
  };
  const stored = await read();
  let data = stored;
  const useData = (value) => { data = value; CloudConfig.set(value); };
  useData(stored);
  const STATUS = { active: "支払い中", planned: "予定", free: "無料" };
  const CYCLE = { month: "月", year: "年", once: "1回" };
  const state = { tab:"home", env:CloudConfig.scopes()[0]||"", month:null, picked:new Set() };
  const projectTabs = [
    {value:"home",label:"運用概況"}, {value:"arch",label:"構成"}, {value:"resources",label:"リソース"}, {value:"cost",label:"費用"},
    {value:"monitor",label:"監視"}, {value:"health",label:"稼働状況"},
    {value:"errors",label:"エラー分析"}, {value:"release",label:"リリース"}];
  const sections=[...projectTabs.slice(0,4),{value:"usage",label:"利用量・構成案"},...projectTabs.slice(4)];
  sections.push({value:"improve",label:"改善提案"});
  const save=(value,expected)=>CloudLink.isSample()?Promise.reject(new Error("見本では保存できません。")):DayShirube.call("store.set",{value,expected});
  const improvements=CloudImprovements.create(view,()=>data,useData,save);
  const errorView=CloudErrors.create(view);
  const scopeOf=()=>state.env;
  const tabs=DSUI.tabs(document.getElementById("tabs"),{value:state.tab,items:sections,
    groups:[
      {label:"運用",values:["home","arch","resources","release"]},
      {label:"コスト",values:["cost","usage","improve"]},
      {label:"稼働・監視",values:["monitor","health","errors"]}
    ],
    onChange:v=>{state.tab=v;draw();}});
  function go(tab,app){
    if(tab==="cost"&&["home","improve","arch","resources"].includes(state.tab)){state.month=DSUI.date.today().slice(0,7);}
    state.tab=tab;
    tabs.set(tab,sections);
    draw(app);
    document.querySelector('#tabs [aria-selected=true]')?.focus();
  }
  const ops=CloudOps.create({readErrors:errorView.fetch,view,state,getData:()=>data,go,scopeOf,openEnvironment,architectureNotes,summary:()=>data?landingFor(DSUI.date.today().slice(0,7),true):""});
  function environments() {
    const items=CloudConfig.scopes().map(value=>({value,name:CloudConfig.label(value)}));
    const box=document.getElementById("scope");
    box.replaceChildren();
    if(items.length)DSUI.pick(box,{label:"環境",cap:"環境",value:state.env,items,onChange:v=>{state.env=v;draw();}});
  }
  function openEnvironment(scope){
    state.env=scope;
    environments();
    go("home");
  }
  environments();

  // Status from the PC side (host.js). Read actual amounts from our own store.
  const syncType = "cloud.sync.v1";
  let syncText = "";
  const statuses = {
    checking:"Azure の更新を確認中", current:"Azure 自動取得オン · 10時以降に前日分まで確認",
    saved:"Azure 自動取得オン · 取得済み", busy:"Azure の取得中",
    pending:"Azure の集計待ち · 自動で再確認します", retry:"Azure の再確認待ち",
    auth:"Azure の認証・権限を確認してください", account:"Azure の接続先が設定と異なるため取得を停止しました",
    setup:"自動取得は未設定です。チャットで「クラウドの環境を登録して」と頼むと始められます", cli:"Azure CLI が見つかりません。入れてログインすると自動で取得します",
    currency:"Azure の通貨が円と異なるため更新を停止しました",
    conflict:"保存内容が変わったため更新を見送りました。画面を開き直してください",
    throttle:"Azure の回数制限 · 後で自動で再確認します"
  };
  addEventListener("message", async (ev) => {
    if (ev.source !== parent || ev.data?.type !== syncType) return;
    if (CloudLink.isSample()) return;
    const status = ev.data.state;
    syncText = Object.hasOwn(statuses,status) ? statuses[status] : "Azure の更新に失敗しました。前回の値を表示しています";
    const chip = document.getElementById("syncChip");
    if (chip) chip.outerHTML=syncChip();
    if (!["saved","current"].includes(status)) return;
    const previous=data;
    try {
      const latest=await DayShirube.call("store.get");
      if (!latest || data!==previous || JSON.stringify(latest)===JSON.stringify(data)) return;
      const follow=state.month===latestMonth();
      useData(latest);
      if (follow) state.month=latestMonth();
      if(state.tab==="cost") drawCost(); else ops.refresh();
    } catch { syncText="費用を読み直せません。画面を開き直してください"; const chip=document.getElementById("syncChip"); if (chip) chip.outerHTML=syncChip(); }
  });
  parent.postMessage({type:syncType},"*");
  // One compact chip for both automatic imports; the full text is in the tooltip and on click.
  function syncChip() {
    const lines=[CloudLink.isSample()?"見本を表示中":syncText].filter(Boolean), all=lines.join(" ");
    const cls=!lines.length?"":/失敗|確認してください|未設定|見つかりません|停止|異な|競合|読み直せません/.test(all)?"bad":/待ち|中|制限/.test(all)?"wait":"ok";
    const label=!lines.length?"自動取得を確認中":cls==="bad"?"自動取得に注意":cls==="wait"?"自動取得を待機中":"自動取得オン";
    const full=[...lines,data?.updated?"手動の更新 "+data.updated:""].filter(Boolean).join("\n");
    return `<button type="button" id="syncChip" class="cc-sync ${cls}" title="${esc(full)}" aria-label="${esc(label+"。"+full)}" data-sync><i class="dot"></i>${esc(label)}</button>`;
  }

  // ---- calculations ----
  const fx = () => Number(data.fx) || 155;
  const toYen = (f) => f.currency === "USD" ? f.amount * fx() : f.amount;
  const fixedMonthly = (f) => f.cycle === "year" ? toYen(f) / 12 : f.cycle === "month" ? toYen(f) : 0;
  const fixedTotal = (planned) => (data.fixed || [])
    .filter((f) => f.status === "active" || (planned && f.status === "planned"))
    .reduce((s, f) => s + fixedMonthly(f), 0);
  const daysIn = (ym) => new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate();
  const latestMonth = () => Object.keys(data.months || {}).sort().pop();
  // Daily run rate per environment: mean of the last 3 days that have data.
  const zero = () => Object.fromEntries(CloudConfig.costKeys().map((k) => [k.key, 0]));
  const sumDay = (d) => CloudConfig.costKeys().reduce((n, k) => n + (d[k.key] || 0), 0);
  function runRate() {
    const recent = Object.keys(data.months || {}).sort().reverse().find(m=>data.months[m].daily?.length);
    const daily = data.months?.[recent]?.daily || [];
    const last = daily.slice(-3), n = last.length || 1, r = zero();
    last.forEach((d) => { for (const k in r) r[k] += (d[k] || 0) / n; });
    return r;
  }
  const aiYen = (ai) => (ai?.rows || []).reduce((a, r) => a + r.usd, 0) * fx();
  const aiThrough = (ai) => Number((ai?.through || "").slice(8)) || 0;
  // Month-end AI estimate at the pace so far. The landing card and the budget warning must agree.
  const aiForecast = (ym, v) => {
    const now = aiYen(v.m.ai), day = aiThrough(v.m.ai), days = daysIn(ym);
    return ym !== latestMonth() || v.left <= 0 || !day ? now : now * days / Math.min(days, day);
  };
  function monthView(ym) {
    const m = data.months?.[ym]; if (!m) return null;
    const actual = zero();
    (m.services || []).forEach((s) => { const k = s.env in actual ? s.env : "shared"; actual[k] += s.yen; });
    const total = Object.values(actual).reduce((a, b) => a + b, 0);
    const through = Number((m.through || "").slice(8)) || daysIn(ym), left = daysIn(ym) - through;
    const rate = ym === latestMonth() ? runRate() : zero();
    const est = {}; for (const k in actual) est[k] = actual[k] + (rate[k] || 0) * left;
    return { m, actual, total, est, estTotal: Object.values(est).reduce((a, b) => a + b, 0), through, left, rate };
  }

  // Things worth a look, computed from the data (no AI needed): cost spikes, budget, unchecked amounts, inventory changes.
  function alerts() {
    const out = [], a = data.alerts || {}, ym = latestMonth(), v = ym && monthView(ym), budget = Number(data.budget_month) || 0;
    const daily = v?.m.daily || [], sum = sumDay;
    if (daily.length >= 4) {
      // Compare with the 3 days before: a longer window flags a new environment ramping up as a spike.
      const last = daily[daily.length - 1], prev = daily.slice(-4, -1), avg = prev.reduce((x, d) => x + sum(d), 0) / prev.length;
      if (avg > 1 && sum(last) > avg * (a.spike_ratio || 2))
        out.push({ kind: "warn", text: `${DSUI.date.md(last.date)} の額 ${yen(sum(last))} が、前の ${prev.length} 日の平均 ${yen(avg)} の ${(sum(last) / avg).toFixed(1)} 倍` });
    }
    if (v && budget) {
      const total = v.estTotal + fixedTotal(false) + aiForecast(ym, v), ratio = total / budget;
      if (ratio > (a.budget_ratio || 0.8)) out.push({ kind: ratio > 1 ? "err" : "warn", text: `今月の見込み ${yen(total)} が予算の ${Math.round(ratio * 100)}%` });
    }
    const diff = inventoryDiff();
    if (diff && (diff.added.length || diff.removed.length)) out.push({ kind: "warn", text: `前回からリソースが ${diff.added.length} 件増え、${diff.removed.length} 件減りました（構成タブ）` });
    const unchecked = (data.fixed || []).filter((f) => f.verify && f.status === "active");
    if (unchecked.length) out.push({ kind: "info", text: `額が要確認の固定費: ${unchecked.map((f) => f.name).join("・")}` });
    const updated = data.updated && (Date.now() - new Date(data.updated + "T00:00:00").getTime()) / 864e5;
    if (updated > 8) out.push({ kind: "info", text: `AI の代金・利用量の更新が ${Math.floor(updated)} 日前です` });
    return out;
  }
  const alertCard = (list) => list.length ? `<div class="ds-card cc-alerts">${list.map((x) =>
    `<div class="cc-alert ${x.kind}"><span class="ds-tag ${x.kind === "info" ? "" : "warn"}">${x.kind === "err" ? "超過" : x.kind === "warn" ? "注意" : "確認"}</span>${esc(x.text)}</div>`).join("")}</div>` : "";
  function inventoryDiff() {
    const inv = data.inventory; if (!inv?.current || !inv.previous) return null;
    const now = new Set(inv.current.items), was = new Set(inv.previous.items);
    return { added: [...now].filter((x) => !was.has(x)), removed: [...was].filter((x) => !now.has(x)), since: inv.previous.date };
  }

  function architectureNotes(){
    const groups=CloudConfig.envs().filter(g=>(g.id===state.env||g.kind==="shared"||g.id==="shared")&&g.components?.length);
    return groups.map(g=>`<details class="ds-card op-card"><summary>${esc(CloudConfig.label(g.id))}の部品と課金の仕組み</summary><p>${esc(g.rg||(g.rgs||[]).join("・"))}</p>
      ${(g.components||[]).map(c=>`<p><b>${esc(c.name)}</b> ・ ${esc(c.role)}<br><small>${esc(c.cost)}</small></p>`).join("")}</details>`).join("")+(data?inventoryCard():"");
  }

  function inventoryCard() {
    const inv = data.inventory; if (!inv?.current) return "";
    const diff = inventoryDiff(), short = (x) => { const [rg, type, name] = x.split("/").length > 3 ? [x.split("/")[0], x.split("/").slice(1, -1).join("/"), x.split("/").pop()] : x.split("/"); return `${name}（${type.split("/").pop()}・${rg}）`; };
    const list = (items, sign) => items.map((x) => `<div class="cc-inv ${sign === "+" ? "add" : "del"}">${sign} ${esc(short(x))}</div>`).join("");
    return `<div class="ds-card"><div class="ds-h">Azure のリソース<small>${esc(inv.current.date)}・${inv.current.items.length} 件</small></div>
      ${!diff ? `<p class="cc-note">次の更新から、前回との差（増えた・減ったリソース）をここに出します。</p>`
        : diff.added.length || diff.removed.length ? `<p class="cc-note">${esc(diff.since)} から</p>${list(diff.added, "+")}${list(diff.removed, "−")}`
        : `<p class="cc-note">${esc(diff.since)} から変わっていません。</p>`}</div>`;
  }

  // ---- 費用 ----
  const prevMonth = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 2, 1)).toISOString().slice(0, 7);
  // Month landing for the whole project: Azure + AI API + fixed costs against the budget.
  function landingFor(ym, compact = false) {
    const v = monthView(ym); if (!v || !v.m.through) return "";
    const budget = Number(data.budget_month) || 0, days = daysIn(ym), closed = ym !== latestMonth() || v.left <= 0;
    const fixed = fixedTotal(false), aiNow = aiYen(v.m.ai);
    const aiDay = aiThrough(v.m.ai), aiEst = aiForecast(ym, v);
    // Same-day comparison with the previous month, from the daily rows of both months.
    const daily = v.m.daily || [], prevDaily = data.months?.[prevMonth(ym)]?.daily || [], sum = sumDay;
    const n = Math.min(daily.length, prevDaily.length);
    const diff = n >= 3 ? daily.slice(0, n).reduce((a, d) => a + sum(d), 0) - prevDaily.slice(0, n).reduce((a, d) => a + sum(d), 0) : null;
    const compare = Number.isFinite(diff) ? `Azure 前月1〜${n}日比 ${diff > 0 ? "+" : ""}${CloudParts.fmt(diff)}` : "";
    return CloudParts.landing({ title: compact ? "今月の着地（全環境）" : "今月の着地", caption: `Azure ${v.m.through} まで・税前`, closed, budget, compare: compact ? "" : compare,
      parts: [
        { label: "Azure", cls: "env-0", actual: v.total, forecast: v.estTotal },
        { label: "AI API", cls: "cc-ai", actual: aiNow, forecast: aiEst },
        { label: compact ? "固定費" : "Azure 以外の固定費", cls: "cc-fixed", actual: fixed, forecast: fixed, note: "月割り" }],
      notes: compact ? [] : [closed ? "" : `見込みは Azure の直近3日の平均と、AI の${aiDay ? aiDay + "日までの" : ""}利用ペースで試算。固定費は月割りで全額を含めます。`,
        budget ? "" : "予算は未設定です。チャットで「クラウドの予算を月〇〇円にして」と頼むと線が出ます。"] });
  }
  function drawCost() {
    state.month ||= latestMonth();
    const v = monthView(state.month), budget = Number(data.budget_month) || 0;
    view.innerHTML = `<div class="ds-bar"><div id="month"></div><span class="ds-spacer"></span>${syncChip()}</div><div id="body"></div>`;
    DSUI.month(document.getElementById("month"), { value: state.month, onChange: (ym) => { state.month = ym; drawCost(); } });
    const body = document.getElementById("body");
    if (!v) { body.innerHTML = DSUI.empty({ title: "この月の実額はまだありません", body: "この PC で Azure CLI にログインしていれば、10時以降に前日分まで自動で取り込みます" }); return; }
    if (!v.m.through && v.m.ai) {
      body.innerHTML = DSUI.empty({title:"Azure の実額は集計待ちです"}) + drawAi(v.m.ai) + drawFixed();
      return;
    }
    const days = daysIn(state.month), current = state.month === latestMonth(), closed = !current || v.left <= 0;
    const daily = v.m.daily || [], prevYm = prevMonth(state.month);
    const landing = landingFor(state.month);
    const keys = CloudConfig.costKeys();
    const chart = CloudParts.daily({ days, keys, budgetPerDay: budget ? budget / days : 0, title: "Azure の日ごとの額",
      series: daily.map((d) => ({ date: d.date, values: d })), pace: closed ? {} : v.rate });
    const envCard = `<section class="ds-card"><div class="ds-h">環境ごと<small>${closed ? "月合計" : "実績 → 見込み"}</small></div>
        ${keys.map(({ key: k, label: l, cls }) => `<div class="ds-row"><span>${esc(l)}</span>
          <div class="ds-track"><i class="${cls}" style="width:${Math.min(100, v.est[k] / (Math.max(v.estTotal, 1)) * 100).toFixed(1)}%"></i></div>
          <span class="cc-num">${esc(yen(v.actual[k]))}${closed ? "" : " → " + esc(yen(v.est[k]))}</span></div>`).join("")}</section>`;
    const prior = Number(daily.length) && data.months?.[prevYm]?.through?.slice(-2) === v.m.through?.slice(-2)
      ? new Map(Object.entries((data.months[prevYm].services || []).reduce((m, s) => (m[s.service] = (m[s.service] || 0) + s.yen, m), {}))) : null;
    const services = CloudParts.services({ rows: v.m.services || [], total: v.total, envs: keys, title: "Azure のサービス別", caption: `${v.m.through} まで`, prior });
    body.innerHTML = `${current ? alertCard(alerts().filter((x) => !/予算の/.test(x.text))) : ""}${landing}${chart}
      <div class="cc-cols">${envCard}${drawAiSummary(v.m.ai)}</div>${services}${drawAi(v.m.ai)}${drawFixed()}`;
  }
  // Short AI card next to the environment card; the full table stays below.
  function drawAiSummary(ai) {
    const rows = ai?.rows || [], usd = rows.reduce((a, r) => a + r.usd, 0), calls = rows.reduce((a, r) => a + r.calls, 0);
    const kinds = [...new Set(rows.map((r) => r.kind))].map((k) => [aiLabel("kinds", k), rows.filter((r) => r.kind === k).reduce((a, r) => a + r.usd, 0)]);
    return `<section class="ds-card"><div class="ds-h">AI API<small>${ai?.through ? esc(ai.through) + " まで" : ""}</small></div>
      ${rows.length ? `<div class="ds-row" style="grid-template-columns:minmax(0,1fr) auto"><span>${calls.toLocaleString()} 回</span><span class="cc-num">$${usd.toFixed(2)}（${esc(yen(usd * fx()))}）</span></div>
      ${kinds.map(([l, u]) => `<div class="ds-row"><span>${esc(l)}</span><div class="ds-track"><i class="cc-ai" style="width:${usd ? (u / usd * 100).toFixed(1) : 0}%"></i></div><span class="cc-num">$${u.toFixed(2)}</span></div>`).join("")}`
      : '<p class="cc-note">この月の AI API の記録はありません。</p>'}</section>`;
  }
  // AI spend grouped by purpose. Names come from the store: ai_labels.ops / ai_labels.kinds.
  const aiLabel = (type, key) => data?.ai_labels?.[type]?.[key] || key || "その他";
  function drawAi(ai) {
    if (!ai?.rows?.length) return "";
    const groups = {};
    ai.rows.forEach((r) => { const k = r.env + "|" + r.kind + "|" + r.op; const g = groups[k] ||= { ...r, calls: 0, usd: 0 }; g.calls += r.calls; g.usd += r.usd; });
    const rows = Object.values(groups).sort((a, b) => b.usd - a.usd), usd = rows.reduce((a, r) => a + r.usd, 0), calls = rows.reduce((a, r) => a + r.calls, 0);
    return `<details class="ds-card cc-fold"><summary class="ds-h">AI API の使い方別<small>${calls} 回・$${usd.toFixed(4)}（${esc(yen(usd * fx()))}）</small></summary><div class="cc-scroll"><table class="ds-table">
      <thead><tr><th>使い方</th><th>環境</th><th>枠</th><th class="ds-num">回数</th><th class="ds-num">代金</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(aiLabel("ops", r.op))}</td><td><span class="ds-tag">${esc(CloudConfig.label(r.env))}</span></td><td>${esc(aiLabel("kinds", r.kind))}</td>
        <td class="cc-num">${r.calls}</td><td class="cc-num">$${r.usd.toFixed(4)}</td></tr>`).join("")}
      </tbody></table></div>${ai.note ? `<p class="cc-note">${esc(ai.note)}</p>` : ""}</details>`;
  }
  function drawFixed() {
    return `<div class="ds-card"><div class="ds-h">Azure 以外の固定費<small>押すと直せます</small></div><div class="cc-scroll"><table class="ds-table cc-fixtab">
      <thead><tr><th>項目</th><th>状態</th><th class="ds-num">金額</th><th class="ds-num">月あたり</th></tr></thead><tbody>
      ${(data.fixed || []).map((f) => `<tr data-id="${esc(f.id)}"><td><b>${esc(f.name)}</b><div class="ds-muted">${esc(f.vendor || "")}${f.note ? "・" + esc(f.note) : ""}</div></td>
        <td><span class="ds-tag${f.status === "active" ? " accent" : ""}">${esc(STATUS[f.status] || f.status)}</span>${f.verify ? ' <span class="ds-tag warn">要確認</span>' : ""}</td>
        <td class="cc-num">${f.currency === "USD" ? "$" + esc(f.amount) : esc(yen(f.amount))}/${esc(CYCLE[f.cycle] || f.cycle)}</td>
        <td class="cc-num">${f.cycle === "once" ? "—" : esc(yen(fixedMonthly(f)))}</td></tr>`).join("")}
      </tbody></table></div></div>`;
  }
  view.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-sync]"); if (chip) { DSUI.toast(chip.title.replace(/\n/g, " ／ ")); return; }
    const row = e.target.closest("tr[data-id]"); if (row && state.tab === "cost") editFixed(row.dataset.id);
  });
  view.addEventListener("change", (e) => {
    const id = e.target.dataset?.sc; if (!id) return;
    e.target.checked ? state.picked.add(id) : state.picked.delete(id); drawUsage();
  });
  async function editFixed(id) {
    const before = data, f = (data.fixed || []).find((x) => x.id === id); if (!f) return;
    await DSUI.dialog({ title: f.name, ok: "保存", values: { ...f, verify: !!f.verify }, fields: [
      { row: [{ name: "amount", label: "金額", type: "number", min: 0, step: "any", required: true },
        { name: "currency", label: "通貨", type: "select", options: [{ value: "JPY", label: "円" }, { value: "USD", label: "ドル" }] },
        { name: "cycle", label: "支払い", type: "select", options: Object.entries(CYCLE).map(([value, label]) => ({ value, label: label + "ごと" })) }] },
      { name: "status", label: "状態", type: "select", options: Object.entries(STATUS).map(([value, label]) => ({ value, label })) },
      { name: "note", label: "メモ" }, { name: "verify", label: "額は要確認", type: "check" }],
      onSave: async (v) => {
        const next = structuredClone(before);
        Object.assign(next.fixed.find((x) => x.id === id), { amount: Number(v.amount), currency: v.currency, cycle: v.cycle, status: v.status, note: v.note, verify: !!v.verify });
        try { await save(next, before); }
        catch (err) { if (CloudLink.isSample()) throw err; useData(await DayShirube.call("store.get")); drawCost(); throw new Error("ほかで更新されていました。読み直したので、もう一度直してください"); }
        useData(next); drawCost(); DSUI.toast("保存しました");
      } });
  }

  function drawUsage() {
    state.month ||= latestMonth();
    const delta=(data.scenarios||[]).reduce((n,x)=>n+(state.picked.has(x.id)?x.delta_yen_month||0:0),0);
    const open = new Set([...view.querySelectorAll("details[open][data-k]")].map((n) => n.dataset.k));
    const fold = (k, title, caption, body, def = false) => `<details class="ds-card cc-fold" data-k="${k}"${open.has(k) || (def && !view.querySelector(`[data-k="${k}"]`)) ? " open" : ""}><summary class="ds-h">${esc(title)}<small>${esc(caption)}</small></summary>${body}</details>`;
    const SC = { idea: ["案", "accent"], later: ["後で", ""], chosen: ["採用", "accent"], rejected: ["採らない", ""] };
    const TAG = { watch: ["見張る", "accent"], auto: ["自動", ""], rejected: ["採らない", ""], done: ["済み", ""] };
    const dec = (id) => (data.decisions || []).find((d) => d.id === id);
    view.innerHTML = `${alertCard(alerts())}${usageActual()}
      <section class="ds-card cc-change"><div class="ds-h">変更案<small>選択した案の月額差 ${delta>0?"+":""}${esc(yen(delta))}</small></div>
        ${(data.scenarios || []).map((x) => { const [label, cls] = SC[x.status] || [x.status, ""], on = state.picked.has(x.id);
          return `<label class="cc-sc${on ? " on" : ""}"><input type="checkbox" class="ds-check" data-sc="${esc(x.id)}"${on ? " checked" : ""}>
            <span class="cc-sc-main"><b>${esc(x.title)}</b> <span class="ds-tag ${cls}">${esc(label)}</span>
              <small>${esc(x.effect || "")}${x.risk ? "　/　" + esc(x.risk) : ""}</small>
              ${x.decision && dec(x.decision) ? `<small class="ds-muted">決めたこと: ${esc(dec(x.decision).title)}</small>` : ""}</span>
            <span class="cc-num ${x.delta_yen_month < 0 ? "cc-pos" : ""}">${x.delta_yen_month > 0 ? "+" : ""}${esc(yen(x.delta_yen_month))}<small>/月</small></span></label>`; }).join("") || '<p class="cc-note">変更案はまだありません。チャットで「Cloud の費用を下げる案を出して」と頼むと足します。</p>'}
      </section>
      ${fold("trig", "目安", `${(data.triggers || []).length} 件`, (data.triggers || []).map((t) => {
        const [label, cls] = TAG[t.status] || [t.status, ""], value = data.months?.[latestMonth()]?.usage?.now?.[t.metric];
        const now = Number.isFinite(value) && t.value > 0 ? `<div class="ds-row" style="grid-template-columns:auto minmax(0,1fr) auto"><span class="ds-muted">今</span><div class="ds-track"><i style="width:${Math.min(100, value / t.value * 100)}%"></i></div><span class="cc-num">${esc(value.toLocaleString())} / ${esc(t.value.toLocaleString())}${esc(t.unit ? " " + t.unit : "")}</span></div>` : "";
        return `<div class="cc-trig"><b>${esc(t.title)}</b><span class="ds-tag ${cls}">${esc(label)}</span><p>${esc(t.action)}</p>${now}</div>`; }).join(""))}
      ${fold("dec", "決めたこと", `${(data.decisions || []).length} 件・押すと理由と見直す条件`,
        (data.decisions || []).slice().sort((a, b) => b.date.localeCompare(a.date)).map((x) => `<details class="cc-dec"><summary><span class="ds-muted">${esc(DSUI.date.md(x.date))}</span> <b>${esc(x.title)}</b>${x.status !== "active" ? ' <span class="ds-tag">見直し済み</span>' : ""}</summary>
          <dl><dt>決めたこと</dt><dd>${esc(x.decision)}</dd><dt>理由</dt><dd>${esc(x.why)}</dd>${x.revisit ? `<dt>見直す条件</dt><dd>${esc(x.revisit)}</dd>` : ""}${x.task ? `<dt>タスク</dt><dd>${esc(x.task)}</dd>` : ""}</dl></details>`).join(""))}
      ${fold("src", "数字の出どころ", "", (data.sources || []).map((x) => `<div class="ds-row" style="grid-template-columns:minmax(0,1fr) auto"><span>${esc(x.label)}</span><span class="ds-muted">${esc(x.note || "")}</span></div>`).join(""))}`;
    DSUI.month(document.getElementById("usageMonth"), { value: state.month, onChange: (ym) => { state.month = ym; drawUsage(); } });
  }
  // Actual usage of the month; shrinks to one line while there are no paid users or connections yet.
  function usageActual() {
    const v = monthView(state.month), u = v?.m.usage, head = `<div class="ds-h">実績<span id="usageMonth" class="cc-biz-month"></span></div>`;
    if (!u?.rows?.length) return `<section class="ds-card cc-biz-actual">${head}<p class="cc-note">この月の利用量はまだありません。チャットで「クラウドの利用量を取り込んで」と頼むと記録できます。</p></section>`;
    // Which numbers to show is up to the workspace: usage_metrics [{key,label,unit,how:"sum"|"max"}].
    const metrics = (data.usage_metrics?.length ? data.usage_metrics : [{ key: "requests", label: "リクエスト", unit: "件" }]).slice(0, 6);
    const numbers = (rows, k) => rows.map((r) => r[k]).filter(Number.isFinite);
    const total = (x) => { const list = numbers(u.rows, x.key); return !list.length ? null : x.how === "max" ? Math.max(...list) : list.reduce((a, b) => a + b, 0); };
    const last = Number((u.through || "").slice(8)) || daysIn(state.month), first = metrics[0], keys = CloudConfig.costKeys().filter((k) => k.key !== "shared");
    const series = Array.from({ length: last }, (_, i) => { const date = `${state.month}-${String(i + 1).padStart(2, "0")}`;
      return { date, values: Object.fromEntries(keys.map((k) => [k.key, numbers(u.rows.filter((r) => r.date === date && r.env === k.key), first.key).reduce((a, b) => a + b, 0)])) }; });
    const stat = (label, value) => `<div class="cc-stat"><small>${esc(label)}</small><b>${esc(value)}</b></div>`;
    return `<section class="ds-card cc-biz-actual">${head}
      <div class="cc-stats">${metrics.map((x) => { const n = total(x); return stat(x.label + (x.how === "max" ? "（最大）" : ""), n == null ? "—" : n.toLocaleString() + (x.unit ? " " + x.unit : "")); }).join("")}</div>
      ${u.note ? `<p class="cc-note">${esc(u.note)}</p>` : ""}
      <details class="cc-sub" data-k="calls"><summary>日ごとの${esc(first.label)}</summary>${CloudParts.daily({ days: last, series, keys, title: "", count: true })}</details></section>`;
  }

  // First visit: nothing is fetched until the person registers an environment.
  const REQUEST="クラウド運用室に環境を登録したい。Azure CLI でログイン済みの契約から候補を調べ、登録する環境・アプリ・監視先を表で見せて、確認してから保存して。";
  // The picture of the first screen: one card per environment, and the cost of each day below
  const WELCOME_ART=`<svg viewBox="0 0 480 320" preserveAspectRatio="xMidYMid meet">
    <g class="wa-1"><g transform="translate(56 44)"><rect class="wa-paper" width="112" height="82" rx="12"/><circle class="wa-good" cx="20" cy="21" r="5.5"/><rect class="wa-ink" x="33" y="17" width="44" height="8" rx="4"/><path class="wa-stroke" stroke-width="2.6" d="M18 62l14-9 14 5 16-14 14 7 18-12"/></g></g><g class="wa-2"><g transform="translate(184 44)"><rect class="wa-paper" width="112" height="82" rx="12"/><circle class="wa-good" cx="20" cy="21" r="5.5"/><rect class="wa-ink" x="33" y="17" width="44" height="8" rx="4"/><path class="wa-stroke" stroke-width="2.6" d="M18 56l16 3 14-7 16 8 14-10 16 4"/></g></g><g class="wa-3"><g transform="translate(312 44)"><rect class="wa-paper" width="112" height="82" rx="12"/><circle class="wa-warm" cx="20" cy="21" r="5.5"/><rect class="wa-ink" x="33" y="17" width="44" height="8" rx="4"/><path class="wa-stroke" stroke-width="2.6" d="M18 62h20l12-4 12-22 12 24 20 2"/></g></g>
    <g class="wa-4"><g transform="translate(56 146)"><rect class="wa-paper" width="368" height="136" rx="14"/><rect class="wa-ink" x="22" y="20" width="78" height="9" rx="4.5"/><rect class="wa-line" x="22" y="37" width="50" height="6" rx="3"/><rect class="wa-soft" x="26" y="92" width="17" height="22" rx="4"/><rect class="wa-soft" x="53" y="86" width="17" height="28" rx="4"/><rect class="wa-soft" x="80" y="89" width="17" height="25" rx="4"/><rect class="wa-soft" x="107" y="81" width="17" height="33" rx="4"/><rect class="wa-soft" x="134" y="84" width="17" height="30" rx="4"/><rect class="wa-soft" x="161" y="76" width="17" height="38" rx="4"/><rect class="wa-soft" x="188" y="80" width="17" height="34" rx="4"/><rect class="wa-soft" x="215" y="72" width="17" height="42" rx="4"/><rect class="wa-soft" x="242" y="77" width="17" height="37" rx="4"/><rect class="wa-soft" x="269" y="68" width="17" height="46" rx="4"/><rect class="wa-soft" x="296" y="62" width="17" height="52" rx="4"/><rect class="wa-main" x="323" y="50" width="17" height="64" rx="4"/><path d="M22 114h324" stroke="var(--line)"/></g></g></svg>`;
  function drawStart(){
    document.getElementById("scope").hidden=true;
    document.querySelector(".op-shell").hidden=true;
    const el=document.getElementById("start");
    el.hidden=false;
    el.innerHTML=DSUI.welcome({title:"見たいクラウドの環境を登録します",art:WELCOME_ART,
      body:"登録すると、費用・稼働・エラー・リソース・配備を環境ごとに確認できます。クラウドの設定は変更しません。",
      buttons:[{label:"チャットで登録する",data:{setup:""}},{label:"見本を見る",icon:"eye",primary:false,data:{sample:""}}],
      steps:[{title:"Azure CLI でログイン",body:"この PC に入れておきます。"},{title:"チャットで環境を登録",body:"本番・開発など、いくつでも足せます。"},{title:"あとは自動で更新",body:"費用は毎日、稼働は画面を開いている間。"}]});
    el.querySelector("[data-setup]").onclick=()=>DSUI.chat(REQUEST,{draft:true}).catch(()=>DSUI.toast("下書きを開けませんでした"));
    el.querySelector("[data-sample]").onclick=()=>show(CloudSample.data(),CloudSample.answer);
  }
  function show(value,answer){
    CloudLink.sample(answer);
    useData(value);
    Object.assign(state,{tab:"home",env:CloudConfig.scopes()[0]||"",month:null});
    state.picked.clear();
    document.querySelector(".op-shell").hidden=false;
    document.getElementById("start").hidden=true;
    ops.forget();
    environments();
    go("home");
  }
  document.getElementById("sampleNote").querySelector("button").onclick=async()=>{
    const latest=await DayShirube.call("store.get");
    CloudLink.sample(null);
    useData(latest);
    Object.assign(state,{tab:"home",env:CloudConfig.scopes()[0]||"",month:null});
    ops.forget();
    environments();
    draw();
  };
  function draw(app="") {
    ops.resetMap();
    view.replaceChildren();
    document.getElementById("sampleNote").hidden=!CloudLink.isSample();
    if(!CloudConfig.scopes().length)return drawStart();
    const full=state.tab==="usage"||state.tab==="cost";
    document.getElementById("scope").hidden=full;
    document.getElementById("scopeInfo").textContent=full?"全環境":"";
    if(state.tab==="improve")return improvements.mount(scopeOf());
    if(state.tab==="errors")return errorView.mount(scopeOf());
    if(["home","monitor","release","health","arch","resources"].includes(state.tab))return ops.mount(app);
    if (!data) { view.innerHTML = DSUI.empty({ title: "まだデータがありません", body: "チャットで「クラウドの環境を登録して」と頼むと始められます" }); ops.mount();return; }
    ({ cost: drawCost, usage: drawUsage })[state.tab]();
    ops.mount();
  }
  draw();
})();
