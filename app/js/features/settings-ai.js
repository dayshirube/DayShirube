/* Bridge — 設定の「AI」（#/settings?tab=ai）。
 * 上から「AI とのつながり」（AI ごとのカード。対応する AI は複数の接続を持てる）・「AI の更新」（cli-updates.js）・チャットの既定値（settings-chat.js）・チャットの動き。
 * カードは連携と同じ部品（settingsIntCard。settings-integrations.js）。接続の詳しい確認は引き出し（agent-setup.js の openAgentSetup）。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

function settingsAI(a, prefs, chat) {
  return `<section class="panel reveal" style="--i:0"><div class="panel-head"><h2>${I.link}${tr("AI とのつながり")}</h2></div>
    <div class="int-list ai-conns">${aiConnCards(a)}</div></section>
  ${cliUpdatePanel()}
  ${aiAutoSwitch.settings(prefs)}
  ${chat?.agents?.some((agent) => agent.chat_defaults) ? settingsChatDefaults(chat) : ""}
  ${aiBehavior(a, prefs)}
  ${voiceSetupPanel()}`;
}

const aiDetailBtn = (id, label = tr("詳細")) => `<button type="button" class="btn sm" data-ai-conn="${esc(id)}">${esc(label)}</button>`;

// Letters instead of the makers' logos: their guidelines ask for permission before a product shows the logo.
const AI_MARKS = { claude: "Cl", "claude-api": "Cl", codex: "Cx", antigravity: "Ag" };
const aiConnIcon = (id) => (id === "bridge-ai" ? `<img src="brand/bridge-64.png" alt="" width="26" height="26">`
  : `<span class="ai-mark" aria-hidden="true">${esc(AI_MARKS[id] || String(id).slice(0, 2))}</span>`);

function aiConnCards(a) {
  const by = Object.fromEntries(a.agents.map((x) => [x.id, x]));
  const cards = [aiBridgeCard(a, by["bridge-ai"] || by["codex-api"])];
  for (const row of a.agents.filter((agent) => !agent.bridge_ai && !["bridge-ai", "codex-api"].includes(agent.id))) {
    const { id, label: name, how, ok } = row;
    const icon = ["claude", "codex", "antigravity"].includes(id) ? aiConnIcon(id) : I.term;
    cards.push(row.connection ? aiAcctCard(row, icon) : settingsIntCard({
      id, icon, name, desc: tr(how || ""), on: ok, status: ok ? tr("使える") : "",
      actions: aiDetailBtn(id, ok ? tr("詳細") : tr("つなぐ")),
    }));
  }
  return cards.join("");
}

// DayShirube AI settings for the personal key, cost and budget.
function aiBridgeCard(a, row) {
  const ok = (b, t) => `<span class="badge ${b ? "st-done" : "st-waiting"}">${b ? I.check : I.alert}${esc(t)}</span>`;
  const sw = `<label class="ds-switch"><input type="checkbox" data-set-bridge-ai ${a.bridge_ai ? "checked" : ""} ${SETTINGS.saving ? "disabled" : ""} aria-label="${tr("DayShirube AI を使う")}"><span class="ds-switch-track" aria-hidden="true"></span></label>`;
  if (a.cloud_linked && !a.key_saved) loadSettingsAccount();
  const account = a.cloud_linked && !ACCT.error && !ACCT.data?.key_invalid && ACCT.data?.linked ? ACCT.data : null;
  const ready = a.bridge_ai && (a.key_saved || account?.plan?.ai);
  const linked = a.bridge_ai && account;
  const keyStatus = a.key_saved
    ? `${ok(true, tr("保管済み"))} <small class="sub">${esc(a.key_name || "")}</small>`
    : `${ok(false, tr("未登録"))} <small class="sub">${tr("メモ帳に貼ると保管されます")}</small>`;
  const keyPage = `<a class="btn sm" href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">${tr("OpenAI Platform で発行")} ↗</a>`;
  const usageLink = `<a class="btn sm" href="#/claude?tab=usage" data-set-open-usage>${tr("利用明細")}</a>`;
  const unknownPrice = a.usage?.groups?.some((item) => item.unknown_price_count);
  const monthCost = Number.isFinite(a.month_cost)
    ? unknownPrice && !a.month_cost ? tr("単価不明") : "$" + a.month_cost.toFixed(a.month_cost >= 10 ? 0 : 3)
    : tr("使用量を取得できません");
  const localRows = a.bridge_ai && a.key_saved ? [
    [tr("今月の代金（目安）"), `<b>${esc(monthCost)}</b> ${unknownPrice && a.month_cost ? `<small class="sub">${tr("単価不明の利用を含みます")}</small>` : ""} ${usageLink}`],
    [tr("このPCの予算目安"), settingsQuota(a)],
  ] : [];
  const rows = [[tr("OpenAI の API キー"), `${keyStatus} ${keyPage}`], ...localRows];
  const keyFields = `<dl class="setup-dl ai-dl">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
  const personal = a.key_saved ? keyFields : `<details><summary>${tr("個人の API キーを使う")}</summary>${keyFields}</details>`;
  const status = !a.bridge_ai ? tr("使わない") : ready ? tr("使える") : linked ? tr("接続済み") : tr("未設定");
  return settingsIntCard({ id: "bridge-ai", icon: aiConnIcon("bridge-ai"), name: "DayShirube AI",
    desc: a.key_saved ? tr(row?.how || "振り分けて安く済ませる（従量課金）") : linked ? tr(account.plan?.plan_name || "アカウント") : "",
    on: ready, warn: a.bridge_ai && !ready && !linked, status,
    actions: sw,
    body: `<p class="sub ai-note">${tr("依頼やタスク・予定を OpenAI に送ります（最大30日保存されることがあります）。")} <a data-read-page href="https://developers.openai.com/api/docs/guides/your-data" target="_blank" rel="noopener noreferrer">${tr("詳しく")}</a></p>
      ${!a.key_saved ? `<div class="acct-actions"><a class="btn sm" href="#/settings?tab=usage" data-set-tab="usage">${tr("プランと利用状況")}</a></div>` : ""}
      ${personal}` });
}

// 既定のアカウントと、追加した接続（契約ごと）を行で並べる
function aiAcctCard(row, icon) {
  const { id: kind, connection: K } = row, accts = row.accounts || [];
  const line = (id, name, note, good, badge, extra = "") => `<div class="ai-acct">
    <div class="ai-acct-name"><b>${esc(name)}</b><small class="sub">${esc(note)}</small></div>
    <span class="badge ${good ? "st-done" : "st-waiting"}">${good ? I.check : I.alert}${esc(badge)}</span>${extra}
    ${aiDetailBtn(id, good ? tr("詳細") : tr("ログイン"))}</div>`;
  const rows = [line(kind, tr("既定のアカウント"), tr("ターミナルの {0} と同じログイン", { 0: K.cmd }), row.ok, row.ok ? tr("使える") : tr("未設定"), cliUpdateBadge(kind)),
    ...accts.map((x) => line(x.id, x.name, tr("チャットでは「{0}」", { 0: `${row.label}（${x.name}）` }), x.login, x.login ? tr("ログイン済み") : tr("要ログイン")))];
  return settingsIntCard({ id: kind, icon, name: row.label, desc: tr(row.how), on: row.ok || accts.some((x) => x.login),
    status: accts.length ? tr("{0}件の接続", { 0: accts.length + 1 }) : row.ok ? tr("使える") : "",
    actions: `<button type="button" class="btn sm" data-ai-acct-add="${kind}">${I.plus}${tr("アカウントを追加")}</button>`,
    body: `<div class="ai-accts">${rows.join("")}</div>` });
}

// チャットの動き: 新しい会話の許可・上限に達したときの引き継ぎ・自動で動くもの
function aiBehavior(a, prefs) {
  const skillPickHelp = !a.bridge_ai
    ? tr("自動選択を使うには、DayShirube AI を有効にしてください")
    : a.cloud_linked
      ? tr("DayShirube Cloud でスキルを選びます。依頼の文とスキルの名前・説明を送り、試用枠・利用枠を使います")
      : a.key_saved
        ? tr("送る前に、依頼の文とスキルの名前・説明を OpenAI の Decisions API に送り、合うスキル（0〜2個）を AI に伝えます")
        : tr("自動選択を使うには、DayShirube Cloud に接続するか、個人の OpenAI API キーを登録してください");
  const blocks = [
    prefs?.labels.chat_mode ? settingsChatMode(prefs) : "",
    prefs?.labels.ask_mode ? settingsAskMode(prefs) : "",
    ...(prefs ? ["chat_auto_handoff", "codex_auto_handoff"].filter((key) => prefs.labels[key]).map((key) => settingsAutoHandoff(prefs, a.agents, key)) : []),
    chatAppOk() ? `<div class="set-agent"><div><b>${tr("承認の記憶")}</b><small class="sub">${tr("「次回も許可」「この会話では許可」で覚えた操作を忘れさせます")}</small></div>
      <button type="button" class="btn sm" data-set-forget-approvals>${tr("記憶を消す")}</button></div>` : "",
  ].filter(Boolean);
  const switches = prefs ? `<div class="set-block">
      ${setPrefSwitch(prefs, "auto_worklog")}
      ${prefs.labels.auto_learning_notes ? setPrefSwitch(prefs, "auto_learning_notes", tr("学習パックが質問・要点・作業場所を未整理の学びと学習ログに残します。オフでも個別に保存を頼めます")) : ""}
      ${prefs.labels.token_coach_history ? setPrefSwitch(prefs, "token_coach_history", tr("このPCの複数アカウントのClaude Code・Codexの過去の会話を読み、使用量・会話名・フォルダ名・依頼の冒頭最大44字などを保存します。AI 研究室の代金計算にも使います。オフにしても保存済みの記録は残ります")) : ""}
      ${prefs.labels.outside_guard ? setPrefSwitch(prefs, "outside_guard", tr("Claude が Web やメールなどを読んだ会話では、「おまかせ」でも、送信・公開・制限を外した実行の前に承認カードで確認します")) : ""}
      ${setPrefSwitch(prefs, "pack_welcome", tr("パックの画面を初めて開いたとき、AI と使い始める案内を出します"))}
      ${setPrefSwitch(prefs, "skill_pick", skillPickHelp, !(a.bridge_ai && (a.key_saved || a.cloud_linked)))}
      ${prefs.labels.skill_grow ? setPrefSwitch(prefs, "skill_grow", tr("チャットで確かめた改善点を記録し、同じスキルに気づきが2件以上たまると、手順書と気づきを Claude Code に送って改善案を作ります")) : ""}
      ${prefs.labels.skill_grow_auto_adopt ? setPrefSwitch(prefs, "skill_grow_auto_adopt", tr("気づき1件から案を作り、権限・承認・送信・公開・削除に関する表現を検出すると確認待ちにします") + " " + tr("小さな直しも比較試験に合格した場合だけ自動で採用します。"), !prefs.values.skill_grow) : ""}
      ${prefs.labels.skill_seed ? setPrefSwitch(prefs, "skill_seed", a.bridge_ai && prefs.values.skill_pick
        ? tr("週に1回、合うスキルが無かった依頼の文（先頭120字）と使えるスキルの名前・説明を Claude Code に送り、3回以上くり返した作業の手順書の案を「スキルを育てる」に出します")
        : tr("週に1回、この PC の Claude Code の会話からスキルを使わなかった依頼の文（先頭120字）を集め、使えるスキルの名前・説明と一緒に Claude Code に送り、3回以上くり返した作業の手順書の案を「スキルを育てる」に出します")) : ""}
    </div>` : "";
  if (!blocks.length && !switches) return "";
  return `<section class="panel reveal" style="--i:2"><div class="panel-head"><h2>${I.chat}${tr("チャットの動き")}</h2></div>
    ${blocks.length ? `<div class="set-block">${blocks.join("")}</div>` : ""}${switches}</section>`;
}

// 接続を足す・名前を変える・外す（/api/agent-setup。action は add-claude・rename-codex など）
const aiAcctKind = (id) => id.replace(/-[0-9a-f]{32}$/, "");
async function aiAcctPost(body) {
  const row = await api("/api/agent-setup", body);
  CH.stale = true; CL.cache = {}; CL.data = null;
  await loadSettings(true);
  return row;
}
async function aiAcctAdd(kind) {
  const row = SETTINGS.data?.ai?.agents.find((agent) => agent.id === kind);
  if (!row?.connection) return;
  const name = await ask({ title: tr("{0} のアカウントを追加", { 0: row.label }), label: tr("接続名"), placeholder: tr("仕事用"),
    singleLine: true, required: true, maxLength: 40, ok: tr("追加"),
    hint: tr("追加したあと、表示されるコマンドでログインします。") });
  if (!name) return;
  const fields = {};
  for (const field of row.connection.fields) {
    const value = await ask({ title: tr("{0} のアカウントを追加", { 0: row.label }), label: tr(field.label), hint: tr(field.hint),
      singleLine: true, required: true, maxLength: 80, ok: tr("追加") });
    if (!value) return;
    fields[field.key] = value;
  }
  try { const added = await aiAcctPost({ action: "add-" + kind, name, ...fields }); openAgentSetup(added.id); }
  catch (e) { toast(tr(e.message), "err"); }
}
async function aiAcctRename(id, cur) {
  const name = await ask({ title: tr("接続名を変える"), label: tr("接続名"), value: cur, singleLine: true, required: true, maxLength: 40, ok: tr("保存") });
  if (!name || name === cur) return;
  try { await aiAcctPost({ action: "rename-" + aiAcctKind(id), id, name }); openAgentSetup(id); toast(tr("接続名を変えました"), "ok"); }
  catch (e) { toast(tr(e.message), "err"); }
}
async function aiAcctRemove(id, cur, note) {
  const detail = note || "この接続のログインと会話の記録を、この PC から消します。";
  if (!await askOk(tr("「{0}」を外しますか？", { 0: cur }) + "\n" + tr(detail))) return;
  try { await aiAcctPost({ action: "remove-" + aiAcctKind(id), id }); closeDrawer(); toast(tr("接続を外しました"), "ok"); }
  catch (e) { toast(tr(e.message), "err"); }
}

document.addEventListener("click", (e) => {
  const conn = e.target.closest("[data-ai-conn]"); if (conn) { openAgentSetup(conn.dataset.aiConn); return; }
  const add = e.target.closest("[data-ai-acct-add]"); if (add) { aiAcctAdd(add.dataset.aiAcctAdd); return; }
  const ren = e.target.closest("[data-ai-acct-rename]"); if (ren) { aiAcctRename(ren.dataset.aiAcctRename, ren.dataset.name); return; }
  const rm = e.target.closest("[data-ai-acct-remove]"); if (rm) aiAcctRemove(rm.dataset.aiAcctRemove, rm.dataset.name, rm.dataset.note);
});
