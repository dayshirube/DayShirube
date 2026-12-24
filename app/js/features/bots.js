/* Bridge — AI bot（#/bots）。左に bot の一覧、選ぶと右にその bot との会話。
 * 定期の結果（と案）は bot の発言として流れ、そのまま返事ができる。案は承認したときだけ実行する。
 * サーバーは tools/bots.py（/api/bots。parts/27_bots.py）。定義はワークスペースの data/bots/*.yaml（docs/bots.md）。Slack は設定 › 連携（slack.js）。 */
"use strict";

const BOTS = { data: null, loading: false, busy: "", error: "", cur: localStorage.getItem("bots-cur") || "", draft: {}, imgs: {}, files: {}, timer: null, page: "" };   // page: "inbox"（確認待ち）・"new"（bot を作る）。空なら bot の会話

const botsCur = () => BOTS.data?.bots.find((b) => b.id === BOTS.cur) || BOTS.data?.bots[0] || null;
const botChatAgents = () => BOTS.data?.chat_agents ?? [{ id: "claude", label: "Claude", ok: BOTS.data?.cli }];
const botCanSend = (b) => b && !b.error && !b.replying && !BOTS.busy && botChatAgents().some((a) => a.id === (b.chat_agent || "claude") && a.ok);

async function loadBots(force = false) {
  if (packOffRoutes().has("bots")) { BOTS.data = null; botsNavBadge(); return; }
  if (!SERVED || BOTS.loading || BOTS.busy || (BOTS.data && !force)) return;
  BOTS.loading = true;
  try { BOTS.data = await api("/api/bots" + (route() === "bots" && BOTS.cur && !BOTS.page ? "?bot=" + encodeURIComponent(BOTS.cur) : "")); BOTS.error = ""; }
  catch (e) { BOTS.error = e.message; }
  BOTS.loading = false;
  botsNavBadge();
  if (route() !== "bots") return;
  const c = botsCur();   // 選んでいた bot が無くなった・まだ選んでいない: 先頭の bot の会話を読み直す
  if (c && !BOTS.page && (BOTS.cur !== c.id || !BOTS.data.thread)) { BOTS.cur = c.id; return loadBots(true); }
  botsPaint();
  botsWatch();
}
// 動いている・返事を書いているあいだは数秒おきに読み直す
function botsWatch() {
  clearTimeout(BOTS.timer);
  const b = botsCur();
  const waiting = BOTS.data?.thread?.some((x) => x.kind === "request" &&
    (["queued", "running"].includes(x.state) || ["waiting", "ready", "running"].includes(x.batch_state)));
  if (route() === "bots" && (BOTS.data?.bots.some((x) => x.running) || b?.replying || waiting)) BOTS.timer = setTimeout(() => loadBots(true), 3000);
}
async function botsAction(body, done) {
  if (BOTS.busy) return null;
  BOTS.busy = body.action + (body.bot || body.run || "") + (body.index ?? ""); botsPaint();
  let r = null;
  try { r = BOTS.data = await api("/api/bots", { ...body, view: BOTS.page ? undefined : BOTS.cur }); if (done) toast(typeof done === "function" ? done(r) : done); }
  catch (e) { toast(e.message, "err"); }
  BOTS.busy = ""; botsNavBadge(); botsPaint(); botsWatch();
  return r;
}
function botsNavBadge() {
  const a = document.querySelector('.nav a[data-route="bots"]'); if (!a) return;
  let b = a.querySelector(".nav-run"); const n = BOTS.data?.new || 0;
  if (!n) { b?.remove(); return; }
  if (!b) { b = document.createElement("span"); b.className = "nav-run bot-n"; a.appendChild(b); }
  b.textContent = n; b.title = tr("まだ見ていない案 {0}件", { 0: n });
}
// 書きかけの入力欄は作り直さず、会話と操作の状態を更新する。
function botsPaint() {
  if (route() !== "bots") return;
  const th = $("#botThread");
  if (BOTS.page && BOTS.data) { $("#botList").innerHTML = botsList(); const pg = $("#botPage"); if (pg) pg.innerHTML = BOTS.page === "inbox" ? botsInboxHtml() : botsNewHtml(); else render(false); return; }
  if (!th || !BOTS.data) { render(false); return; }
  const near = th.scrollHeight - th.scrollTop - th.clientHeight < 80;
  $("#botList").innerHTML = botsList();
  const b = botsCur();
  $("#botHead").innerHTML = botHead(b);
  const openBatches = new Set($$("details[open][data-request-batch]", th).map((d) => d.dataset.requestBatch));
  th.innerHTML = botThread();
  for (const d of $$("details[data-request-batch]", th)) d.open = openBatches.has(d.dataset.requestBatch);
  botPaintChatControls(b);
  const send = $("#botSend"); if (send) send.disabled = !botCanSend(b);
  if (near) th.scrollTop = th.scrollHeight;
}

const botWhen = (s) => s ? String(s).slice(5, 16).replace("T", " ").replace("-", "/") : "";
const botMd = (t) => DOMPurify.sanitize(marked.parse(t || "", { gfm: true, breaks: true }), { ADD_ATTR: ["target"] });

function botsList() {
  const d = BOTS.data, cur = botsCur();
  return botsHomeList() + d.bots.map((b) => `<button class="bot-item${b.id === cur?.id && !BOTS.page ? " on" : ""}${b.enabled ? "" : " off"}" data-bot-pick="${esc(b.id)}">
      <span class="bot-icon">${esc(b.icon)}</span><span class="bot-item-main"><b>${esc(tr(b.name))}</b>
      <small>${b.running ? tr("動いています…") : b.replying ? tr("返事を書いています…") : b.error ? tr("定義にエラー") : b.enabled ? (b.next ? tr("次 {0}", { 0: botWhen(b.next) }) : tr("定時 オン")) : tr("定時 オフ")}</small></span>
      ${b.new ? `<span class="nav-run bot-n" title="${esc(tr("まだ見ていない案 {0}件", { 0: b.new }))}">${b.new}</span>` : b.running || b.replying ? `<span class="bot-dot"></span>` : ""}</button>`).join("")
    + `<button class="bot-item bot-new${BOTS.page === "new" ? " on" : ""}" data-bot-page="new">${I.plus}<span class="bot-item-main"><b>${tr("bot を作る")}</b></span></button>`;
}

function botHead(b) {
  if (!b) return "";
  const busy = !!BOTS.busy;
  if (b.error) return `<div class="sub">${esc(b.error)}</div>`;
  const sched = b.when.map((w) => `${esc(w.at)}${w.days === "workdays" ? "" : `<small>（${esc(w.days === "daily" ? tr("毎日") : botDays(w.days))}）</small>`}`).join("・");
  return `<span class="bot-icon lg">${esc(b.icon)}</span>
    <div class="bot-name"><b>${esc(tr(b.name))}</b><small class="sub">${esc(tr(b.description) || b.role.split("\n")[0])}</small>
      <small class="bot-meta">${sched ? `${I.clock}${sched}${b.when.every((w) => w.days === "workdays") ? tr("（営業日）") : ""}・` : ""}${tr("今日 {0}/{1} 回", { 0: b.today, 1: b.max_runs_per_day })}${(b.auto_approve || []).map((c) => `<button type="button" class="bot-auto" data-bot-forget="${esc(c)}" data-tip="${esc(tr("次回も許可: {0}|押すと、次からはまた確認します", { 0: c }))}">${I.shield}${esc(c)}${I.x}</button>`).join("")}</small></div>
    <span class="memo-spacer"></span>
    <label class="ds-switch" data-tip="${esc(tr("定時|オンにすると {0} に自分で動きます", { 0: b.when.map((w) => w.at).join("・") || "—" }))}"><input type="checkbox" data-bot-enable="${esc(b.id)}" ${b.enabled ? "checked" : ""} ${busy || b.error ? "disabled" : ""}><span class="ds-switch-track" aria-hidden="true"></span><b>${tr("定時")}</b></label>
    ${b.running ? `<button type="button" class="btn sm" data-bot-stop="${esc(b.id)}" ${busy ? "disabled" : ""}>${tr("止める")}</button>` : ""}
    <button class="btn sm primary" data-bot-run="${esc(b.id)}" ${busy || b.running || !BOTS.data.cli ? "disabled" : ""} data-tip="${esc(tr(BOTS.data.cli ? "今すぐ実行|定時を待たずに、役割どおり今すぐ1回動かします" : "今すぐ実行|今すぐ実行には Claude Code が必要です"))}">${I.play}${b.running ? tr("動いています…") : tr("今すぐ実行")}</button>
    <button type="button" class="icon-btn sm" data-doc="${esc(b.path)}" aria-label="${esc(tr("役割"))}" data-tip="${esc(tr("役割|役割・時刻・次回も許可した操作の定義を開きます"))}">${I.file}</button>
    <button type="button" class="icon-btn sm" data-bot-delegate="${esc(b.id)}" ${busy ? "disabled" : ""} aria-label="${esc(tr("別の相手に頼む"))}" data-tip="${esc(tr("別の相手に頼む"))}|${esc(tr("新しいチャット・既存のチャット・AI bot に作業を頼みます"))}">${I.users}</button>`;
}

function botProposal(r, p, i) {
  const busy = !!BOTS.busy, k = p.command ? "command" : p.draft ? "draft" : "ask";
  const kind = { command: tr("実行"), draft: tr("下書き"), ask: tr("チャットで頼む") }[k];
  const state = { done: tr(p.auto ? "次回も許可のため実行しました" : "実行しました"), approved: tr("承認しました"), dismissed: tr("見送りました"), error: tr("失敗しました"), invalid: tr("実行できない案"), running: tr("実行中…"), expired: tr("反応がなく片付けました") }[p.state];
  const body = p.command ? `<code class="bot-cmd">tasks.py ${p.command.map(esc).join(" ")}</code>` : p.draft ? `<blockquote class="bot-draft">${esc(p.draft).replace(/\n/g, "<br>")}</blockquote>` : `<div class="bot-draft">${esc(p.ask)}</div>`;
  const okLabel = { command: tr("許可"), draft: tr("コピー"), ask: tr("チャットで頼む") }[k];
  const always = tr("この bot が「{0}」を案にしたら、次からは聞かずに実行します（役割の auto_approve から外せます）", { 0: p.command?.[0] || "" });
  const act = p.state !== "pending" ? `<span class="badge ${p.state === "done" || p.state === "approved" ? "st-done" : "st-waiting"}">${esc(state || p.state)}</span>${p.result ? `<small class="sub bot-result">${esc(p.result)}</small>` : ""}`
    : `<button class="btn sm primary" data-bot-ok="${esc(r.id)}" data-i="${i}" ${busy ? "disabled" : ""}>${okLabel}</button>
      ${p.command ? `<button type="button" class="btn sm" data-bot-always="${esc(r.id)}" data-i="${i}" ${busy ? "disabled" : ""} data-tip="${esc(tr("次回も許可"))}|${esc(always)}">${tr("次回も許可")}</button>` : ""}
      ${p.ask ? `<button type="button" class="btn sm" data-bot-delegate-run="${esc(r.id)}" data-i="${i}" ${busy ? "disabled" : ""}>${tr("依頼先を選ぶ")}</button>` : ""}
      <button class="btn sm" data-bot-no="${esc(r.id)}" data-i="${i}" ${busy ? "disabled" : ""} data-tip="${esc(tr("見送る"))}|${esc(tr("同じ件は7日出しません"))}">${tr("見送る")}</button>
      <button class="btn sm" data-bot-never="${esc(r.id)}" data-i="${i}" ${busy ? "disabled" : ""} data-tip="${esc(tr("もう出さない"))}|${esc(tr("タスクの状態・期限・作業ログが変わるまで、同じ件を出しません"))}">${tr("もう出さない")}</button>`;
  return `<li class="bot-prop ${p.state}"><div><span class="bot-kind">${kind}</span><b>${esc(p.title)}</b>${p.why ? `<div class="sub">${esc(p.why)}</div>` : ""}${body}</div><div class="bot-prop-act">${act}</div></li>`;
}

function botMsg(x, b) {
  if (x.kind === "request") return botRequestCard(x, b);
  if (x.kind === "run") {
    const pend = (x.proposals || []).some((p) => p.state === "pending") && !x.closed;
    return `<div class="bot-msg from-bot${pend ? " pending" : ""}"><span class="bot-icon">${esc(b.icon)}</span><div class="bot-bubble">
      <div class="bot-msg-head"><b>${esc(tr(x.trigger || ""))}</b><small class="sub">${botWhen(x.at)}</small>${x.state === "running" ? `<span class="badge st-doing">${tr("動いています…")}</span>` : ""}
        ${pend ? `<span class="memo-spacer"></span><button class="btn sm" data-bot-close="${esc(x.id)}" ${BOTS.busy ? "disabled" : ""}>${tr("まとめて見送る")}</button>` : ""}</div>
      ${x.error ? `<div class="tb-bad">${I.alert}${esc(x.error)}</div>` : ""}
      ${x.origin_session ? `<div><button type="button" class="btn sm" data-bot-open-request-chat="${esc(x.origin_session)}">${tr("依頼元のチャットを開く")}</button></div>` : ""}
      ${x.origin_bot ? `<div><a class="btn sm" href="#/bots?${encodeURIComponent(x.origin_bot)}">${tr("依頼元の bot を開く")}</a></div>` : ""}
      ${x.summary ? `<div class="md-body">${botMd(x.summary)}</div>` : ""}
      ${x.quieted ? `<small class="sub">${tr("見送った件と同じ案 {0}件は出していません", { 0: x.quieted })}</small>` : ""}
      ${(x.proposals || []).length ? `<ul class="bot-props">${x.proposals.map((p, i) => botProposal(x, p, i)).join("")}</ul>` : ""}</div></div>`;
  }
  if (x.role === "approve") return botApproveHtml(x);
  if (x.role === "note") return `<div class="bot-note"><span>${esc(tr(x.text))}</span></div>`;
  if (x.role === "user") {
    const im = x.imgs || (x.img_paths || []).map(chatRawImage);   // 貼った画像（送った直後は手元の画像、読み直したあとは控え）
    return `<div class="bot-msg from-me"><div class="bot-bubble">${im.length ? `<div class="chat-bimgs">${im.map(chatImageButton).join("")}</div>` : x.nimg ? `<div class="chat-bnimg">${I.image}${tr("画像")} ${x.nimg}${tr("枚")}</div>` : ""}${attachUserHtml(x.text)}<small class="sub">${botWhen(x.at)}</small></div></div>`;
  }
  return `<div class="bot-msg from-bot"><span class="bot-icon">${esc(b.icon)}</span><div class="bot-bubble${x.error ? " err" : ""}"><div class="md-body">${botMd(x.text)}</div><small class="sub">${botWhen(x.at)}</small></div></div>`;
}

function botThread() {
  const b = botsCur(); if (!b) return "";
  const xs = BOTS.data.thread || [];
  const typing = b.replying ? `<div class="bot-msg from-bot"><span class="bot-icon">${esc(b.icon)}</span><div class="bot-bubble bot-typing"><span></span><span></span><span></span></div></div>` : "";
  const groups = requestGroups(xs.filter((x) => x.kind === "request" && x.batch_id));
  const messages = xs.map((x) => {
    if (x.kind !== "request" || !x.batch_id) return botMsg(x, b);
    const rows = groups.get(x.batch_id);
    if (rows[0] !== x) return "";
    return requestGroupCard(rows, rows.map((r) => botRequestCard(r, b)).join(""), { bot: true });
  }).join("");
  return (messages || botsEmptyHtml(b)) + typing;
}

function botPaintChatControls(b) {
  const slot = $("#botChatControls");
  if (!slot) return;
  if (!b || b.error) { slot.textContent = ""; slot.pickerHtml = ""; return; }
  const current = b.chat_agent || "claude";
  const choices = botChatAgents();
  const agent = choices.find((a) => a.id === current);
  const disabled = !!(BOTS.busy || b.replying);
  let html = pickHtml({ cap: "AI", icon: "chat", label: agent?.label || tr("利用できません"), title: tr("この会話を続ける AI を選ぶ"),
    disabled,
    groups: [{ h: tr("この会話を続ける AI"), items: choices.map((a) => ({
      attrs: `data-bot-agent-opt="${esc(a.id)}" ${a.ok ? "" : "disabled"}`, name: a.label, on: a.id === current,
      note: !a.ok ? tr("未インストール") : a.id === current ? tr("今の AI") : tr("次の発言から引き継ぐ（これまでの流れは自動で伝える）"),
    })) }] });
  if (agent?.models?.length) {
    const { model = "", effort = "" } = b.chat_options?.[current] || {};
    const effective = { ...agent, chat_defaults: null, default_model: current === "claude" && b.model ? b.model : agent.default_model };
    const models = chatModelOptions(effective, "project=", model);
    html += chatModelEffortHtml(effective, models, model, effort, { attr: "data-bot-chat-opt", disabled: disabled || !agent.ok });
  }
  // 定時実行の結果を待つ間も、開いているメニューとフォーカスを保つ。
  if (slot.pickerHtml === html) return;
  slot.pickerHtml = html;
  slot.innerHTML = html;
}

function viewBots() {
  // #/bots?<id> でその bot を開く（通知から）
  const want = decodeURIComponent(location.hash.split("?")[1] || "");
  if (want && want !== BOTS.cur) { BOTS.cur = want; localStorage.setItem("bots-cur", want); if (BOTS.data) BOTS.data.thread = null; }
  if (SERVED) loadBots();
  const head = `<div class="page-head reveal"><div><div class="eyebrow">AI › BOTS</div><h1>${tr("AI bot")}</h1></div></div>`;
  if (!SERVED) return head + `<div class="readonly-note reveal">${I.alert}<span><code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  const d = BOTS.data;
  if (d && d.bots.length && !d.thread && !BOTS.page) { setTimeout(() => loadBots(true)); return loadingShape("bots"); }   // ほかの画面で数だけ読んだあと
  if (!d) return BOTS.error ? head + `<div class="sub" style="padding:20px">${esc(BOTS.error)}</div>` : loadingShape("bots");
  const b = botsCur();
  setTimeout(() => { botsFit(); botPaintChatControls(botsCur()); botsWatch(); const th = $("#botThread"); if (th) th.scrollTop = th.scrollHeight; });
  return `
    <div class="bot-layout reveal">
      <nav class="panel bot-list" id="botList">${botsList()}</nav>
      <section class="bot-chat"${BOTS.page ? ' id="botPage"' : ""}>
        ${BOTS.page === "inbox" ? botsInboxHtml() : BOTS.page === "new" ? botsNewHtml() : b ? `<header class="bot-chat-head" id="botHead">${botHead(b)}</header>
        <div class="bot-thread" id="botThread">${botThread()}</div>
        <form class="chat-box" data-bot-say>
          <div class="chat-imgs bot-imgs" id="botImgs">${botImgsHtml(b.id)}</div>
          <textarea id="botInput" rows="2" placeholder="${esc(tr("{0} に話しかける（Enter で送信、Shift+Enter で改行）", { 0: tr(b.name) }))}">${esc(BOTS.draft[b.id] || "")}</textarea>
          <div class="chat-ctl"><div id="botChatControls"></div>
            <div class="chat-actions">${folderPickHtml("#botInput", { compact: true, images: "data-bot-attach", files: true })}${botMicHtml()}
              <button class="btn primary chat-action-icon" id="botSend" aria-label="${tr("送信")}" ${botCanSend(b) ? "" : "disabled"}>${I.send}</button>
            </div></div></form>`
        : DSUI.empty({ icon: I.chat, body: tr("bot がありません。「bot を作る」から作れます（docs/bots.md）") })}
      </section>
    </div>`;
}

// 会話の欄を、画面の下端までちょうどの高さにする（固定の高さだと下に空きが出る）
function botsFit() {
  const el = $(".bot-layout"); if (!el || innerWidth <= 900) return;
  el.style.height = Math.max(420, innerHeight - el.getBoundingClientRect().top - 20) + "px";
}
addEventListener("resize", botsFit);

// ================= 画像（貼り付け・ドラッグ＆ドロップ・＋ボタン）と音声入力。チャットの仕組み（chat.js・voice-key.js）を使う =================
const botImgsHtml = (id) => (BOTS.imgs[id] || []).map((x, k) => `<span class="chat-thumb">${chatImageButton(x.url, k)}${closeBtn(`data-bot-img-del="${k}"`, { label: "外す" })}</span>`).join("")
  + attachChipsHtml(BOTS.files[id], "data-bot-file-del");
function botPaintImgs() { const b = botsCur(), el = $("#botImgs"); if (b && el) el.innerHTML = botImgsHtml(b.id); }
// 画像は画像として、それ以外（Word・PDF など）はファイルとして添付する（chat-attach.js）
async function botAddImages(files) {
  const b = botsCur(); if (!b || !files.length) return;
  const xs = BOTS.imgs[b.id] ||= [];
  await attachAdd(files, BOTS.files[b.id] ||= [], async (f) => {
    if (xs.length >= CHAT_IMG_MAX) { toast(tr("画像は1回に {0} 枚までです", { 0: CHAT_IMG_MAX }), "err"); return; }
    try { xs.push(await chatImgPrep(f)); } catch (err) { toast(err.message, "err"); }
  }, botPaintImgs);
}
function botMicHtml() {
  const ok = !!(window.SpeechRecognition || window.webkitSpeechRecognition), on = SVOICE.on && SVOICE.inp?.id === "botInput";
  if (!ok) return `<button type="button" class="btn chat-mic chat-action-icon" disabled aria-label="${tr("音声入力")}" title="${tr("このブラウザは音声入力に対応していません（Chrome か Edge で開いてください）")}">${I.mic}</button>`;
  return `<button type="button" class="btn chat-mic chat-action-icon ${on ? "rec" : ""}" data-bot-mic aria-label="${tr("音声入力")}" aria-pressed="${on}" title="${on ? tr("音声入力を止める") : tr("押して話す")}（Ctrl+M）">${I.mic}</button>`;
}
const botVoiceStop = () => { if (SVOICE.on && SVOICE.inp?.id === "botInput") { SVOICE.rec && (SVOICE.rec.onresult = null); searchVoiceStop(); } };

async function botSay() {
  const b = botsCur(), ta = $("#botInput"); if (!b || !ta) return;
  if (!botCanSend(b)) return;
  if (attachBusy(BOTS.files[b.id])) { toast(tr("ファイルを送っています。終わってから送信してください")); return; }
  const draft = ta.value, files = BOTS.files[b.id] || [], imgs = BOTS.imgs[b.id] || [];
  const text = (draft + attachNote(files)).trim(); if (!text && !imgs.length) return;
  botVoiceStop();
  BOTS.draft[b.id] = ""; ta.value = ""; BOTS.imgs[b.id] = []; BOTS.files[b.id] = []; botPaintImgs();
  // 返事を待つあいだ、自分の発言を先に出す
  const thread = BOTS.data.thread ||= [];
  const pending = { kind: "msg", role: "user", text, imgs: imgs.map((x) => x.url), at: new Date().toISOString() };
  thread.push(pending);
  b.replying = true; botsPaint();
  const accepted = await botsAction({ action: "say", bot: b.id, text, images: imgs.length ? imgs.map((x) => ({ media_type: x.media_type, data: x.data })) : undefined });
  if (accepted) return;
  const pos = thread.indexOf(pending);
  if (pos >= 0) thread.splice(pos, 1);
  b.replying = false;
  BOTS.draft[b.id] = [draft, BOTS.draft[b.id]].filter(Boolean).join("\n");
  BOTS.imgs[b.id] = [...imgs, ...(BOTS.imgs[b.id] || [])];
  BOTS.files[b.id] = [...files, ...(BOTS.files[b.id] || [])];
  if (route() === "bots" && botsCur()?.id === b.id) {
    const input = $("#botInput");
    if (input) input.value = BOTS.draft[b.id];
    botPaintImgs();
    botsPaint();
    botsWatch();
  }
}

// "mon,wed" → "Mon, Wed" (Japanese: 月・水)
function botDays(days) {
  return String(days).split(",").map((x) => x.trim()).map((x) => {
    const i = SET_WD.findIndex(([k]) => k === x);
    return i < 0 ? tr(x) : uiLanguage === "ja" ? SET_WD[i][1] : uiWeekday(new Date(2024, 0, i + 1));
  }).join(tr("・"));
}

const botNewAsk = () => tr(`新しい AI bot を作りたい。本体の docs/bots.md の形で、ワークスペースの data/bots/<id>.yaml を作ってください。
まず、どんな役割（何を見て、何を本人に知らせるか・案にするか）と、いつ動くとよいかを私に聞いてから、定義の案を見せてください。enabled は false のままにしてください。`);

document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element) || route() !== "bots") return;
  const agent = el.closest("[data-bot-agent-opt]"), option = el.closest("[data-bot-chat-opt]");
  if (agent || option) {
    const b = botsCur(); if (!b || b.replying || BOTS.busy) return;
    chatPickClose();
    if ((agent || option).getAttribute("aria-selected") === "true") { $("#botInput")?.focus(); return; }
    const change = agent ? { action: "chat-agent", agent: agent.dataset.botAgentOpt }
      : { action: "chat-option", agent: b.chat_agent || "claude", name: option.dataset.botChatOpt, value: option.dataset.v };
    botsAction({ ...change, bot: b.id }).then(() => {
      if (route() === "bots" && botsCur()?.id === b.id && document.activeElement === document.body) $("#botInput")?.focus();
    });
    return;
  }
  const pick = el.closest("[data-bot-pick]");
  if (pick) { e.preventDefault(); botVoiceStop(); BOTS.page = ""; BOTS.cur = pick.dataset.botPick; localStorage.setItem("bots-cur", BOTS.cur); BOTS.data.thread = null; render(false); loadBots(true); return; }
  if (el.closest("[data-bot-mic]")) { $("#botInput")?.focus(); searchVoiceToggle(); return; }
  if (el.closest("[data-bot-attach]")) {
    chatPickClose();
    attachPick(botAddImages); return;
  }
  const dfl = el.closest("[data-bot-file-del]"); if (dfl) { (BOTS.files[botsCur()?.id] || []).splice(+dfl.dataset.botFileDel, 1); botPaintImgs(); return; }
  const di = el.closest("[data-bot-img-del]"); if (di) { (BOTS.imgs[botsCur()?.id] || []).splice(+di.dataset.botImgDel, 1); botPaintImgs(); return; }
  const halt = el.closest("[data-bot-stop]"); if (halt) { botsAction({ action: "stop", bot: halt.dataset.botStop }, tr("止めています…")); return; }
  const run = el.closest("[data-bot-run]"); if (run) { botsAction({ action: "run", bot: run.dataset.botRun }, (d) => d.note ? tr(d.note) : tr("動かし始めました")); return; }
  const cl = el.closest("[data-bot-close]"); if (cl) { botsAction({ action: "dismiss", run: cl.dataset.botClose }); return; }
  const no = el.closest("[data-bot-no]"); if (no) { botsAction({ action: "decide", run: no.dataset.botNo, index: +no.dataset.i, approve: false }); return; }
  const nv = el.closest("[data-bot-never]"); if (nv) { botsAction({ action: "decide", run: nv.dataset.botNever, index: +nv.dataset.i, approve: false, never: true }, tr("状況が変わるまで出しません")); return; }
  const open = el.closest("[data-bot-open-request-chat]");
  if (open) { openBotRequestChat(open.dataset.botOpenRequestChat); return; }
  const retry = el.closest("[data-bot-retry-request]");
  if (retry) { botsAction({ action: "retry-request", request: retry.dataset.botRetryRequest }); return; }
  const delegate = el.closest("[data-bot-delegate],[data-bot-delegate-run]");
  if (delegate) {
    const run = delegate.dataset.botDelegateRun;
    const index = +delegate.dataset.i;
    const src = run && [...(BOTS.data?.thread || []), ...(BOTS.data?.runs || [])].find((r) => r.id === run);
    const proposal = src?.proposals?.[index];
    openDelegateDialog({ bot: src?.bot || botsCur()?.id, run, index: run ? index : undefined, message: proposal?.ask })
      .catch((err) => toast(tr(err.message), "err"));
    return;
  }
  const al = el.closest("[data-bot-always]");
  if (al) { botsAction({ action: "approve-always", run: al.dataset.botAlways, index: +al.dataset.i }, tr("実行しました。次からは聞かずに実行します")); return; }
  const fg = el.closest("[data-bot-forget]");
  if (fg) { botsAction({ action: "forget-approve", bot: botsCur()?.id, command: fg.dataset.botForget }, tr("次からはまた確認します")); return; }
  const ok = el.closest("[data-bot-ok]");
  if (ok) {
    const r = [...(BOTS.data.thread || []), ...(BOTS.data.runs || [])].find((x) => x.id === ok.dataset.botOk), p = r?.proposals[+ok.dataset.i]; if (!p) return;
    const body = { action: "decide", run: r.id, index: +ok.dataset.i, approve: true };
    if (p.draft) { copyText(p.draft, tr("下書きをコピーしました")); botsAction(body); return; }
    if (p.ask) { botsAction({ ...body, action: "ask-chat", agent: CH.agent }); return; }
    botsAction(body, (d) => { const q = [...(d.thread || []), ...(d.runs || [])].find((x) => x.id === r.id)?.proposals[+ok.dataset.i]; return q?.state === "done" ? tr("実行しました") : tr("失敗しました: {0}", { 0: q?.result || "" }); });
  }
});
document.addEventListener("change", (e) => {
  if (route() !== "bots") return;
  const sw = e.target.closest?.("[data-bot-enable]"); if (!sw) return;
  botsAction({ action: "enable", bot: sw.dataset.botEnable, on: sw.checked }, sw.checked ? tr("オンにしました。決めた時刻に動きます") : tr("オフにしました"));
});
document.addEventListener("submit", (e) => { if (e.target.closest?.("[data-bot-say]")) { e.preventDefault(); botSay(); } });
document.addEventListener("keydown", (e) => {
  if (e.target.id !== "botInput" || e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  e.preventDefault(); botSay();
});
document.addEventListener("input", (e) => { if (e.target.id === "botInput" && botsCur()) BOTS.draft[botsCur().id] = e.target.value; });
document.addEventListener("paste", (e) => {
  if (e.target.id !== "botInput") return;
  const files = [...(e.clipboardData?.items || [])].filter((x) => x.kind === "file").map((x) => x.getAsFile()).filter(Boolean);
  if (files.length) { e.preventDefault(); botAddImages(files); }
});
document.addEventListener("dragover", (e) => { const m = e.target.closest?.(".bot-chat"); if (!m || ![...(e.dataTransfer?.types || [])].includes("Files")) return; e.preventDefault(); m.classList.add("drop"); });
document.addEventListener("dragleave", (e) => { const m = e.target.closest?.(".bot-chat"); if (m && !m.contains(e.relatedTarget)) m.classList.remove("drop"); });
document.addEventListener("drop", (e) => {
  const m = e.target.closest?.(".bot-chat"); if (!m) return; m.classList.remove("drop");
  const files = [...(e.dataTransfer?.files || [])]; if (!files.length) return;
  e.preventDefault(); botAddImages(files);
});
// Leaving for another screen stops voice input into the bot's box. route() comes from router.js, which loads after this file,
// and a column can change its hash before then: listen once every script is in.
document.addEventListener("DOMContentLoaded", () => {
  addEventListener("hashchange", () => { if (route() !== "bots") botVoiceStop(); });
}, { once: true });
// 決めていない案の数をサイドバーに出す（起動して少したってから・その後は数分おき）
if (SERVED && !document.documentElement.hasAttribute("data-column-frame")) {
  document.addEventListener("DOMContentLoaded", () => {
    setTimeout(() => loadBots(true), 3000);
    setInterval(() => { if (route() !== "bots") loadBots(true); }, 180000);
  }, { once: true });
}
