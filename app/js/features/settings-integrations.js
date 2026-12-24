/* Bridge — 設定の「連携」（#/settings?tab=integrations）。外のサービスとのつながりを、同じ形のカードで並べる。
 * Google カレンダー（書き出し・取り込みは profile.yaml の preferences）・Slack（slack.js の settingsSlack）・Jira（ボードの中の画面へ）。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// 連携のカード1枚: アイコン・名前・ひとこと・状態・操作（右）・中身（下）。on=つながっている。status で状態の文言を変えられる（warn=注意の色）
function settingsIntCard({ id = "", icon = "", name, desc = "", on = false, status = "", warn = false, actions = "", body = "" }) {
  const st = status || (on ? tr("つながっています") : tr("未設定"));
  const cls = warn ? "st-waiting" : on ? "st-done" : "int-off";
  return `<article class="int-card${on ? " on" : ""}"${id ? ` data-int="${esc(id)}"` : ""}>
    <div class="int-head"><span class="int-icon" aria-hidden="true">${icon}</span>
      <div class="int-name"><b>${esc(name)}</b>${desc ? `<small class="sub">${esc(desc)}</small>` : ""}</div>
      <span class="badge ${cls}">${warn ? I.alert : on ? I.check : ""}${esc(st)}</span>
      ${actions ? `<div class="int-actions">${actions}</div>` : ""}</div>
    ${body ? `<div class="int-body">${body}</div>` : ""}
  </article>`;
}

function settingsIntegrations(x) {
  const setup = new URLSearchParams(location.hash.split("?")[1] || "").get("setup");
  const slack = packOffRoutes().has("bots") ? "" : settingsSlack(setup === "slack");
  const cards = settingsGcalCard(x) + slack + packSlot("settings.integrations");
  const empty = SLACK.loading ? tr("読み込み中…") : SLACK.error ? tr("読み込めませんでした") : tr("設定済みの連携はありません");
  return `<section class="int-list reveal" style="--i:0">${cards || (SLACK.loading ? loadingShape("rows") : `<p class="sub" role="status">${empty}</p>`)}</section>`;
}

function settingsGcalCard(x) {
  if (!x?.gcal_connected) return "";
  const base = { id: "gcal", icon: I.cal, name: tr("Google カレンダー"), desc: tr("予定の読み込みと時間割の書き出し") };
  const accounts = x.gcal_accounts || [];
  const rows = accounts.map(a => {
    const label = a.label || tr("アカウント {0}", { 0: a.index });
    const roles = [a.error ? tr("接続確認に失敗") : a.writable ? tr("書き込み可") : tr("読み取りのみ")];
    if (a.index === x.gcal_target) roles.push(tr("時間割の書き出し先・メモの取り込み元"));
    return `<div class="set-agent"><div style="overflow-wrap:anywhere"><b>${esc(label)}</b>
      <small class="sub">${roles.map(esc).join(" · ")}</small>
      ${a.error ? `<small class="sub">${esc(a.error)}</small>` : ""}</div></div>`;
  }).join("");
  const target = accounts.find(a => a.index === x.gcal_target);
  const writable = accounts.length ? target?.writable : x.gcal_writable;
  const status = accounts.length && !target ? tr("書き出し先を確認")
    : target?.error ? tr("接続確認に失敗") : writable ? "" : tr("書き込み未認証");
  const error = !rows && x.gcal_error ? `<div class="sub" style="color:var(--critical)">${esc(x.gcal_error)}</div>` : "";
  return settingsIntCard({ ...base, on: true, warn: !writable, status,
    body: rows + error + setPrefSwitch(x, "gcal_push") + (packOffRoutes().has("memo") ? "" : setPrefSwitch(x, "gcal_memo")) });
}

