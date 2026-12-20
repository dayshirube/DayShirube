/* AI エージェントのスキルと、場所ごとのルール・設定 */
"use strict";

const HOOK_IDEAS = [
  ["データ編集後のチェック", "data/ を書き換えたら自動で tasks.py check を実行し、壊れていたらその場で直させる", "PostToolUse（Edit・Write）"],
  ["自分用ファイルの保護", "launcher.private.yaml を cat などのコマンドで読もうとしたら止める（今の禁止設定は Read ツールだけ）", "PreToolUse（Bash）"],
  ["終わったら通知", "長い作業が終わったら OS の通知を出す", "Stop・Notification"],
  ["セッション開始時の状況共有", "セッションを始めたら今日の予定と期限を自動で読み込ませる", "SessionStart"],
];
// ルール・設定: AI を列、項目を行にした比較表。生の設定は <details> の中に入れる
const HOOK_ROLES = { check_after_edit: "編集後にデータをチェック", guard_private: "自分用・秘密のファイルを守る",
  notify_done: "終わったら通知", session_brief: "開始時に今日の予定を渡す" };
const DENY_VERBS = { Read: "読む", Edit: "書く", Write: "書く", Bash: "コマンド", Grep: "検索", Glob: "検索" };
const tbMore = (label, items) => items.length ? `<details class="tb-more"><summary>${label}</summary><ul class="cl-ul">${items.join("")}</ul></details>` : "";
const tbNone = (t) => `<span class="sub">${t}</span>`;

function tbDenyFiles(x) {
  const files = new Map();
  for (const { rule } of x.perms.deny) {
    const m = rule.match(/^(\w+)\((.+)\)$/);
    const file = m ? m[2].split("/").pop() : rule, verb = m ? tr(DENY_VERBS[m[1]] || m[1]) : "";
    if (!files.has(file)) files.set(file, new Set());
    if (verb) files.get(file).add(verb);
  }
  return files;
}
const tbGuarded = (x) => x.perms.deny.length > 0 || x.hooks.some((h) => /guard_private/.test(h.command));

function tbRows(cols) {
  const docBtn = (x, path) => D.root && path.startsWith(D.root + "/") && !x.user ? ` <button class="btn sm" data-doc="${esc(path)}">${tr("{0}中身", { 0: I.file })}</button>` : "";
  const claudeGuard = cols.some(({ agent, scope }) => agent.id === "claude" && tbGuarded(scope));
  return [
    [tr("ルール"), ({ scope: x }) => {
      const r = x.claude_md, name = esc(r.path.split("/").pop());
      const extra = (r.extra || []).map((n) => `<div class="sub">＋ rules/${esc(n)}${docBtn(x, x.path + "/.claude/rules/" + n)}</div>`).join("");
      return r.exists ? `<b>${name}</b> ${tr("{0}行", { 0: r.lines })}・${esc(agoText(r.mtime))}${docBtn(x, r.path)}${extra}`
        : tbNone(x.user ? tr("{0} なし（任意）", { 0: name }) : tr("{0} なし", { 0: name }));
    }],
    [tr("スキル"), ({ scope: x }) => (x.skills ? tr("{0}件", { 0: x.skills }) : tbNone(tr("なし"))) + (x.agents.length ? `<div class="sub">${tr("エージェント {0}", { 0: x.agents.map(esc).join("、") })}</div>` : "")],
    [tr("許可"), ({ agent, scope: x }) => {
      if (agent.id === "claude" || agent.id === "antigravity") {
        const n = x.perms.allow.length;
        return n ? tbMore(tr("{0}件", { 0: n }), x.perms.allow.map((r) => `<li><code>${esc(r.rule)}</code></li>`))
          : tbNone(x.user ? tr("追加なし（毎回確認）") : tr("ユーザー共通と同じ"));
      }
      const v = ["approval_policy", "sandbox_mode"].filter((k) => x.misc[k]).map((k) => `${esc(k)}: <code>${esc(x.misc[k])}</code>`);
      return v.length ? v.join("<br>") : tbNone(x.user ? tr("Codex の既定") : tr("ユーザー共通と同じ"));
    }],
    [tr("秘密の保護"), ({ agent, scope: x }) => {
      if (agent.id === "claude") {
        const files = [...tbDenyFiles(x)].map(([f, v]) => `<li><code>${esc(f)}</code>${v.size ? ` <span class="sub">${[...v].join("・")}</span>` : ""}</li>`);
        const hook = x.hooks.some((h) => /guard_private/.test(h.command));
        if (!files.length && !hook) return tbNone(tr("なし"));
        return `${I.check}${tr("設定で止める")}<ul class="cl-ul">${files.join("")}</ul>${hook ? `<div class="sub">${tr("コマンドでの読み取りもフックで止める")}</div>` : ""}`;
      }
      if (x.claude_md.private_rule) return `${tr("ルールの文で指示")}<div class="sub">${tr("設定では止められない")}</div>`;
      return claudeGuard ? `<span class="tb-bad">${I.alert}${tr("なし")}</span>` : tbNone(tr("なし"));
    }],
    [tr("フック"), ({ agent, scope: x }) => agent.id !== "claude" ? tbNone("—") : x.hooks.length
      ? `<ul class="cl-ul">${x.hooks.map((h) => {
          const key = (h.command.match(/(\w+)\.py/) || [])[1];
          return `<li title="${esc(h.event + (h.matcher ? " [" + h.matcher + "] " : " ") + h.command)}">${esc(HOOK_ROLES[key] ? tr(HOOK_ROLES[key]) : h.event + (key ? "：" + key : ""))}</li>`;
        }).join("")}</ul>` : tbNone(tr("なし"))],
    [tr("外部ツール（MCP）"), ({ scope: x }) => x.mcp.length ? x.mcp.map((m) => `<span title="${esc(m.from)}">${esc(m.name)}</span>`).join("、") : tbNone(tr("なし"))],
    [tr("記憶"), ({ agent, scope: x }) => agent.id !== "claude" ? tbNone("—") : x.memory.length
      ? tbMore(tr("{0}件", { 0: x.memory.length }), x.memory.map((n) => `<li>${esc(n)}</li>`)) : tbNone(tr("なし"))],
    [tr("モデルなど"), ({ agent, scope: x }) => {
      const v = Object.entries(x.misc).filter(([k]) => agent.id === "claude" || !["approval_policy", "sandbox_mode"].includes(k));
      return v.length ? v.map(([k, val]) => `${esc(k)}: <code>${esc(val)}</code>`).join("<br>") : tbNone(tr("既定"));
    }],
  ];
}

// 表の上に出す「気になる点」。各 AI の警告と、AI どうしの差から作る
function tbIssues(cols) {
  const out = [];
  for (const { agent, scope } of cols) for (const w of scope.warn) out.push(`${agent.label}: ${w}`);
  const claude = cols.find(({ agent }) => agent.id === "claude");
  if (claude && tbGuarded(claude.scope)) {
    const open = cols.filter(({ agent, scope }) => agent.id !== "claude" && !scope.claude_md.private_rule).map(({ agent }) => agent.label);
    if (open.length) out.push(tr("{0} には、自分用・秘密のファイルを扱わない設定もルールの文もありません", { 0: open.join("・") }));
  }
  const max = Math.max(0, ...cols.map(({ scope }) => scope.skills));
  const none = cols.filter(({ scope }) => !scope.skills).map(({ agent }) => agent.label);
  if (!cols[0]?.scope.user && max && none.length)
    out.push(tr("{0} はこの場所でスキルを使えません（ほかは {1}件）", { 0: none.join("・"), 1: max }));
  return out;
}

function tbCells(cols, html) {   // 隣の AI と同じ中身はまとめる（AGENTS.md を共有する AI など）
  const tds = [];
  for (let i = 0; i < html.length; i++) {
    let n = 1;
    while (i + n < html.length && html[i + n] === html[i]) n++;
    tds.push(n > 1 ? `<td colspan="${n}" class="tb-same" title="${esc(tr("{0} で共通", { 0: cols.slice(i, i + n).map(({ agent }) => agent.label).join("・") }))}">${html[i]}</td>` : `<td>${html[i]}</td>`);
    i += n - 1;
  }
  return tds.join("");
}
const tbHead = (cols) => `<thead><tr><th></th>${cols.map(({ agent }) => `<th scope="col">${esc(agent.label)}</th>`).join("")}</tr></thead>`;

function toolboxRuleTable(cols) {
  const rows = tbRows(cols).map(([label, cell]) => `<tr><th scope="row">${label}</th>${tbCells(cols, cols.map(cell))}</tr>`).join("");
  return `<div class="panel reveal tb-rules"><table>${tbHead(cols)}<tbody>${rows}</tbody></table></div>`;
}

// ハーネス: 元（rules/harness.yaml ＋ data/harness.yaml）の約束を、AI ごとにどの強さで守っているか（tools/harness.py）
const HARNESS_LEVELS = { set: ["設定で止める", "tb-set"], chat: ["チャットで守る", "tb-chat"], text: ["文で頼む", "tb-text"], none: ["なし", "tb-off"] };
function toolboxHarness(cols) {
  const h = TOOLBOX.harness;
  if (!h || h.error) return h?.error ? `<div class="cl-warn">${I.alert}<span>${esc(h.error)}</span></div>` : "";
  const cell = (lv) => { const [label, cls] = HARNESS_LEVELS[lv] || HARNESS_LEVELS.none; return `<span class="tb-lv ${cls}">${lv === "set" ? I.check : ""}${esc(tr(label))}</span>`; };
  const detail = (d) => d.length > 2 ? tbMore(tr("{0}件", { 0: d.length }), d.map((x) => `<li>${esc(tr(x))}</li>`)) : d.map((x) => esc(tr(x))).join("<br>");
  const rows = h.items.map((it) => `<tr><th scope="row"><b>${esc(tr(it.label))}</b><div class="sub">${detail(it.detail)}</div></th>
    ${tbCells(cols, cols.map(({ agent }) => cell(agent.id === "claude" ? it.claude : it.other)))}</tr>`).join("");
  const drift = h.drift.length ? `<div class="cl-warn">${I.alert}<span>${tr("配った先が元と違います")}<small class="sub">${h.drift.map((x) => esc(tr("{0} が元と違う", { 0: tr(x.replace(/ が元と違う$/, "")) }))).join("<br>")}</small></span>
    <button class="btn sm" data-harness-build>${I.refresh}${tr("配り直す")}</button></div>` : "";
  return `<section class="panel reveal tb-rules tb-harness"><div class="panel-head"><h2>${I.shield}${tr("約束（ハーネス）")}</h2>
      <button class="btn sm" data-harness-edit>${I.chat}${tr("約束を足す・やめる")}</button></div>
    ${drift ? `<div class="tb-issues">${drift}</div>` : ""}
    <table>${tbHead(cols)}<tbody>${rows}</tbody></table>
    <p class="sub tb-note">${tr("元は rules/harness.yaml（共通）と data/harness.yaml（自分用）。「チャットで守る」は DayShirube のチャットから使ったときだけ効きます。")}</p></section>`;
}

const TOOLBOX = { agents: [], data: new Map(), errors: new Map(), loading: false, started: false, scope: "", harness: null };

function showingSkillEffects() {
  return SERVED && route() === "toolbox" && new URLSearchParams(location.hash.split("?")[1]).has("effects");
}

function paintToolbox() {
  // A delayed list response must not discard the open menu or filters in Outcomes.
  if (!["toolbox", "toolbox-rules"].includes(route()) || showingSkillEffects()) return;
  render(false);
  const chart = drawer.querySelector(".skill-insights[data-skill-path]");
  if (chart) chart.innerHTML = toolboxSkillUsage(chart.dataset.skillPath);
}

async function loadToolbox(force = false) {
  if (TOOLBOX.loading || (TOOLBOX.started && !force)) return;
  TOOLBOX.loading = true;
  TOOLBOX.started = true;
  TOOLBOX.errors.clear();
  if (force) paintToolbox();
  try {
    // 起動中の旧サーバーも同じ URL で一覧と Claude の集計を返す。
    const url = "/api/claude?view=toolbox";
    const overview = await apiGet(url);
    TOOLBOX.harness = overview.harness || null;
    TOOLBOX.agents = overview.tabs.filter(a => a.ok);
    await Promise.all(TOOLBOX.agents.map(async agent => {
      try {
        const available = overview.agent === agent.id ? overview : (!force && CL.cache[agent.id]);
        const data = available || await apiGet(url + "&agent=" + encodeURIComponent(agent.id));
        TOOLBOX.data.set(agent.id, { scopes: data.scopes, skills: data.skills });
      } catch (ex) {
        TOOLBOX.errors.set(agent.id, tr("{0} の記録を取得できませんでした（{1}）", { 0: agent.label, 1: ex.message }));
      }
      paintToolbox();
    }));
  } catch (ex) {
    TOOLBOX.errors.set("tabs", tr("AIの一覧を取得できませんでした（{0}）", { 0: ex.message }));
  } finally {
    TOOLBOX.loading = false;
    paintToolbox();
  }
}

function toolboxSkillGroups(agents) {
  const skills = new Map();
  for (const agent of agents) {
    for (const skill of TOOLBOX.data.get(agent.id).skills) {
      const key = skill.real || skill.path;
      if (!skills.has(key)) skills.set(key, []);
      skills.get(key).push({ agent, skill });
    }
  }
  return skills;
}

function toolboxSkillUsage(path) {
  const agents = TOOLBOX.agents.filter(agent => TOOLBOX.data.has(agent.id));
  const groups = toolboxSkillGroups(agents);
  const rows = groups.get(path) || [...groups.values()].find(group => group.some(row => row.skill.path === path));
  if (!rows) return "";
  const source = (rows.find(row => row.skill.path === path) || rows[0]).skill;
  const counts = rows.map(({ agent, skill }) => agent.id !== "antigravity" && Number.isFinite(skill.count) && skill.count >= 0 ? skill.count : null);
  const max = Math.max(1, ...counts.filter(n => n !== null));
  const bars = rows.map(({ agent, skill }, i) => {
    const count = counts[i];
    const track = count === null ? "" : `<i style="width:${100 * count / max}%"></i>`;
    const last = skill.last ? `<small title="${esc(skill.last)}">${esc(tr("最終使用"))} ${esc(agoText(skill.last))}</small>` : "";
    return `<li><span>${esc(agent.label)}</span><span class="skill-track" aria-hidden="true" ${count === null ? "hidden" : ""}>${track}</span>
      <span class="skill-count">${count === null ? esc(tr("未集計")) : esc(tr("{n}回", { n: count.toLocaleString(uiLocale()) }))}</span>${last}</li>`;
  }).join("");
  return `<div class="skill-insights-head"><strong>${esc(source.name)}</strong>
    <div class="memo-actions"><button type="button" class="btn sm" data-skill-improve="${esc(path)}" data-skill-name="${esc(source.name)}" data-skill-project="${esc(source.project || "")}">${I.chat}${esc(tr("改善を相談"))}</button>
    ${SERVED ? `<button type="button" class="btn sm" data-sg-note="${esc(path)}" data-sg-name="${esc(source.name)}">${I.plus}${tr("気づきを記録")}</button>` : ""}</div></div>
    <figure><figcaption>${esc(tr("AI別の使用回数（目安）"))}</figcaption><ul>${bars}</ul></figure>`;
}

function toolboxSkills(agents) {
  const skills = toolboxSkillGroups(agents);
  const q = state.q.trim().toLowerCase();
  const groups = new Map();
  for (const rows of skills.values()) {
    const { name, description } = rows[0].skill;
    const scope = [...new Set(rows.map(row => row.skill.scope))].join(" ／ ");
    if (q && ![name, description, ...rows.map(r => r.agent.label + " " + r.skill.scope)].join(" ").toLowerCase().includes(q)) continue;
    if (!groups.has(scope)) groups.set(scope, []);
    groups.get(scope).push(rows);
  }
  const card = rows => {
    const skill = rows[0].skill;
    const source = rows.find(r => D.root && r.skill.path.startsWith(D.root + "/"))?.skill || skill;
    const path = source.path;
    const description = skill.description.split(/(?<=。)|(?<=\.)\s+/u)[0];
    return `<button type="button" class="toolbox-skill" data-doc="${esc(path)}" aria-label="${esc(tr("{name}の手順を読む", { name: skill.name }))}">
      <span class="skill-title"><strong>${esc(skill.name)}</strong>${I.right}</span>
      <span class="skill-description">${esc(description)}</span>
      <span class="skill-agents">${rows.map(r => `<span>${esc(r.agent.label)}</span>`).join("")}</span>
    </button>`;
  };
  return Array.from(groups, ([scope, rows]) => `<section class="panel reveal"><div class="panel-head"><h2>${I.folder}${esc(scope)} <span class="count">${rows.length}</span></h2></div>
    <div class="toolbox-skills">${rows.sort((a, b) => a[0].skill.name.localeCompare(b[0].skill.name, uiLocale())).map(card).join("")}</div></section>`).join("") ||
    `<div class="empty">${q ? tr("検索に一致するスキルはありません") : tr("スキルは見つかりませんでした")}</div>`;
}

function toolboxRules(agents) {
  const scopes = new Map();
  for (const agent of agents) {
    for (const scope of TOOLBOX.data.get(agent.id).scopes) {
      const key = scope.user ? "user" : scope.path;
      if (!scopes.has(key)) scopes.set(key, []);
      scopes.get(key).push({ agent, scope });
    }
  }
  if (!scopes.size) return `<div class="empty">${tr("ルール・設定は見つかりませんでした")}</div>`;
  const selected = scopes.has(TOOLBOX.scope) ? TOOLBOX.scope : scopes.has(D.root) ? D.root : scopes.keys().next().value;
  const scopeLabel = (scope) => scope.user || scope.path === D.root ? tr(scope.label) : scope.label;
  const picker = pickHtml({ cap: tr("場所"), icon: "folder", label: scopeLabel(scopes.get(selected)[0].scope), down: true, title: tr("場所を選ぶ"),
    groups: [{ items: Array.from(scopes, ([key, rows]) => ({ attrs: `data-toolbox-scope="${esc(key)}"`, name: scopeLabel(rows[0].scope),
      note: key === "user" ? "" : cwdShort(key), on: key === selected })) }] });
  const cols = scopes.get(selected), here = cols[0].scope;
  const issues = tbIssues(cols).map((w) => `<div class="cl-warn">${I.alert}<span>${esc(w)}</span>
    <button class="btn sm" data-toolbox-fix="${esc(w)}" data-path="${esc(here.path)}" data-project="${esc(here.project || "")}">${I.chat}${tr("AIに直してもらう")}</button></div>`).join("");
  const claude = agents.some(a => a.id === "claude") && TOOLBOX.data.get("claude");
  const ideas = selected === "user" && claude && !claude.scopes.some(x => x.hooks.length)
    ? `<section class="panel"><div class="panel-head"><h2>${tr("Claude Code で使えるフック")}</h2></div><div class="cl-grid">${HOOK_IDEAS.map(([name, desc, event]) => `<div class="cl-skill"><b>${esc(tr(name))}</b><p>${esc(tr(desc))}</p><small>${esc(event)}</small></div>`).join("")}</div></section>` : "";
  return `<div class="memo-actions toolbox-location">${picker}${here.user ? "" : `<span class="sub" title="${esc(here.path)}">${esc(cwdShort(here.path))}</span>`}</div>
    ${selected === D.root ? toolboxHarness(cols) : ""}
    ${issues ? `<div class="tb-issues">${issues}</div>` : ""}<h3 class="tb-sub">${tr("AI ごとの設定")}</h3>${toolboxRuleTable(cols)}${ideas}`;
}

function skillSections() {
  return `<div data-skill-tabs aria-label="${tr("スキル")}"></div>`;
}

function viewToolbox() {
  if (showingSkillEffects()) {
    return `${agentPageHead("toolbox")}${skillSections()}
      <section class="ah" data-effects>${loadingShape("rows")}</section>`;
  }
  if (SERVED && !TOOLBOX.started) loadToolbox();
  const rules = route() === "toolbox-rules";
  const head = agentPageHead(route(), `${SERVED && !rules ? `<button class="btn" data-skill-install>${I.plus}${tr("スキルを入れる")}</button><button class="btn" data-skill-grow>${tr("スキルを育てる")}</button>` : ""}${SERVED ? `<button class="btn" data-toolbox-refresh ${TOOLBOX.loading ? "disabled" : ""} title="${tr("読み直す")}">${I.refresh}${TOOLBOX.loading ? tr("集計中…") : tr("更新")}</button>` : ""}`)
    + (SERVED && !rules ? skillSections() : "");
  if (!SERVED) return head + `<div class="readonly-note">${tr("DayShirube のサーバーを起動すると確認できます。")}</div>`;
  const errors = [...TOOLBOX.errors.values()].map(err => `<div class="readonly-note" role="status">${I.alert}${esc(err)} <button class="btn sm" data-toolbox-refresh ${TOOLBOX.loading ? "disabled" : ""}>${tr("再試行")}</button></div>`).join("");
  const agents = TOOLBOX.agents.filter(a => TOOLBOX.data.has(a.id));
  if (!agents.length) return head + errors + (TOOLBOX.loading ? loadingShape("cards", tr("集計中…")) : errors ? "" : `<div class="empty">${tr("利用できるAIが見つかりませんでした")}</div>`);
  return head + errors + (rules ? toolboxRules(agents) : toolboxSkills(agents));
}

document.addEventListener("click", e => {
  if (e.target.closest("[data-toolbox-refresh]")) return loadToolbox(true);
  const opt = e.target.closest("[data-toolbox-scope]");
  if (opt) { chatPickClose(); TOOLBOX.scope = opt.dataset.toolboxScope; paintToolbox(); }
  if (e.target.closest("[data-harness-build]")) {
    api("/api/harness", {}).then((r) => { TOOLBOX.harness = r.status; toast(r.done.length ? tr("配り直しました: {0}", { 0: r.done.join("、") }) : tr("元と同じです")); loadToolbox(true); })
      .catch((ex) => toast(tr("配り直せませんでした（{0}）", { 0: ex.message }), "err"));
    return;
  }
  if (e.target.closest("[data-harness-edit]")) return chatOpenNew({ proj: "" }, [tr("DayShirube のハーネス（AI に守らせる約束）を見直します。"),
    tr("元は本体の rules/harness.yaml（共通。ここは直さない）と、ワークスペースの data/harness.yaml（自分用の追加・取りやめ。無ければ作る）です。書き方は docs/harness.md を読んでください。"),
    tr("何を足す・やめるかを私に聞いてから data/harness.yaml を直し、`python3 tools/tasks.py harness build` で各 AI へ配って、`python3 tools/tasks.py harness` で結果を見せてください。")].join("\n"), tr("約束の見直し"));
  const fix = e.target.closest("[data-toolbox-fix]");
  if (fix) chatOpenNew({ proj: fix.dataset.project }, [tr("AI エージェントの「ルール・設定」で、次の点が出ています。"), fix.dataset.toolboxFix, tr("場所: {0}", { 0: fix.dataset.path }), "",
    tr("原因を確かめて、直し方の案を示してください。設定やルールのファイルを変える前に、変更内容を見せて確認を取ってください。")].join("\n"), tr("ルール・設定の見直し"));
});

document.addEventListener("click", async e => {
  const btn = e.target.closest("[data-skill-improve]");
  if (!btn) return;
  const { skillName, skillImprove, skillProject } = btn.dataset;
  const experience = await ask({ title: tr("{0} の改善", { 0: skillName }), label: tr("使って気づいたこと"),
    placeholder: tr("例：週報を書くとき、前回の Try を毎回探し直している"), required: true, ok: tr("AIに相談する") });
  if (!experience) return;
  const prompt = [tr("スキル「{0}」の改善を相談します。対象の手順書は {1} です。", { 0: skillName, 1: skillImprove }),
    tr("使って気づいたこと"), experience, "",
    tr("対象の手順を読んで、次回の作業に役立つ変更案と試し方を示してください。自分用に配布スキルを変える場合は、ワークスペースの個人スキルへの反映を検討してください。"),
    tr("変更するファイルを示し、私が反映を頼んだら手順を更新して使えることを確認してください。")].join("\n");
  if (drawer.contains(btn)) await closeDrawer();
  chatOpenNew({ proj: skillProject }, prompt, tr("{0} の改善", { 0: skillName }));
});
