/* Bridge — はじめに（初回の設定を順に案内する）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 手順と「済んだか」はサーバーの tools/onboarding.py が判定する（/api/start）。ここは並べて入口を出すだけ。 */
"use strict";

const START = { data: null, loading: false, at: 0, language: null, form: null, rows: 1, saving: false };
// 判定は、開いてから30秒たったら取り直す（AI が設定を書いた・資料庫を足した などを反映する）
async function loadStart(force = false) {
  if (!SERVED || START.loading || (!force && START.language === uiLanguage && Date.now() - START.at < 30000)) return;
  START.loading = true;
  const language = uiLanguage;
  try { START.data = await apiGet("/api/start"); } catch { if (START.language !== language) START.data = null; }
  START.at = Date.now();
  START.language = language;
  START.loading = false;
  if (["start", "today"].includes(route()) && startCanRender()) render(false);
}
// 入力中・メニューを開いている間は描き直さない（書きかけが消える・メニューが閉じるため）
const startCanRender = () => !START.form && !document.querySelector(".start-list [aria-expanded=true]") && !document.activeElement?.closest?.(".start-list form")
  && ![...document.querySelectorAll(".start-list form input[type=text]")].some((x) => x.value);
const startHidden = () => { try { return localStorage.getItem("focus-start-hide") === "1"; } catch { return false; } };

function viewStart() {
  const head = `<div class="page-head start-head reveal"><div><h1>${tr("はじめに")}</h1><div class="sub">${tr("DayShirube を使い始めるときの設定を、上から順に。済んだものには印が付きます（データから自動で判定）")}</div></div>
    <div class="memo-actions"><button class="btn" data-start-refresh title="${tr("判定し直す")}">${I.refresh}</button></div></div>` + languageSettings();
  if (!SERVED) return head + `<div class="readonly-note reveal">${I.alert}<span><code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  loadStart();
  const S = START.language === uiLanguage ? START.data : null;
  if (!S) return head + `<div class="sub" style="padding:20px">${tr(START.loading ? tr("確認しています…") : tr("はじめにを読み込めませんでした"))}</div>`;
  const pct = Math.round((S.done / Math.max(1, S.total)) * 100);
  const act = (a, i, si) => {
    const k = `${si}:${i}`, done = S.steps[si].done;
    if (a.kind === "route") return `<a class="btn sm" href="#/${esc(a.route)}">${esc(a.label)}</a>`;
    if (a.kind === "copy") return copyBtn(a.text, /Mac/.test(navigator.platform) ? tr("コマンドをコピーしました。ターミナルに貼り付けて実行してください") : tr("コマンドをコピーしました。WSL のターミナルに貼り付けて実行してください"), a.label);
    if (a.kind === "chat" && !hasAI) return "";
    const primary = !done && a.kind === "chat" && hasAI && !START_INLINE.includes(S.steps[si].id);
    const label = a.kind === "form" && done && S.steps[si].id === "hours" ? tr("直す") : a.label;
    return `<button class="btn sm ${primary ? "primary" : ""} ${START.form === k ? "on" : ""}" data-start-act="${esc(k)}" ${a.kind === "autostart" && START.saving ? "disabled" : ""}>${esc(a.kind === "autostart" && START.saving ? tr("登録しています…") : label)}</button>`;
  };
  const hasAI = !!S.steps.find((s) => s.id === "ai")?.done;
  const steps = S.steps.map((s, si) => [s, si]);
  const main = steps.filter(([s]) => !s.optional);
  const extra = steps.filter(([s]) => s.optional);
  const row = ([s, si]) => `<li class="start-row ${s.done ? "done" : ""}" data-start-step="${esc(s.id)}"><span class="start-row-mark">${s.done ? I.check : ""}</span>
      <div class="start-row-t"><b>${esc(s.title)}</b><small>${esc(s.why)}</small></div>
      ${s.done ? `<small class="start-row-d">${esc(s.detail || "")}</small>` : ""}<div class="start-acts">${s.actions.map((a, i) => act(a, i, si)).join("")}</div></li>`;
  const step = ([s, si], n) => `<li class="start-step ${s.done ? "done" : ""} ${S.next === s.id ? "next" : ""}" data-start-step="${esc(s.id)}">
      <span class="start-mark">${s.done ? I.check : n + 1}</span>
      <div class="start-body"><div class="start-h"><b>${esc(s.title)}</b>${S.next === s.id ? `<span class="badge st-doing">${tr("次はこれ")}</span>` : ""}<span class="memo-spacer"></span><small class="sub">${s.id === "hours" && !s.done ? "" : esc(s.detail || "")}</small></div>
        <p class="start-why">${esc(s.why)}</p>
        ${startStepBody(s, si, act)}</div></li>`;
  return head + `<section class="panel reveal start-prog" style="--i:0"><div class="start-bar"><i style="width:${pct}%"></i></div><span>${tr("{done} / {total} 済み", S)} · ${S.need_left ? tr("必須の残り {count}", { count: S.need_left }) : tr("必須はすべて済み")}</span></section>
    <div class="readonly-note reveal" style="background:var(--accent-soft)">${I.note}<span>${hasAI ? `${tr("「AI に頼む」は新しい会話を始め、DayShirube のセットアップを依頼します。")} ${tr("/setup だけを送ると、AI 自身の設定と取り違えることがあります。")}`
      : tr("DayShirube を AI 秘書として使うには、AI を1つつないでください。勤務時間や大枠は、接続前にこの画面で入力できます。")}</span></div>
    <ol class="start-list reveal" style="--i:1">${main.map(step).join("")}</ol>
    ${extra.length ? `<section class="start-extra reveal" style="--i:2"><h2>${tr("あとからでよいこと")}</h2><ul class="start-rows">${extra.map(row).join("")}</ul></section>` : ""}
    <p class="ask-hint">${tr("あとから見るときは、左下の「DayShirube 版」から開けます。")}</p>`;
}
// 必須の手順は、ボタンを押さずにその場で入力できるようにする（勤務時間は済むまで欄を開いておく・大枠とメンバーは足す欄をいつも出す）
const START_INLINE = ["hours", "projects"];
function startStepBody(s, si, act) {
  const acts = (keep) => { const h = s.actions.map((a, i) => keep(a) ? act(a, i, si) : "").join(""); return h.trim() ? `<div class="start-acts">${h}</div>` : ""; };
  if (s.paths) return startAiPaths(s);
  if (s.id === "projects") return startProjectsBody(s) + acts((a) => a.kind !== "form");
  if (s.id === "hours" && !s.done) return startForm(s, si, s.actions.findIndex((a) => a.kind === "form")) + acts((a) => a.kind === "chat");
  return acts(() => true) + startForm(s, si);
}
function startProjectsBody(s) {
  const chips = (names, empty) => names.length ? `<div class="start-chips">${names.map((n) => `<span class="start-chip">${esc(n)}</span>`).join("")}</div>` : `<p class="start-empty">${empty}</p>`;
  const dis = START.saving ? "disabled" : "";
  return `<div class="start-cols">
    <section class="start-col"><div class="start-col-h"><b>${tr("大枠")}</b><small>${tr("仕事のまとまり。タスクはここに入ります")}</small></div>
      ${chips(s.projects || [], tr("まだありません。1つ足すと次へ進めます"))}
      <form class="start-add set-form" data-start-form="project"><input type="text" name="name" maxlength="40" required placeholder="${tr("例: 新サービスの立ち上げ")}" aria-label="${tr("大枠の名前")}"><button class="btn sm primary" type="submit" ${dis}>${tr("足す")}</button></form></section>
    <section class="start-col"><div class="start-col-h"><b>${tr("メンバー")}</b><span class="badge">${tr("任意")}</span><small>${tr("一緒に働く人・報告の相手")}</small></div>
      ${chips(s.people || [], tr("まだいません"))}
      <form class="start-add set-form" data-start-form="person"><input type="text" name="name" maxlength="40" required placeholder="${tr("例: 田中さん")}" aria-label="${tr("名前")}"><input type="text" name="relation" maxlength="40" placeholder="${tr("関係（例: 上司）")}" aria-label="${tr("関係（任意）")}" class="start-add-sub"><button class="btn sm" type="submit" ${dis}>${tr("足す")}</button></form></section>
  </div>`;
}
// AI の手順: 「契約している AI（無料）」と「DayShirube AI（有料）」の2択のカード。どれか1つつなげば済み
function startAiPaths(s) {
  const on = new Set(s.connected || []);
  const done = (id) => `<span class="start-ok">${I.check}${tr("つないだ")}</span>`;
  const copyMsg = /Mac/.test(navigator.platform) ? tr("コマンドをコピーしました。ターミナルに貼り付けて実行してください") : tr("コマンドをコピーしました。WSL のターミナルに貼り付けて実行してください");
  const card = (p) => {
    const head = `<div class="start-path-h">${p.items ? "" : aiConnIcon(p.agent)}<b>${esc(p.title)}</b><span class="badge">${esc(p.tag)}</span></div><p class="start-path-d">${esc(p.desc)}</p>`;
    if (!p.items) return `<section class="start-path" data-start-path="${esc(p.id)}">${head}
      ${startAiPlans()}<div class="start-path-go">${on.has(p.agent) ? done() : `<a class="btn sm" href="#/${esc(p.route)}">${esc(p.label)}${I.arrow || ""}</a>`}</div></section>`;
    return `<section class="start-path" data-start-path="${esc(p.id)}">${head}<ul class="start-agents">${p.items.map((x) => `<li class="start-agent">${aiConnIcon(x.agent)}
        <div class="start-agent-n"><b>${esc(x.name)}</b><small>${esc(x.plan)}</small></div>
        ${x.install && !on.has(x.agent) ? copyBtn(x.install, copyMsg, tr("入れるコマンド")) : ""}
        ${on.has(x.agent) ? done() : `<button type="button" class="btn sm" data-start-setup="${esc(x.agent)}">${tr("つなぐ")}</button>`}</li>`).join("")}</ul></section>`;
  };
  return `<div class="start-paths">${s.paths.map(card).join(`<span class="start-or">${tr("または")}</span>`)}</div>`;
}
// DayShirube AI のカードに出すプラン（AI を含むもの）。値段は設定のアカウントと同じ /api/account（tools/account.py）から
function startAiPlans() {
  if (!ACCT.data && !ACCT.error) { if (!ACCT.loading) loadAccount().then(() => { const box = document.querySelector("[data-start-plans]"); if (box) box.outerHTML = startAiPlans(); });   // 料金の部分だけ差し替える（入力中の欄を消さない）
    return `<div data-start-plans><p class="start-plans-wait sub">${tr("料金を確かめています…")}</p></div>`; }
  const plans = (ACCT.data?.plans || []).filter((p) => ["ai", "set"].includes(p.id));
  if (!plans.length) return "<div data-start-plans></div>";
  const row = (p) => {
    const price = p.price == null ? `<small>${tr("料金未掲載")}</small>` : `${acctYen(p.price)}${p.price > 0 ? `<small>${tr(" / 月")}</small>` : ""}`;
    const quota = Number.isSafeInteger(p.included_microusd) && p.included_microusd >= 0 ? tr("毎月のAI利用枠 {0} 分", { 0: allowanceUsd(p.included_microusd) }) : "";
    const note = [quota, p.id === "set" ? tr("スマホからも使える") : ""].filter(Boolean).join(uiLanguage === "ja" ? " ＋ " : " + ") || tr((p.features || [])[0] || "");
    return `<li data-start-plan="${esc(p.id)}"><span class="start-plan-n">${esc(tr(p.name))}<small>${esc(note)}</small></span><b class="start-plan-p">${price}</b></li>`;
  };
  return `<div data-start-plans><ul class="start-plans">${plans.map(row).join("")}</ul>${ACCT.data?.test ? `<p class="start-plans-wait sub">${tr("テスト中・請求は発生しません")}</p>` : ""}</div>`;
}
// 今日の画面の上に出す案内（必須の手順が残っているときだけ。閉じたら出さない）
function startBanner() {
  if (!SERVED || startHidden()) return "";
  loadStart();
  const S = START.language === uiLanguage ? START.data : null; if (!S || !S.need_left) return "";
  const nx = S.steps.find((s) => s.id === S.next);
  return `<div class="readonly-note reveal start-banner" style="background:var(--accent-soft)">${I.target}<span><b>${tr("初めての設定")}</b>: ${tr("{done} / {total} 済み", S)} · ${tr("次は「{title}」。", { title: esc(nx?.title || "") })}</span><span class="memo-spacer"></span><a class="btn sm primary" href="#/start">${tr("はじめにを開く / Getting started")}</a><button type="button" class="icon-btn sm" data-start-hide aria-label="${tr("閉じる")}" title="${tr("この案内を出さない（左下の「DayShirube 版」から開けます）")}">${I.x}</button></div>`;
}
function startAct(key) {
  const [si, i] = key.split(":").map(Number);
  const a = START.language === uiLanguage && START.data?.steps?.[si]?.actions?.[i]; if (!a) return;
  if (a.kind === "form") { START.form = START.form === key ? null : key; START.rows = 1; render(false); return; }
  if (a.kind === "chat") chatOpenNew({ proj: "" }, a.text, a.title);
  else if (a.kind === "setup") openAgentSetup(a.agent);
  else if (a.kind === "day") startDaySkill(a.day);
  else if (a.kind === "add-folder") docsAddDlg({ kind: a.folder, force: true, onClose: () => loadStart(true) });
  else if (a.kind === "add-launch") addLaunch(true).then((saved) => { if (saved) loadStart(true); });
  else if (a.kind === "autostart") startAutostart();
}
async function startAutostart() {
  if (START.saving) return;
  START.saving = true; render(false);
  try { const j = await api("/api/start", { kind: "autostart" }); START.data = j.start; START.at = Date.now(); START.language = uiLanguage; toast(tr("ログイン時に自動で起動するようにしました"), "ok"); }
  catch (e) { toast(tr("登録できませんでした: {error}", { error: e.message }), "err"); }
  START.saving = false; render(false);
}
document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  const sa = el.closest("[data-start-act]"); if (sa) { startAct(sa.dataset.startAct); return; }
  const su = el.closest("[data-start-setup]"); if (su) { openAgentSetup(su.dataset.startSetup); return; }
  if (el.closest("[data-start-refresh]")) { START.data = null; loadStart(true); render(false); return; }
  if (el.closest("[data-start-hide]")) { try { localStorage.setItem("focus-start-hide", "1"); } catch {} render(false); }
});

// 画面で入力する（AI なし）。手順の下に開く。名前・勤務時間・会議（basics）、大枠（project）、メンバー（person）
function startMeetingFrequency(value = "daily") {
  const options = [["daily", tr("毎日（平日）")], ...SET_WD.map(([k], i) => [k, tr("毎週{day}", { day: setWdName(i) })])];
  const label = options.find(([key]) => key === value)[1];
  return `<div data-start-frequency><input type="hidden" name="freq" value="${esc(value)}">${pickHtml({
    icon: "cal", label, down: true, cls: "set-pick", ariaLabel: `${tr("会議の頻度")} ${label}`,
    groups: [{ items: options.map(([key, name]) => ({ attrs: `data-start-freq="${key}"`, name, on: key === value })) }],
  })}</div>`;
}
function startMeetingRow() {
  return `<div class="start-meet">${startMeetingFrequency()}<input type="time" name="start" step="300" class="set-time" placeholder="10:00"> 〜
    <input type="time" name="end" step="300" class="set-time" placeholder="10:30"><input type="text" name="title" maxlength="60" placeholder="${tr("例: チーム定例")}"></div>`;
}
function startForm(s, si, open = -1) {
  const i = open >= 0 ? open : s.actions.findIndex((a, j) => a.kind === "form" && START.form === `${si}:${j}`); if (i < 0) return "";
  const a = s.actions[i], v = a.values || {}, dis = START.saving ? "disabled" : "";
  const foot = (label) => `<div class="ask-actions">${open >= 0 ? "" : `<button class="icon-btn" type="button" data-start-close aria-label="${tr("閉じる")}" title="${tr("閉じる")}">${I.x}</button>`}<button class="btn primary" type="submit" ${dis}>${label}</button></div>`;
  let body = "";
  if (a.form === "basics") {
    body = `<dl class="setup-dl set-form">
      <dt>${tr("名前")}</dt><dd><input type="text" name="name" value="${esc(v.name || "")}" maxlength="40" required placeholder="${tr("例: 田中")}"></dd>
      <dt>${tr("勤務時間")}</dt><dd class="set-work-hours">${settingsProfileTime("work_start", v.work_start || "09:00")}<span aria-hidden="true">〜</span>${settingsProfileTime("work_end", v.work_end || "17:30")}</dd>
      <dt>${tr("固定の会議")}</dt><dd>${startMeetingRow().repeat(START.rows)}<button class="btn sm" type="button" data-start-row>${tr("会議を足す")}</button> <small class="sub">${tr("無ければ空のまま。昼休み・出社日は「設定」で")}</small></dd></dl>` + foot(tr("保存"));
  } else if (a.form === "project") {
    body = `<dl class="setup-dl set-form">
      <dt>${tr("大枠の名前")}</dt><dd><input type="text" name="name" maxlength="40" required placeholder="${tr("例: 新サービスの立ち上げ")}"></dd>
      <dt>${tr("目的（任意）")}</dt><dd><input type="text" name="goal" maxlength="200" placeholder="${tr("例: 3月のリリースまでに β 版を出す")}"></dd></dl>` + foot(tr("足す"));
  } else if (a.form === "person") {
    body = `<dl class="setup-dl set-form">
      <dt>${tr("名前")}</dt><dd><input type="text" name="name" maxlength="40" required placeholder="${tr("例: 田中さん")}"></dd>
      <dt>${tr("関係（任意）")}</dt><dd><input type="text" name="relation" maxlength="40" placeholder="${tr("例: 上司・報告先")}"></dd></dl>` + foot(tr("足す"));
  }
  return `<form class="start-form" data-start-form="${a.form}">${body}</form>`;
}
async function startSubmit(form) {
  if (START.saving) return;
  const kind = form.dataset.startForm, fd = new FormData(form);
  const req = { kind, name: fd.get("name"), goal: fd.get("goal"), relation: fd.get("relation"), work_start: fd.get("work_start"), work_end: fd.get("work_end") };
  if (kind === "basics") req.meetings = [...form.querySelectorAll(".start-meet")].map((r) => Object.fromEntries(["freq", "start", "end", "title"].map((k) => [k, r.querySelector(`[name=${k}]`).value])))
    .filter((m) => m.title.trim() || m.start || m.end);
  START.saving = true;
  try {
    const j = await api("/api/start", req);
    START.data = j.start; START.at = Date.now(); START.language = uiLanguage; apply(j.data, false);
    toast(kind === "basics" ? tr("保存しました") : tr("「{name}」を足しました", { name: req.name }), "ok");
    if (kind === "basics") START.form = null; else form.reset();
  } catch (e) { toast(tr("保存できませんでした: {msg}", { msg: e.message }), "err"); }
  START.saving = false; render(false);
  if (kind !== "basics") document.querySelector(`[data-start-form="${kind}"] [name=name]`)?.focus();
}
document.addEventListener("submit", (e) => { const f = e.target.closest?.("[data-start-form]"); if (f) { e.preventDefault(); startSubmit(f); } });
document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.closest("[data-start-close]")) { START.form = null; render(false); return; }
  const option = el.closest("[data-start-freq]");
  if (option) {
    const row = option.closest(".start-meet");
    chatPickClose();
    row.querySelector("[data-start-frequency]").outerHTML = startMeetingFrequency(option.dataset.startFreq);
    row.querySelector("[data-chat-pick]").focus();
    return;
  }
  const add = el.closest("[data-start-row]");
  if (add) {
    add.insertAdjacentHTML("beforebegin", startMeetingRow());
    START.rows += 1;
  }
});
