/* Bridge — 「今日」の「bot から」（当日だけ）。朝のまとめと同じ最大3件（tools/bots.py の brief）を出し、その場で決める。
 * 反応のない bot には「続けますか」を1回だけ聞く。0件なら欄ごと出さない（docs/bots.md の「朝のまとめ」）。 */
"use strict";

const BOT_TODAY = { at: 0, busy: false };

function botTodayLoad() {
  if (!SERVED || BOTS.loading || Date.now() - BOT_TODAY.at < 60000) return;
  BOT_TODAY.at = Date.now();
  loadBots(true).then(() => { if (route() === "today") render(false); });
}

function botTodayItem(x) {
  const who = `<a class="sub" href="#/bots?${encodeURIComponent(x.bot)}">${esc(x.icon || "🤖")} ${esc(x.name || x.bot)}</a>`;
  const dis = BOT_TODAY.busy ? "disabled" : "";
  if (x.kind === "silent") {
    return `<li class="bot-prop"><div>${who}<div><b>${esc(tr("結果に {0} 回続けて反応がありません。続けますか？", { 0: x.runs }))}</b></div></div>
      <div class="bot-prop-act"><button class="btn sm" data-bt-tune="off" data-bot="${esc(x.bot)}" ${dis}>${tr("止める")}</button>
      <button class="btn sm" data-bt-tune="role" data-bot="${esc(x.bot)}" data-name="${esc(x.name)}" ${dis}>${tr("役割を直す")}</button>
      <button class="btn sm" data-bt-tune="keep" data-bot="${esc(x.bot)}" ${dis}>${tr("このまま")}</button></div></li>`;
  }
  if (x.kind === "meeting") {
    const from = (x.bots || []).length ? tr("{0} の結果から", { 0: x.bots.join("・") }) : "";
    const cs = x.conflicts || [];
    return `<li class="bot-prop bt-meeting"><div>${who}${from ? ` <small class="sub">${esc(from)}</small>` : ""}<div><b>${esc(x.title)}</b></div>
      ${cs.length ? `<details class="bt-conflicts"><summary class="sub">${tr("意見が分かれた点 {0}件", { 0: cs.length })}</summary><ul>${cs.map((c) => `<li><b>${esc(c.topic)}</b>
        ${(c.sides || []).map((s) => `<div class="sub">${esc(s.name || s.bot)}: ${esc(s.says)}</div>`).join("")}
        <div>→ ${esc(c.decision)}${c.why ? ` <span class="sub">（${esc(c.why)}）</span>` : ""}</div></li>`).join("")}</ul></details>` : ""}
      ${x.dropped ? `<div class="sub">${tr("今朝は見せない案 {0}件（bot の画面に残っています）", { 0: x.dropped })}</div>` : ""}</div></li>`;
  }
  if (x.kind === "summary") return `<li class="bot-prop"><div>${who}<div>${esc(x.title)}</div></div></li>`;
  const kind = { command: tr("実行"), draft: tr("下書き"), ask: tr("チャットで頼む") }[x.type];
  const ok = { command: tr("許可"), draft: tr("コピー"), ask: tr("チャットで頼む") }[x.type];
  const at = `data-run="${esc(x.run)}" data-i="${x.index}"`;
  return `<li class="bot-prop"><div>${who}<div><span class="bot-kind">${kind}</span><b>${esc(x.title)}</b></div>${x.why ? `<div class="sub">${esc(x.why)}</div>` : ""}
      ${x.command ? `<code class="bot-cmd">tasks.py ${x.command.map(esc).join(" ")}</code>` : ""}</div>
    <div class="bot-prop-act"><button class="btn sm primary" data-bt-ok ${at} ${dis}>${ok}</button>
      <button class="btn sm" data-bt-no ${at} ${dis} data-tip="${esc(tr("見送る"))}|${esc(tr("同じ件は7日出しません"))}">${tr("見送る")}</button></div></li>`;
}

packSlotAdd("today.side", (day) => {
  if (packOffRoutes().has("bots") || !same(day, TODAY)) return "";
  botTodayLoad();
  const items = BOTS.data?.brief || [];
  if (!items.length) return "";
  const n = items.filter((x) => x.kind !== "meeting").length;
  return `<section class="panel reveal" id="sec-bots"><div class="panel-head"><h2>${tr("bot から")}${n ? ` <span class="count">${n}</span>` : ""}</h2>
    <a class="sub" href="#/bots">${tr("すべて見る")}</a></div><ul class="bot-props">${items.map(botTodayItem).join("")}</ul></section>`;
});

async function botTodayAct(body, done) {
  if (BOT_TODAY.busy) return;
  BOT_TODAY.busy = true; render(false);
  try { BOTS.data = await api("/api/bots", body); BOT_TODAY.at = Date.now(); botsNavBadge(); if (done) toast(done); }
  catch (e) { toast(e.message, "err"); }
  BOT_TODAY.busy = false;
  if (route() === "today") render(false);
}

document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element) || route() !== "today") return;
  const tn = el.closest("[data-bt-tune]");
  if (tn) {
    const how = tn.dataset.btTune, bot = tn.dataset.bot;
    botTodayAct({ action: "tune", bot, how }, { off: tr("定時を止めました"), keep: tr("このまま続けます（30日は聞きません）") }[how]);
    if (how === "role") chatOpenNew({}, tr("AI bot「{0}」（data/bots/{1}.yaml）の結果に反応できていません。今の定義を読み、役割・時刻・知らせ方を見直す案を出してください。", { 0: tn.dataset.name, 1: bot }), tr("bot を見直す"));
    return;
  }
  const btn = el.closest("[data-bt-ok],[data-bt-no]"); if (!btn) return;
  const x = (BOTS.data?.brief || []).find((y) => y.run === btn.dataset.run && y.index === +btn.dataset.i); if (!x) return;
  const body = { action: "decide", run: x.run, index: x.index, approve: btn.hasAttribute("data-bt-ok") };
  if (!body.approve) { botTodayAct(body); return; }
  if (x.type === "draft") { copyText(x.draft, tr("下書きをコピーしました")); botTodayAct(body); return; }
  if (x.type === "ask") { botTodayAct({ ...body, action: "ask-chat", agent: CH.agent }, tr("チャットに頼みました")); return; }
  botTodayAct(body, tr("実行しました"));
});
