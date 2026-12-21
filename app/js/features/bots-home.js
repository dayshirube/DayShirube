/* Bridge — AI bot の「確認待ち」「bot を作る」と、会話が空のときの入口（bots.js から呼ぶ）。
 * 確認待ち: 全 bot の決めていない案を1か所で見る。bot を作る: 役割の見本から選んで、チャットで仕上げる。 */
"use strict";

// 役割の見本（選ぶと、その内容を下敷きにチャットで定義を作る）
const BOT_STARTERS = [
  { icon: "📅", name: "会議の準備係", say: "次の会議の前に、報告すること・聞くこと・催促することをタスクと記録から集める" },
  { icon: "📝", name: "週報の下書き係", say: "週の区切りの日の夕方に、1週間の完了・進行中・待ちをまとめて週報の下書きを出す" },
  { icon: "🗂", name: "記録の見張り", say: "夕方に、今日動いたのに作業ログが無い進行中のタスクを探し、記録の案を出す" },
  { icon: "📚", name: "復習係", say: "朝に、学習ノートで復習の時期が来た章を知らせ、5分でできる問いを1つ出す" },
];

// 会話がまだ無いときに出す、話しかけの例（押すとそのまま送る）
const BOT_HINTS = ["今の状況をひとことで教えて", "あなたの役割と、いつ何を見ているか教えて", "役割に足したほうがよいことはある？"];

const botsPendingRuns = () => (BOTS.data?.runs || [])
  .filter((r) => !r.closed && (r.proposals || []).some((p) => p.state === "pending"));

function botsHomeList() {
  const n = BOTS.data?.pending || 0;
  return `<button class="bot-item bot-inbox${BOTS.page === "inbox" ? " on" : ""}" data-bot-page="inbox">${I.check}<span class="bot-item-main"><b>${tr("確認待ち")}</b>
    <small>${n ? tr("決めていない案 {0}件", { 0: n }) : tr("いまはありません")}</small></span>${n ? `<span class="nav-run bot-n">${n}</span>` : ""}</button>`;
}

function botsInboxHtml() {
  const runs = botsPendingRuns();
  const byId = Object.fromEntries((BOTS.data?.bots || []).map((b) => [b.id, b]));
  const body = runs.length ? runs.map((r) => {
    const b = byId[r.bot] || { icon: r.icon || "🤖", name: r.name || r.bot };
    return `<div class="bot-inbox-from"><a href="#/bots?${encodeURIComponent(r.bot)}" data-bot-pick="${esc(r.bot)}">${esc(b.icon)} ${esc(tr(b.name))}</a></div>${botMsg({ ...r, kind: "run" }, b)}`;
  }).join("") : DSUI.empty({ icon: I.check, body: tr("確認待ちの案はありません。bot が案を出すと、ここにまとまります。") });
  return `<header class="bot-chat-head"><span class="bot-icon lg">${I.check}</span><div class="bot-name"><b>${tr("確認待ち")}</b>
    <small class="sub">${tr("すべての bot の、まだ決めていない案。承認したものだけ実行します")}</small></div></header>
    <div class="bot-thread">${body}</div>`;
}

function botsNewHtml() {
  const card = (s) => `<button class="bot-starter" data-bot-starter="${esc(s.name)}"><span class="bot-icon lg">${s.icon}</span><b>${esc(tr(s.name))}</b><small class="sub">${esc(tr(s.say))}</small></button>`;
  return `<header class="bot-chat-head"><span class="bot-icon lg">${I.plus}</span><div class="bot-name"><b>${tr("bot を作る")}</b>
    <small class="sub">${tr("見本から選ぶか、自分で決めます。チャットで役割と時刻を相談して仕上げます")}</small></div></header>
    <div class="bot-thread"><div class="bot-starters">${BOT_STARTERS.map(card).join("")}
      <button class="bot-starter own" data-bot-new-own><span class="bot-icon lg">✏️</span><b>${tr("自分で決める")}</b><small class="sub">${tr("何を見て、何を知らせてほしいかを話して決める")}</small></button></div></div>`;
}

// 会話が空のときの入口: 役割のひとことと、話しかけの例
function botsEmptyHtml(b) {
  return `<div class="bot-empty"><span class="bot-icon lg">${esc(b.icon)}</span><b>${esc(tr(b.name))}</b>
    <p class="sub">${esc(tr(b.description || "") || (b.role || "").split("\n")[0])}</p>
    <div class="bot-hints">${BOT_HINTS.map((h) => `<button type="button" class="btn sm" data-bot-hint="${esc(tr(h))}">${esc(tr(h))}</button>`).join("")}</div></div>`;
}

const botStarterAsk = (s) => [botNewAsk(), tr("下敷きにする役割の見本: {0} {1} — {2}", { 0: s.icon, 1: tr(s.name), 2: tr(s.say) }),
  tr("この見本を私に合うように直す点（対象・時刻・知らせ方）を聞いてから、定義の案を見せてください。")].join("\n");

document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element) || route() !== "bots") return;
  const pg = el.closest("[data-bot-page]");
  if (pg) { botVoiceStop(); BOTS.page = BOTS.page === pg.dataset.botPage ? "" : pg.dataset.botPage; render(false); loadBots(true); return; }
  const st = el.closest("[data-bot-starter]");
  if (st) { const s = BOT_STARTERS.find((x) => x.name === st.dataset.botStarter); if (s) chatOpenNew({}, botStarterAsk(s), tr("bot を作る")); return; }
  if (el.closest("[data-bot-new-own]")) { chatOpenNew({}, botNewAsk(), tr("bot を作る")); return; }
  const h = el.closest("[data-bot-hint]");
  if (h) { const ta = $("#botInput"); if (ta) { ta.value = h.dataset.botHint; botSay(); } }
});
