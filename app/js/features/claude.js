/* Bridge — AI エージェント（画面の名前。ルートは #/claude のまま。使用量・セッション。Claude Code・Codex・Antigravity を同じ見た目で切り替える。つなぐ設定は 設定 → AI）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= Claude（Claude Code の管理: 使用量・セッション）。~/.claude の記録をサーバーがローカルで集計 =================
const CL = { data: null, loading: false, range: 30, agent: localStorage.getItem("focus-cl-agent") || "claude", cache: {}, errors: {} };
const CL_AGENT = {
  claude: { eyebrow: "CLAUDE CODE", name: "Claude", home: "~/.claude", resume: (o) => `cd "${o.cwd || "~"}" && claude --resume ${o.id}` },
  codex: { eyebrow: "CODEX", name: "Codex", home: "~/.codex", resume: (o) => `cd "${o.cwd || "~"}" && codex resume ${o.id}` },
  "codex-api": { eyebrow: "DAYSHIRUBE AI", name: "DayShirube AI", home: "~/.local/share/bridge/codex-api", resume: (o) => `cd "${o.cwd || "~"}" && CODEX_HOME=~/.local/share/bridge/codex-api codex resume ${o.id}` },
  antigravity: { eyebrow: "ANTIGRAVITY", name: "Antigravity", home: "~/.gemini/antigravity-cli", resume: (o) => `cd "${o.cwd || "~"}" && agy --conversation ${o.id}` },
};
const clTabs = () => CL.data?.tabs || Object.values(CL.cache)[0]?.tabs || [];
const clIsCodex = (id) => id === "codex" || /^codex-[0-9a-f]{32}$/.test(id || "");
const clIsClaude = (id) => id === "claude" || /^claude-[0-9a-f]{32}$/.test(id || "");   // 既定か、追加した Claude Code 接続
const clAccount = (id) => clTabs().find((tab) => tab.id === id && (tab.codex_account || tab.claude_account || tab.account));
const clA = (id = CL.agent) => {
  if (CL_AGENT[id]) return CL_AGENT[id];
  const account = clAccount(id);
  const base = CL_AGENT[account?.account_provider || id.replace(/-[0-9a-f]{32}$/, "")];
  return { name: account?.label || base?.name || id, eyebrow: base?.eyebrow || "" };
};
async function loadClaude(force = false) {
  if (force) allowanceState.at = 0;
  if (!SERVED || CL.loading || (!force && (CL.data || CL.errors[CL.agent]))) return;
  const ag = CL.agent; CL.loading = true; delete CL.errors[ag];
  // 集計が無ければ、前回の集計（ブラウザに覚えたもの。last-value.js）をすぐ出し、裏で取り直す（「↻」が集計中になる）
  if (!CL.cache[ag]) { const c = lastGet("agent-" + ag); if (c?.v) { CL.cache[ag] = c.v; CL.data = c.v; force = true; } }
  if (force) setTimeout(() => { if (route() === "claude") render(false); });
  try { CL.cache[ag] = await apiGet("/api/claude" + (ag === "claude" ? "" : "?agent=" + encodeURIComponent(ag))); lastSet("agent-" + ag, CL.cache[ag]); } catch (e) { CL.errors[ag] = e.message || tr("取得に失敗しました"); toast(tr("{0} の記録を読めませんでした: {1}", { 0: clA(ag).name, 1: CL.errors[ag] }), "err"); }
  CL.data = CL.cache[CL.agent] || null; CL.loading = false; if (route() === "claude") render(false);
  if (drawer.classList.contains("open") && drawer.dataset.task && BY_ID[drawer.dataset.task] && CL.data?.by_task[drawer.dataset.task]) openTask(drawer.dataset.task, true);
}
const fmtTok = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
const tokOf = (v) => v[0] + v[1] + v[3];  // 入力＋出力＋キャッシュ書き込み（キャッシュ読み込みは除く）
const jst = (isoZ) => { if (!isoZ) return null; const d = new Date(isoZ); return d; };
const agoD = (isoZ) => { const d = jst(isoZ); return d ? agoText(d.toISOString()) : ""; };
function clProject(cwd) {
  if (!cwd) return null;
  const f = (D.folders || []).filter((x) => cwd === x.path || cwd.startsWith(x.path + "/")).sort((a, b) => b.path.length - a.path.length)[0];
  return f ? PROJECTS.find((p) => p.id === f.project) || null : null;
}
// Shorten the home folder on Linux, macOS and Windows.
const cwdShort = (c) => (c || "").replace(/^\/home\/[^/]+\/projects\//, "").replace(/^\/(?:home|Users(?!\/Shared\/))\/[^/]+\//, "~/").replace(/^[A-Za-z]:\\Users\\(?!Public\\)[^\\]+\\/i, "~\\");
// Name of a registered folder: its project, or its own name when the project has several folders of the same role.
function folderLabel(f) {
  const p = f.project && PROJECTS.find((x) => x.id === f.project), role = (x) => x.role || "作業";
  const own = f.name || String(f.path || "").split(/[\\/]/).filter(Boolean).at(-1) || "";
  const shared = p && (D.folders || []).some((x) => x.project === f.project && x.path !== f.path && role(x) === role(f));
  return p && !(shared && own) ? p.short || p.name : own;
}
function clSetAgent(a) {
  if ((!CL_AGENT[a] && !clAccount(a)) || CL.agent === a) return;
  CL.agent = a; try { localStorage.setItem("focus-cl-agent", a); } catch {}
  CL.data = CL.cache[a] || null; render(false);
}
function agentPageHead(current, tools = "") {
  return `<div class="page-head agent-head">
    ${subSeg(current)}<div class="memo-actions cl-head-tools">${tools}</div>
  </div>`;
}

function viewClaude() {
  if (SERVED && ["queue","stats"].includes(aiDashboard.current())) return agentPageHead("claude") + aiDashboard.view();
  if (SERVED) loadClaude();
  const A = clA();
  const allTabs = clTabs();
  // 開いていた AI が使えなくなったら（設定で Bridge AI を止めたなど）、使える最初の AI に切り替える
  if (allTabs.length && !allTabs.some((x) => x.id === CL.agent && x.ok)) { const f = allTabs.find((x) => x.ok); if (f) setTimeout(() => clSetAgent(f.id)); }
  const ags = allTabs.filter((x) => x.ok)
    .sort((a, b) => Number(b.id === "codex-api") - Number(a.id === "codex-api"));
  const agSeg = ags.length > 1 ? segBar("data-cl-agent", ags.map((x) => [x.id, esc(x.label)]), CL.agent, { label: "AI", cls: "cl-agents", cycle: true }) : "";
  const head = agentPageHead("claude");
  if (!SERVED) return head + `<div class="readonly-note reveal">${I.alert}<span><code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  const error = CL.errors[CL.agent] ? `<div class="readonly-note reveal" role="status">${I.alert}<span>${tr("{0} の記録を取得できませんでした。DayShirube が起動していることを確認して、再試行してください。", { 0: A.name })}<small class="sub">${esc(CL.errors[CL.agent])}</small></span><button class="btn sm" data-cl-refresh>${tr("再試行")}</button></div>` : "";
  const overview = aiDashboard.view() + `<div class="ai-details-head cl-head-tools">
    <h2>${tr("利用明細")}</h2>${agSeg}${CL.data ? clUsageTools() : ""}
    ${CL.agent === "codex-api" && SERVED ? `<a class="btn sm" href="#/settings?tab=usage">${tr("利用枠を見る")}</a>` : ""}</div>`;
  if (!CL.data) return head + overview + (error || loadingShape("stats", tr("集計中…"))) + aiDashboard.more();
  return head + overview + error + clUsage() + aiDashboard.more();
}
function clUsageTools() {
  return `${segBar("data-cl-range", [7, 30, 90].map((n) => [n, tr("{0}日", { 0: n })]), CL.range, { label: tr("集計範囲"), cls: "cl-period" })}
    <button type="button" class="btn sm" data-cl-usage-details>${tr("プラン・集計範囲")}</button>`;
}
function clBilling() {
  return clIsClaude(CL.agent) ? CL.data?.limits?.billing : CL.data?.billing;
}
function clUsage() {
  const ss = CL.data.sessions; const today = new Date(); const days = [...Array(CL.range)].map((_, i) => iso(addDays(today, i - CL.range + 1)));
  const perDay = Object.fromEntries(days.map((d) => [d, 0])); const perDayOut = { ...perDay };
  const byProj = {}, byModel = {}; let sum = [0, 0, 0, 0];
  for (const o of ss) for (const [d, v] of Object.entries(o.days)) {
    if (!(d in perDay)) continue;
    perDay[d] += tokOf(v); perDayOut[d] += v[1]; sum = sum.map((a, i) => a + v[i]);
    const project = clProject(o.cwd);
    const key = project?.id ?? (chatPathIn(o.cwd, D.root) ? "_workspace" : "_other");
    byProj[key] = (byProj[key] || 0) + tokOf(v);
  }
  for (const o of ss) if ((o.end || "").slice(0, 10) >= days[0]) for (const [m, n] of Object.entries(o.models)) byModel[m] = (byModel[m] || 0) + n;
  const t0 = iso(today), wk0 = iso(addDays(today, -((today.getDay() + 6) % 7)));
  const sumRange = (from) => Object.entries(perDay).filter(([d]) => d >= from).reduce((a, [, v]) => a + v, 0);
  const nSess = ss.filter((o) => (o.end || "").slice(0, 10) >= days[0]).length; const nRun = ss.filter((o) => o.running).length;
  const period = ss.filter((o) => (o.end || "").slice(0, 10) >= days[0]);
  const unknownPrice = CL.agent === "codex-api" && period.some((o) => o.cost === null);
  const cost = period.reduce((a, o) => a + (o.cost || 0), 0);
  // API キー（従量課金）で使っている: プランの枠は無いので、枠の代わりに代金の目安を出す
  const payg = CL.agent === "codex-api" || clBilling() === "api";
  const stats = [
    { l: tr("今日"), v: fmtTok(perDay[t0] || 0), sub: tr("トークン"), ic: I.flame },
    { l: tr("今週"), v: fmtTok(sumRange(wk0)), sub: tr("トークン（月曜から）"), ic: I.cal },
    { l: tr("{0}日間", { 0: CL.range }), v: fmtTok(sumRange(days[0])), sub: tr("出力 {0} ・ セッション {1}件", { 0: fmtTok(sum[1]), 1: nSess }), ic: I.clock },
    payg ? { l: tr("代金（目安）"), v: unknownPrice && !cost ? tr("単価不明") : `$${cost.toFixed(cost < 10 ? 2 : 0)}`, sub: unknownPrice ? tr("単価不明の利用を含みます") : tr("{0}日間・1往復 ${1}（API の単価で計算）", { 0: CL.range, 1: (cost / Math.max(1, period.reduce((a, o) => a + o.turns, 0))).toFixed(3) }), ic: I.chart || I.clock }
      : !clIsClaude(CL.agent) ? { l: tr("会話"), v: String(ss.filter((o) => (o.end || "").slice(0, 10) >= t0).length), sub: tr("今日の会話（この PC の記録）"), ic: I.chat }
      : { l: tr("実行中"), v: String(nRun), sub: "", ic: I.play },
  ];
  const codex = clIsCodex(CL.agent);
  const L = !payg && (clIsClaude(CL.agent) || codex) ? CL.data.limits : null;
  const mx = Math.max(1, ...Object.values(perDay)); const W = 100 / days.length;
  const bars = days.map((d, i) => { const v = perDay[d]; const h = (v / mx) * 100; const dd = pd(d); const we = dd.getDay() % 6 === 0;
    return `<div class="cl-bar-col ${we ? "we" : ""}" style="width:${W}%" data-tip="${tr("{0}|{1} トークン（出力 {2}）", { 0: esc(mdw(dd)), 1: esc(fmtTok(v)), 2: esc(fmtTok(perDayOut[d])) })}"><div class="cl-bar" style="height:${v ? Math.max(h, 1.5) : 0}%"></div>${days.length <= 14 ? `<span class="cl-bar-x">${mdw(dd)}</span>` : (days.length - 1 - i) % 5 === 0 ? `<span class="cl-bar-x">${md_(dd)}</span>` : ""}</div>`; }).join("");
  const rank = (obj, label, fmt = fmtTok, max = 0) => { let arr = Object.entries(obj).sort((a, b) => b[1] - a[1]); const tot = arr.reduce((a, x) => a + x[1], 0) || 1; if (max) arr = arr.slice(0, max); const m = Math.max(1, ...arr.map((x) => x[1]));
    return arr.length ? arr.map(([k, v]) => `<div class="cl-rank" data-tip="${esc(label(k))}|${esc(fmt(v))}（${Math.round((v / tot) * 100)}%）"><span class="cl-rank-l">${label(k, true)}</span>${barLine((v / m) * 100)}<span class="cl-rank-v">${fmt(v)}</span></div>`).join("") : `<div class="ds-empty-line">${tr("記録なし")}</div>`; };
  const projLabel = (k, html) => {
    if (k === "_workspace") return tr("ワークスペース");
    const p = PROJECTS.find((x) => x.id === k);
    const n = p ? p.short || p.name : tr("その他（登録外のフォルダ）");
    return html ? `${p ? `<span class="dot" style="background:${p.color}"></span>` : ""}${esc(n)}` : n;
  };
  const modelLabel = (k, html) => { const n = k === "?" ? tr("不明") : k.replace(/^claude-/, "").replace(/-(\d)-(\d)/, " $1.$2"); return html ? esc(n) : n; };
  const meter = codex ? (L?.primary || L?.secondary ? codexLimitMeter(L) : "") : (L?.unifiedWindows ? limitMeter(L) : "");
  const limPanel = meter ? `<section class="panel reveal cl-lim" style="--i:0"><div class="panel-head"><h2>${tr("{0}プランの使用量", { 0: I.clock })}</h2></div>${meter}</section>` : "";
  return `${CL.agent === "claude" ? claudeBilling.panel(CL.data.limits) : ""}${limPanel}
  <section class="stats">${stats.map((x, k) => `<div class="stat reveal" style="--i:${k}"><div class="stat-label">${x.ic}${x.l}</div><div class="stat-value">${x.v}</div><div class="rt-sub">${esc(x.sub)}</div></div>`).join("")}</section>
  <section class="panel reveal" style="--i:5"><div class="panel-head"><h2>${tr("{0}日ごとのトークン", { 0: I.chart || I.clock })}</h2><span class="sub">${!clIsClaude(CL.agent) ? tr("入力＋出力（キャッシュから読んだ入力は除く）") : tr("入力＋出力＋キャッシュ書き込み（キャッシュ読み込みは除く）")}</span></div><div class="cl-bars">${bars}</div></section>
  <div class="cl-two">
    <section class="panel reveal" style="--i:6"><div class="panel-head"><h2>${tr("{0}プロジェクト別（{1}日）", { 0: I.folder, 1: CL.range })}</h2></div>${rank(byProj, projLabel)}</section>
    <section class="panel reveal" style="--i:7"><div class="panel-head"><h2>${tr("{0}モデル別（{1}日）", { 0: I.target, 1: CL.range })}</h2></div>${rank(byModel, modelLabel)}</section>
  </div>
  ${clWhatFor(ss, days[0], t0, rank)}`;
}
// 何に使ったか: タスク別（会話ごとに、2回以上出てきたうち最も多いタスクに寄せる）と、よく使ったスキル
function clWhatFor(ss, from, to, rank) {
  const byTask = {}, nTask = {}, bySkill = {};
  for (const o of ss) {
    for (const [day, counts] of Object.entries(o.skill_days || {})) {
      if (day < from || day > to) continue;
      for (const [name, n] of Object.entries(counts)) bySkill[name] = (bySkill[name] || 0) + n;
    }
    const tok = Object.entries(o.days).filter(([d]) => d >= from).reduce((a, [, v]) => a + tokOf(v), 0);
    if (!tok) continue;
    const top = Object.entries(o.tasks || {}).filter(([k, v]) => v >= 2 && BY_ID[k]).sort((a, b) => b[1] - a[1])[0];
    const k = top ? top[0] : "_none";
    byTask[k] = (byTask[k] || 0) + tok; nTask[k] = (nTask[k] || 0) + 1;
  }
  const none = byTask._none || 0, all = Object.values(byTask).reduce((a, v) => a + v, 0) || 1; delete byTask._none;
  const taskLabel = (k, html) => { const t = BY_ID[k], note = tr("{0}件の会話", { 0: nTask[k] || 0 });
    return html ? `<button class="badge" data-open-task="${esc(k)}">${esc(k)}</button><span class="cl-rank-t">${esc(t.title)}</span>` : `${k} ${t.title}（${note}）`; };
  const pre = clIsCodex(CL.agent) || CL.agent === "codex-api" ? "$" : "/";
  const skillLabel = (k, html) => html ? `<span class="memo-src">${esc(pre + k)}</span>` : pre + k;
  return `<div class="cl-two">
    <section class="panel reveal" style="--i:8"><div class="panel-head"><h2>${tr("{0}タスク別（{1}日）", { 0: I.target, 1: CL.range })}</h2></div>${rank(byTask, taskLabel, fmtTok, 8)}<p class="ask-hint">${tr("会話に2回以上出てきたタスク ID のうち、いちばん多いものに寄せています。")}${none ? tr("タスクに紐づかない会話は {0}件・{1}（{2}%）。", { 0: nTask._none, 1: fmtTok(none), 2: Math.round((none / all) * 100) }) : ""}</p></section>
    <section class="panel reveal" style="--i:9"><div class="panel-head"><h2>${tr("{0}よく使ったスキル（{1}日）", { 0: I.book, 1: CL.range })}</h2></div>${rank(bySkill, skillLabel, (n) => tr("{0}回", { 0: n }), 8)}</section>
  </div>`;
}
function clCodexPlan({ billing, plan_type: type }) {
  if (billing === "api") return tr("API キー（従量課金）");
  if (billing !== "subscription") return tr("プランを確認できません");
  const tiers = { free: "Free", go: "Go", plus: "Plus", pro: "Pro", team: "Team", business: "Business", enterprise: "Enterprise", edu: "Edu" };
  return Object.hasOwn(tiers, type)
    ? tr("ChatGPT {0}（最終記録）", { 0: tiers[type] })
    : tr("ChatGPT の契約（定額）");
}
function openClUsageDetails() {
  const A = clA();
  const billing = clBilling();
  const id = CL.agent;
  const codex = clIsCodex(id);
  const accounts = clTabs().filter((row) => row.codex_account);
  let plan = tr("プランを確認できません");
  if (codex) {
    plan = clCodexPlan({ billing, plan_type: CL.data?.limits?.plan_type });
  } else if (id === "codex-api") {
    plan = tr("OpenAI API キー（従量課金）");
  } else if (billing === "api") {
    plan = tr("API キー（従量課金）");
  } else if (billing === "subscription") {
    plan = tr("Claude の契約（定額）");
  } else if (clAccount(id)?.account_provider === "antigravity") {
    plan = tr("Google Cloud（ADC）");
  } else if (id === "antigravity") {
    plan = tr("Google アカウント（無料・定額）");
  }
  const notes = [...(CL.data?.notes || [])];
  if (CL.data?.sessions?.some((s) => s.cost === null)) notes.push("単価不明");
  const rows = codex && accounts.length ? [{ id: "codex", codex_account: tr("システム既定") }, ...accounts] : [];
  const plans = rows.length ? `<dl class="setup-dl">${rows.map((row) => `<dt>${esc(row.codex_account)}</dt><dd data-codex-plan="${esc(row.id)}">${esc(row.id === id ? plan : tr("確認しています…"))}</dd>`).join("")}</dl>` : `<p>${esc(plan)}</p>`;
  const home = A.home || CL.data?.home || "";
  const scope = clAccount(id)
    ? tr("この PC で「{0}」を使った会話を集計します。", { 0: esc(clAccount(id).codex_account || clAccount(id).claude_account || clAccount(id).account) })
    : tr("この PC の会話記録（{0}）をローカルで集計します。トークン数は目安です。", { 0: `<code>${esc(home)}</code>` });
  openDrawer(`<div class="task-top"><span class="task-id">${tr("プラン・集計範囲")}</span></div>
    <h2 class="d-title">${esc(A.name === "Claude" ? "Claude Code" : A.name)}</h2>
    <div class="d-sec"><h3>${tr("利用プラン")}</h3>${plans}<p><a class="btn sm" href="#/settings?tab=ai">${I.link}${tr("接続の設定")}</a></p></div>
    <div class="d-sec"><h3>${tr("集計範囲")}</h3>
      <p>${scope}</p>
      ${notes.length ? `<ul class="cl-ul">${notes.map((note) => `<li>${esc(tr(note))}</li>`).join("")}</ul>` : ""}
    </div>`);
  for (const cell of drawer.querySelectorAll("[data-codex-plan]")) {
    if (cell.dataset.codexPlan === id) continue;
    apiGet("/api/claude?" + new URLSearchParams({ agent: cell.dataset.codexPlan, plan: "1" })).then(
      (item) => { cell.textContent = clCodexPlan(item); },
      () => { cell.textContent = tr("プランを確認できません"); },
    );
  }
}
// Codex のプランの使用量（記録の rate_limits。primary=短い枠・secondary=長い枠）
function codexLimitMeter(L) {
  const at = L.at ? new Date(L.at).getTime() / 1000 : Date.now() / 1000, now = Date.now() / 1000;
  const lab = (m) => !m ? "" : m % 1440 === 0 ? tr("{0}日間", { 0: m / 1440 }) : m % 60 === 0 ? tr("{0}時間", { 0: m / 60 }) : tr("{0}分", { 0: m });
  const row = (k) => { const x = L[k]; if (!x) return ""; const label = lab(x.window_minutes) || (k === "primary" ? tr("短い枠") : tr("長い枠"));
    const rsS = x.resets_at || (x.resets_in_seconds != null ? at + x.resets_in_seconds : null); const reset = rsS && rsS < now;
    const pct = Math.round(x.used_percent || 0); const cls = reset ? "" : pct >= 90 ? "crit" : pct >= 70 ? "warn" : "";
    const rs = rsS ? new Date(rsS * 1000) : null; const rsT = rs ? `${mdw(rs)} ${fmtHM(rs.getHours() * 60 + rs.getMinutes())}` : "";
    const tip = tr("{0}: {1}% 使用（最終記録）{2}", { 0: label, 1: pct, 2: rsT ? tr("・リセット予定 {0}", { 0: rsT }) : "" });
    return `<div class="lim ${cls}${reset ? " reset" : ""}" title="${esc(tip)}"><span>${esc(label)}</span>${barLine(pct, { tone: cls })}<b>${pct}%</b><small class="lim-rs">${reset ? tr("リセット後の記録待ち") : rsS ? esc(limUntil(rsS)) : ""}</small></div>`; };
  return `<div class="lims">${row("primary")}${row("secondary")}<div class="lim-foot"><span>${tr("{0}の記録", { 0: esc(agoText(L.at)) })}</span></div></div>`;
}
// 接続の確認（openAgentSetup）と接続テストは agent-setup.js。つなぐ操作は設定 → AI
