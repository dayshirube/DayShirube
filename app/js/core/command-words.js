/* Plain words for shell operations on approval cards and activity rows (PC, phone, bots).
 * The facts come from tools/command_facts.py and the sentences from tools/command_words.py; the AI's explanation is
 * always labelled as such. */
"use strict";

const isShellTool = (name) => name === "Bash" || name === "PowerShell";
// Claude Code asks with this name when a sandboxed command wants to reach a new host.
const approvalToolName = (name) => (name === "SandboxNetworkAccess" ? tr("インターネット接続") : name === "試験の実行" ? tr(name) : name || "");
const toolLabel = (name) => (isShellTool(name) ? tr("ターミナル") : approvalToolName(name));
const approvalHasWords = (card) => !!(card.name || card.note || card.text || card.facts?.length || card.summary || card.outside?.length || card.keyFiles?.length);

// "delegated result" is what tools/chat_delegation.py records when another chat's result arrives
const outsideName = (s) => (s === "Web" ? tr("Web 検索など") : s === "delegated result" ? tr("依頼先の結果") : s);
function outsideNames(sources) {
  const shown = sources.slice(0, 2).map(outsideName).join(tr("、"));
  return sources.length > 2 ? tr("{0} ほか{1}件", { 0: shown, 1: sources.length - 2 }) : shown;
}
// Sentences from tools/command_words.py that deserve a second look, for cards without facts (PowerShell, older events).
const APPROVAL_RISKY = new Set([
  "ファイルやフォルダを削除する操作が含まれています。", "まだ保存していない変更を取り消す操作が含まれています。",
  "管理者の権限を使う操作が含まれています。", "外部へ送信・公開する操作が含まれています。",
  "動いているプログラムを止める操作が含まれています。", "ファイルのアクセス権を変える操作が含まれています。",
]);
// Kinds from tools/command_facts.py
const APPROVAL_KINDS = {
  delete: "削除", discard: "変更の取り消し", send: "外に送信", admin: "管理者の権限", install: "インストール", stop: "停止",
  permission: "アクセス権", commit: "Git に記録", move: "移動", write: "書き込み", run: "実行", test: "テスト", network: "通信", read: "見るだけ",
};
const approvalAlert = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.5 20h19zM12 10v4m0 3v.01"/></svg>';

function approvalItemHtml({ t, s, a = [], d }) {
  const text = s ? tr(s, Object.fromEntries(a.map((v, i) => [i, v]))) : t;
  return `<span class="approve-item"><bdi>${esc(text)}</bdi>${d ? `<small dir="auto">${esc(d)}</small>` : ""}</span>`;
}
function approvalRowHtml(label, body, strong) {
  return `<li${strong ? ' class="strong"' : ""}><b>${strong ? approvalAlert : ""}${esc(label)}</b><div>${body}</div></li>`;
}
function approvalWhy(card) {
  if (card.outside?.length) {
    return tr(card.unsandboxed ? "確認する理由：外の文章（{0}）を読んだ会話で、書き込み先や通信先の制限の外で動かすため"
      : "確認する理由：外の文章（{0}）を読んだ会話から、外に送るため", { 0: outsideNames(card.outside) });
  }
  return card.unsandboxed ? tr("確認する理由：書き込み先や通信先の制限の外で動かすため") : "";
}
/* What the AI says it is doing comes first and is labelled as its words; what DayShirube read from the command follows. */
// Present only structured data supplied by the approval server. A preview is never parsed as an instruction.
const WEB_APPROVALS = new Map([
  ["chrome-open", ["Chromeで開く", "開くことを許可"]],
  ["chrome-guide", ["Chromeで場所を案内", "案内を許可"]],
  ["chrome-browse", ["Chromeで検索・閲覧", "この操作を許可"]],
  ["web-open", ["ページを開いて読む", "開いて読むことを許可"]],
  ["web-look", ["ページを読む", "読み取りを許可"]],
  ["web-fill", ["空欄に入力", "入力を許可"]],
  ["web-review", ["押す場所を強調", "強調を許可"]],
]);
function approvalWeb(card) {
  const w = card.web;
  if (card.name !== "Web" || !w || !WEB_APPROVALS.has(w.op) || !w.url) return null;
  if (["web-review", "web-fill"].includes(w.op) && !w.target || w.op === "web-fill" && !w.value) return null;
  return w;
}
function approvalAllowKey(card) {
  const w = approvalWeb(card);
  return w ? WEB_APPROVALS.get(w.op)[1] : "許可";
}
function approvalAgentHtml(card) {
  return card.agent_label ? `<span class="approve-agent" dir="auto">${esc(card.agent_label)}</span>` : "";
}
const APPROVAL_ACTIONS = new Map([
  ["Read", "ファイルを読む"], ["Grep", "検索"], ["Glob", "検索"], ["LS", "検索"],
  ["Edit", "ファイルの変更"], ["Write", "ファイルの変更"], ["NotebookEdit", "ファイルの変更"],
  ["MultiEdit", "ファイルの変更"], ["ファイルの書き換え", "ファイルの変更"], ["ファイルの書き込み", "ファイルの変更"],
  ["Network", "インターネット接続"], ["SandboxNetworkAccess", "インターネット接続"],
  ["WebFetch", "ページを読む"], ["WebSearch", "Web 検索など"], ["画面の操作", "画面の操作"],
  ["試験の実行", "試験の実行"], ["DayShirube のコマンド", "DayShirube のコマンド"],
  ["OpenAI Platform", "OpenAI API キーの設定"],
]);
function approvalOperation(card) {
  if (isShellTool(card.name)) return tr("ターミナル操作");
  const key = APPROVAL_ACTIONS.get(card.name);
  return key ? tr(key) : card.name || tr("ツール");
}
function approvalDetails(card) {
  const w = approvalWeb(card);
  const action = APPROVAL_ACTIONS.get(card.name);
  const fields = [];
  const field = (label, value) => fields.push(approvalRowHtml(tr(label), approvalItemHtml({ t: value })));
  let warning = "", title = "", covered = false;
  if (w) {
    title = tr(WEB_APPROVALS.get(w.op)[0]);
    covered = true;
    field("対象", w.url);
    if (w.target) field(w.op === "web-fill" ? "入力欄" : "操作項目", w.target);
    if (w.value) field(w.op === "chrome-browse" ? "検索語" : "入力内容", w.value);
    if (w.op === "chrome-open") {
      field("許可の範囲", tr("Chromeで開くだけです。ページの内容はAIに渡りません。"));
    } else if (w.op === "chrome-guide") {
      field("許可の範囲", tr("選んだタブで場所を示します。クリックや入力は行いません。"));
      warning = tr("許可後に対象タブでBrowse拡張を開いてください。");
    } else if (w.op === "chrome-browse") {
      field("許可の範囲", tr("Chromeで選んだタブだけ。検索と表示された順のクリックを1回行います。"));
      warning = tr("検索語はサイトに送られます。許可後にChromeでBrowse拡張を開いてください。");
    } else if (w.op === "web-open" || w.op === "web-look") {
      field("AI に渡す情報", tr("ページの本文と操作項目"));
      field("許可の範囲", tr("今回の依頼中は同じサイトを再度読めます。開く・入力・強調は毎回確認します。"));
      warning = tr("ログイン状態や個人情報が含まれる場合があります。");
    } else if (w.op === "web-fill") {
      field("許可の範囲", tr("許可はこの操作の1回限りです。"));
      warning = tr("入力した時点でサイトに送られることがあります。");
    } else {
      field("許可の範囲", tr("許可はこの操作の1回限りです。"));
      field("確認", tr("AI は押しません。"));
    }
  } else if (!isShellTool(card.name)) {
    title = approvalOperation(card);
    const network = action === "インターネット接続" || card.name === "WebFetch";
    if (card.text && !card.outside?.length) {
      if (!card.facts?.length) {
        field(network ? "接続先" : card.name === "試験の実行" ? "フォルダ" : "対象", card.text);
        covered = true;
      } else if (card.facts.some(row => row.items.some(i => i.t === card.text))) covered = true;
    }
    if (!card.summary && !card.facts?.length && (!action || !card.text)) warning = tr("操作の詳細を確認できません。");
  }
  const heading = title ? `<div class="approve-action">${esc(title)}</div>` : "";
  const table = fields.length ? `<ul class="approve-facts approve-details">${fields.join("")}</ul>` : "";
  const risk = warning ? `<div class="approve-caution">${approvalAlert}<span>${esc(warning)}</span></div>` : "";
  return { heading, table, risk, covered };
}

function approvalWordsHtml(card, hasToolLabel = false) {
  const detail = approvalDetails(card);
  const rows = [];
  if (card.keyFiles?.length) rows.push(approvalRowHtml(tr("鍵のファイル"), approvalItemHtml({
    s: "鍵や接続情報が入っている可能性があるファイルを読みます：{0}", a: [card.keyFiles.join(tr("、"))] }), true));
  for (const { k, items, more, strong } of card.facts || []) {
    if (card.summary && k === "run") continue;
    rows.push(approvalRowHtml(tr(APPROVAL_KINDS[k] || "実行"), items.map(approvalItemHtml).join("")
      + (more ? `<small>${tr(" ほか{0}件", { 0: more }).trim()}</small>` : ""), strong));
  }
  const plain = [approvalWeb(card) ? "" : card.summary, ...(card.facts ? [] : card.effects || [])].filter(Boolean)
    .sort((a, b) => APPROVAL_RISKY.has(b) - APPROVAL_RISKY.has(a));
  if (!plain.length && !rows.length && !detail.heading) plain.push("この操作の内容は、コマンドからは自動で判定できません。");
  const why = approvalWhy(card);
  return (card.note ? `<div class="approve-say"><small>${tr("AI の説明")}</small><p dir="auto">${esc(card.note)}</p></div>` : "")
    + (hasToolLabel && !approvalWeb(card) ? "" : detail.heading) + detail.table + detail.risk
    + plain.map((s) => `<div class="chat-approve-summary${APPROVAL_RISKY.has(s) ? " strong" : ""}">${APPROVAL_RISKY.has(s) ? approvalAlert : ""}${esc(tr(s))}</div>`).join("")
    + (rows.length ? `<ul class="approve-facts" aria-label="${tr(isShellTool(card.name) ? "コマンドから読み取った内容" : "対象")}">${rows.join("")}</ul>` : "")
    + (why ? `<div class="approve-why">${esc(why)}</div>` : "");
}
// The short form of the command adds nothing once the facts are listed, except the destinations a button would remember.
function approvalPreview(card) {
  if (isShellTool(card.name)) return card.facts?.length && card.canRemember !== "conversation" ? "" : card.text || "";
  return approvalDetails(card).covered ? "" : card.text || "";
}
// An activity row that reads as a sentence. The real tool name and command show on hover (PC) and on click.
// The group heading already says "Terminal", so the row does not repeat it.
function toolSayHtml(m, cls, head = "") {
  const command = m.cmd || m.text || "";
  const tip = command.length > 240 ? command.slice(0, 240) + "…" : command;
  return `<details class="${cls} cmd-say"><summary data-tip="${esc(`${m.name}|${tip}`)}" data-tip-code>${head}<span>${esc(tr(m.say))}</span></summary><code data-tool="${esc(m.name)}">${esc(command)}</code></details>`;
}
