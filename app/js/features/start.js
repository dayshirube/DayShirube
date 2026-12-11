/* DayShirube — 一画面ずつ進める「はじめに」。設定は /api/start で保存する。 */
"use strict";

const START = { data: null, loading: false, language: null, at: 0, error: "", connections: {}, check: 0,
  saving: false, draft: null, pending: "", saveError: "", meetingOpen: false, focusHeading: false };
const START_PAGES = ["ai", "hours", "projects"];
const START_SETUP_PAGES = ["welcome", ...START_PAGES];
const startKey = () => "focus-start-opened:" + D.root;
const startOpened = () => localStorage.getItem(startKey()) === "1";
const startParam = () => new URLSearchParams(location.hash.split("?")[1]).get("step");
const startStep = (id) => START.data?.steps.find((s) => s.id === id);
const startConnected = () => (START.data?.ai_candidates || []).filter((a) => START.connections[a.id] === "ready");
const startIsDone = (id) => id === "ai" ? startConnected().length > 0 : startStep(id)?.done;
const startNext = () => START_PAGES.find((id) => !startIsDone(id)) || "complete";
const startChecking = () => Object.values(START.connections).includes("checking");

// withAI=false はチャットの案内用。AI の接続確認（時間のかかる問い合わせ）をしない
async function loadStart(force = false, withAI = true) {
  if (!SERVED || START.loading) return;
  if (!force && START.language === uiLanguage && Date.now() - START.at < 30000) {
    if (withAI && START.data && !START.check) checkStartAI();
    return;
  }
  START.loading = true;
  const language = uiLanguage;
  try {
    START.data = await apiGet("/api/start");
    START.error = "";
    if (withAI && (force || !START.check)) checkStartAI();
  } catch (e) { START.error = e.message; }
  START.language = language;
  START.at = Date.now();
  START.loading = false;
  paintStart();
}
function paintStart() {
  if (route() === "start" && !START.draft) render(false, { ifChanged: true });
  if (route() === "today") render(false);
  // チャットは入力中を消さないよう、案内の部分だけ差し替える
  document.querySelectorAll("[data-start-hint]").forEach((el) => { el.outerHTML = startHint(); });
}
async function checkStartAI() {
  const check = ++START.check;
  const rows = START.data?.ai_candidates || [];
  START.connections = Object.fromEntries(rows.map(({ id }) => [id, "checking"]));
  await Promise.all(rows.map(async ({ id }) => {
    let state;
    try { ({ state } = await apiGet("/api/start?agent=" + encodeURIComponent(id))); }
    catch { state = "error"; }
    if (check !== START.check || START.connections[id] !== "checking") return;
    START.connections[id] = state;
    paintStart();
  }));
}

function startRecordConnection(id, label, state) {
  if (route() !== "start" || !START.data) return;
  if (state === "ready" && !START.data.ai_candidates.some((row) => row.id === id)) {
    START.data.ai_candidates.push({ id, label });
  }
  START.connections[id] = state;
  paintStart();
}

function startPage() {
  const next = startNext(), current = startParam();
  if (["welcome", "later"].includes(current)) return current;
  if (START_PAGES.includes(current) && (startIsDone(current) || current === next)) return current;
  if (next === "ai" && startChecking() && !current && (startOpened() || (startIsDone("hours") && startIsDone("projects")))) return "checking";
  if (current || startOpened() || next === "complete") return next;
  return localStorage.getItem(startKey()) === "appearance" ? "welcome" : "intro";
}
function startButton(target, label, primary = false, disabled = false) {
  return `<button type="button" class="btn ${primary ? "primary" : ""}" data-start-go="${target}" ${disabled ? "disabled" : ""}>${esc(tr(label))}</button>`;
}

function startProgress(page) {
  const total = START_SETUP_PAGES.length;
  const current = START_SETUP_PAGES.indexOf(page);
  const remaining = START_PAGES.filter((id) => !startIsDone(id)).length + (page === "welcome" && !startOpened() ? 1 : 0);
  const progress = page === "complete" ? total : page === "later" ? total - remaining : Math.max(0, current);
  const label = current >= 0 ? tr("ステップ {current} / {total}", { current: current + 1, total })
    : progress === total ? tr("{total} ステップ完了", { total })
      : tr("全 {total} ステップ", { total });
  return `<div class="start-progress">
    <div class="start-progress-caption" id="start-progress-caption"><b>${esc(label)}</b>
      ${current >= 0 && remaining ? `<span>${esc(tr("残り {count} ステップ", { count: remaining }))}</span>` : ""}</div>
    <div class="start-progress-track" role="progressbar" aria-labelledby="start-progress-caption"
      aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${progress}">
      <span class="start-progress-fill" style="width:${progress / total * 100}%"></span>
    </div>
  </div>`;
}

function startIntro() {
  // Handwritten letter strokes in drawing order. Each stroke is measured on a 0–1 scale.
  const strokes = [
    "M21 82 Q38 46 50 20",
    "M15 40 C33 11 82 7 86 30 C91 54 59 89 29 90 Q12 92 9 84",
    "M112 56 C100 43 83 69 86 78 C90 88 106 71 113 54 C106 70 104 81 111 81 Q117 81 124 72",
    "M132 53 C123 67 118 80 126 81 Q136 82 150 56 C142 77 135 111 121 114 C108 116 116 98 136 91 Q149 86 158 76",
    "M208 27 C231 2 176 11 171 35 C167 50 206 48 196 71 C187 93 145 96 154 77 Q158 70 172 68",
    "M198 83 C213 62 231 29 230 19 C223 30 215 60 208 79 C228 49 239 50 231 69 Q222 92 241 75",
    "M253 55 C243 72 241 82 249 81 Q256 81 264 70 M260 41 l2 -3",
    "M261 79 Q272 60 273 53 Q270 63 277 64 Q281 64 286 57",
    "M296 54 C287 67 281 81 289 81 Q300 83 315 54 C306 73 304 83 313 81 Q319 80 326 72",
    "M325 79 C338 45 352 16 350 24 C349 34 337 58 327 68 C340 52 351 54 345 68 Q340 81 329 82 Q320 82 324 77 Q342 88 355 73",
    "M357 69 C371 67 380 53 371 53 C362 53 351 69 355 77 Q360 89 383 72",
    "M161 103 C227 93 296 99 389 88",
  ];
  return `<section class="start-intro" data-start-page="intro">
    <div class="start-intro-center">
      <h1 tabindex="-1" aria-label="${esc(tr("DayShirube へようこそ"))}">
        <span>${esc(tr("ようこそ、"))}</span>
        <svg class="start-signature" viewBox="0 0 402 124" aria-hidden="true" focusable="false">
          ${strokes.map((d, i) => `<path d="${d}" pathLength="1" style="--stroke:${i}"/>`).join("")}
        </svg>
      </h1>
      <div class="start-intro-actions" style="--start-last-stroke:${strokes.length - 1}">
        ${startButton("welcome", "セットアップを始める", true)}
        <small>${esc(tr("Enter キーでも進めます"))}</small>
      </div>
    </div>
    <div class="start-intro-skip">${startButton("today", "スキップ")}</div>
  </section>`;
}

function viewStart() {
  START.focusHeading = false;
  if (!SERVED) return `<h1>${tr("はじめに")}</h1><p class="readonly-note">${tr("経由（http://localhost:8765）で使えます。")}</p>`;
  const launchIntro = startParam() === "intro";
  loadStart(false, !launchIntro);
  if (!launchIntro && (!START.data || START.language !== uiLanguage)) return `<section class="panel start-wizard"><h1>${tr("はじめに")}</h1>
    <p role="status">${esc(START.error || tr("確認しています…"))}</p>${START.error ? `<button class="btn" data-start-refresh>${tr("再試行")}</button>` : ""}
    ${startButton("today", "スキップ")}</section>`;
  const page = launchIntro ? "intro" : startPage(), s = startStep(page);
  const previousScreen = document.querySelector("#view [data-start-page]");
  const changingPage = previousScreen?.dataset.startPage !== page;
  START.focusHeading = changingPage ? "new-page" :
    previousScreen.querySelector("h1") === document.activeElement;
  if (page === "intro") return startIntro();
  const titles = { welcome: "表示を設定する", checking: "AI の接続を確認しています", complete: "設定できました", later: "あとから設定" };
  const n = START_PAGES.indexOf(page);
  const previous = n > 0 ? startButton(START_PAGES[n - 1], "戻る") : n === 0 ? startButton("welcome", "戻る") : "";
  const next = startButton("next", "続ける", true, !startIsDone(page));
  let body = "", actions = "";
  if (page === "welcome") {
    body = `<div class="start-preferences">${languageSettings()}${startLook()}</div>`;
    actions = startButton("next", "続ける", true);
  } else if (page === "ai") {
    const ready = startConnected();
    body = `<p>${esc(s.why)}</p><p role="status" class="sub">${ready.length
      ? `${tr("利用可能")}${esc(" · " + ready.map((a) => a.label).join(" / "))}`
      : tr(startChecking() ? "AI の接続を確認しています" : "使いたい AI の［つなぐ］を押してください。CLI とログイン状態を確認します。")}</p>
      ${startAiPaths({ ...s, connected: ready.map((a) => a.id) })}`;
    actions = `${previous}<button type="button" class="btn" data-start-refresh>${tr("接続を確認する")}</button>${next}`;
  } else if (page === "hours" || page === "projects") {
    body = `<p>${esc(s.why)}</p>${startForm(page)}`;
    actions = `${previous}<button type="submit" form="start-main-form" class="btn primary">${tr("保存して続ける")}</button>
      ${page === "projects" && s.done ? next : ""}`;
  } else if (page === "complete") {
    body = `<p>${tr("毎日はこの流れで回します。まずはチャットで、今日の仕事を AI 秘書に相談してみましょう。")}</p>
      ${startDayFlow()}
      <nav class="start-acts" aria-label="${tr("設定を見直す")}">${START_PAGES.map((id) => startButton(id, startStep(id).title)).join("")}</nav>`;
    actions = `${startButton("later", "あとから設定")}${startButton("chat", "チャットを開く", true)}`;
  } else if (page === "later") {
    body = startOptional();
    actions = startButton(startNext(), "戻る");
  } else {
    body = `<p role="status">${tr("確認しています…")}</p>`;
  }
  return `<section class="panel start-wizard" data-start-page="${page}">
    <header>${startProgress(page)}
      ${startButton("today", ["complete", "later"].includes(page) ? "閉じる" : "スキップ")}</header>
    <h1 tabindex="-1">${esc(s?.title || tr(titles[page]))}</h1>
    <div class="start-wizard-body">${body}</div>
    <p data-start-error role="alert" ${START.saveError ? "" : "hidden"}>${esc(START.saveError)}</p>
    <div class="start-wizard-actions">${actions}</div>
    ${START.pending ? `<div class="start-wizard-confirm" role="group" aria-label="${tr("変更の保存")}">
      <p>${tr("移動する前に変更を保存しますか？")}</p>
      <button type="button" class="btn primary" data-start-choice="save">${tr("保存して移動")}</button>
      <button type="button" class="btn" data-start-choice="discard">${tr("破棄して移動")}</button>
      <button type="button" class="btn" data-start-choice="cancel">${tr("キャンセル")}</button>
    </div>` : ""}
  </section>`;
}

function startAfterPaint(name) {
  if (name !== "start" || !START.focusHeading) return;
  if (START.focusHeading === "new-page") window.scrollTo(0, 0);
  START.focusHeading = false;
  document.querySelector("#view [data-start-page] h1")?.focus({ preventScroll: true });
}

function startOptional() {
  const row = (s, si) => `<li class="start-row ${s.done ? "done" : ""}"><span class="start-row-mark">${s.done ? I.check : ""}</span>
    <div class="start-row-t"><b>${esc(s.title)}</b><small>${esc(s.why)}</small></div><div class="start-acts">${s.actions.map((a, i) =>
      a.kind === "copy" ? copyBtn(a.text, tr("コマンドをコピーしました"), a.label)
        : a.kind === "chat" && !startIsDone("ai") ? ""
          : `<button type="button" class="btn sm" data-start-act="${si}:${i}">${esc(a.label)}</button>`).join("")}</div></li>`;
  return `<ul class="start-rows">${START.data.steps.map((s, i) => s.optional ? row(s, i) : "").join("")}</ul>${startForm("later")}`;
}

function startBanner() {
  if (!SERVED) return "";
  loadStart();
  if (START.data && startNext() === "complete") return startFirstSteps();
  if (localStorage.getItem("focus-start-hide") === "1") return "";
  if (!START.data || (startNext() === "ai" && startChecking())) return "";
  return `<div class="readonly-note start-banner" style="background:var(--accent-soft)">${I.target}<span><b>${tr("初めての設定")}</b> ·
    ${tr("次は「{title}」。", { title: esc(startStep(startNext()).title) })}</span><span class="memo-spacer"></span>
    <a class="btn sm primary" href="#/start">${tr("はじめにを開く / Getting started")}</a><button type="button" class="icon-btn sm" data-start-hide aria-label="${tr("閉じる")}">${I.x}</button></div>`;
}
// 初回の設定を途中で閉じた人向け。ホーム（チャット）の空の画面から「はじめに」へ戻れるようにする
function startHint() {
  if (!SERVED) return "";
  loadStart(false, false);
  const ready = START.data && START.language === uiLanguage;
  const setup = ready && !(startIsDone("hours") && startIsDone("projects"));
  const html = !ready ? "" : !setup ? startFirstSteps()
    : localStorage.getItem("focus-start-hide") === "1" ? "" : `<a class="btn sm primary" href="#/start">${tr("初めての設定を続ける")}</a>`;
  return `<span data-start-hint>${html}</span>`;
}

// The appearance step uses the same settings as the Appearance tab.
function startLook() {
  if (typeof LOOK_THEMES === "undefined") return "";
  const ui = D.ui || {};
  const theme = ["light", "dark"].includes(ui.theme) ? ui.theme : "";
  const text = LOOK_TEXT_SIZES.some(([k]) => k === ui.text_size) ? ui.text_size : "standard";
  const seg = (attr, items, cur, name) => `<div class="seg" role="group" aria-label="${esc(tr(name))}">${items.map(([v, label]) =>
    `<button type="button" ${attr}="${v}" class="${cur === v ? "on" : ""}" aria-pressed="${cur === v}">${esc(tr(label))}</button>`).join("")}</div>`;
  const ac = ui.accent || "";
  const accents = LOOK_ACCENTS.map(([k, label, c]) => `<button type="button" class="look-ac${ac === k ? " on" : ""}" style="--c:${c}" data-look-accent="${k}" data-tip="${esc(tr(label))}" aria-label="${esc(tr(label))}" aria-pressed="${ac === k}">${I.check || ""}</button>`).join("");
  return `<div class="start-look" data-start-look>
    <div class="start-look-row"><b>${tr("明るさ")}</b>${seg("data-look-theme", LOOK_THEMES, theme, "明るさ")}</div>
    <div class="start-look-row"><b>${tr("文字の大きさ")}</b>${seg("data-look-text", LOOK_TEXT_SIZES, text, "文字の大きさ")}</div>
    <div class="start-look-row"><b>${tr("差し色")}</b><div class="look-accents" role="group" aria-label="${esc(tr("差し色"))}"><button type="button" class="look-ac auto${ac ? "" : " on"}" data-look-accent="" aria-pressed="${!ac}">${tr("標準")}</button>${accents}</div></div>
  </div>`;
}

// 完了画面: 1日の回し方
function startDayFlow() {
  const rows = [["朝", "チャットで「おはよう」", "今日の時間割とゴールを確かめる"], ["日中", "「今日」の画面", "今の枠を見ながら作業。思いつきはメモ帳へ"],
    ["会議のあと", "「議事録にして」", "決まったこととやることに分けて残す"], ["終わり", "「お疲れ」", "振り返って、明日の時間割まで作る"]];
  return `<ol class="start-flow">${rows.map(([when, what, why]) => `<li><small>${tr(when)}</small><b>${tr(what)}</b><span class="sub">${tr(why)}</span></li>`).join("")}</ol>`;
}

// 設定のあとの「はじめの一歩」。チャットの空の画面と「今日」に出す。全部済むか閉じると出さない
const startFirstHidden = () => localStorage.getItem("focus-first-steps-hide") === "1";
function startFirstSteps() {
  const items = START.data?.first_steps || [];
  if (!items.length || startFirstHidden() || items.every((x) => x.done)) return "";
  const done = items.filter((x) => x.done).length;
  return `<section class="start-first" aria-label="${tr("はじめの一歩")}">
    <header><b>${tr("はじめの一歩")}</b><small class="sub">${done} / ${items.length}</small><span class="memo-spacer"></span>
      <button type="button" class="icon-btn sm" data-first-hide aria-label="${tr("閉じる")}">${I.x}</button></header>
    <ul>${items.map((x) => `<li class="${x.done ? "done" : ""}"><span class="start-row-mark">${x.done ? I.check : ""}</span>
      <div><b>${esc(x.title)}</b><small class="sub">${esc(x.why)}</small></div>
      ${x.done ? "" : x.action.kind === "route" ? `<a class="btn sm" href="#/${esc(x.action.route)}">${esc(x.action.label)}</a>`
        : `<button type="button" class="btn sm" data-first-chat="${esc(x.action.text)}">${esc(x.action.label)}</button>`}</li>`).join("")}</ul>
  </section>`;
}
function startAiPaths(s) {
  const on = new Set(s.connected || []);
  const status = (id) => {
    const state = START.connections[id];
    if (on.has(id)) return `<span class="start-ok">${I.check}${tr("利用可能")}</span>`;
    if (state === "checking") return `<small class="sub">${tr("確認中…")}</small>`;
    if (state === "error") return `<small class="sub">${tr("接続を確認できませんでした")}</small>`;
    return "";
  };
  const card = (p) => {
    const head = `<div class="start-path-h">${p.items ? "" : aiConnIcon(p.agent)}<b>${esc(p.title)}</b><span class="badge">${esc(p.tag)}</span></div><p class="start-path-d">${esc(p.desc)}</p>`;
    if (!p.items) return `<section class="start-path" data-start-path="${esc(p.id)}">${head}
      ${startAiPlans()}<div class="start-path-go">${status(p.agent)} <a class="btn sm" href="#/${esc(p.route)}&start=1">${esc(p.label)}${I.arrow || ""}</a></div></section>`;
    return `<section class="start-path" data-start-path="${esc(p.id)}">${head}<ul class="start-agents">${p.items.map((x) => `<li class="start-agent">${aiConnIcon(x.agent)}
        <div class="start-agent-n"><b>${esc(x.name)}</b><small>${esc(x.plan)}</small></div>
        ${status(x.agent)}<button type="button" class="btn sm" data-start-setup="${esc(x.agent)}">${tr(on.has(x.agent) ? "接続設定" : "つなぐ")}</button></li>`).join("")}</ul></section>`;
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
    const quota = Number.isSafeInteger(p.included_microusd) && p.included_microusd > 0 ? tr("毎月のAI利用枠") : "";
    const note = [quota, p.id === "set" ? tr("スマホからも使える") : ""].filter(Boolean).join(uiLanguage === "ja" ? " ＋ " : " + ") || tr((p.features || [])[0] || "");
    return `<li data-start-plan="${esc(p.id)}"><span class="start-plan-n">${esc(tr(p.name))}<small>${esc(note)}</small></span><b class="start-plan-p">${price}</b></li>`;
  };
  return `<div data-start-plans><ul class="start-plans">${plans.map(row).join("")}</ul>${ACCT.data?.test ? `<p class="start-plans-wait sub">${tr("テスト中・請求は発生しません")}</p>` : ""}</div>`;
}
function startMeetingFrequency(value = "daily") {
  const options = [["daily", tr("毎日（平日）")], ...SET_WD.map(([k], i) => [k, tr("毎週{day}", { day: setWdName(i) })])];
  const label = options.find(([key]) => key === value)[1];
  return `<div data-start-frequency><input type="hidden" name="freq" value="${esc(value)}">${pickHtml({
    icon: "cal", label, down: true, cls: "set-pick", ariaLabel: `${tr("会議の頻度")} ${label}`,
    groups: [{ items: options.map(([key, name]) => ({ attrs: `data-start-freq="${key}"`, name, on: key === value })) }],
  })}</div>`;
}

function startMeetingRow(m = {}) {
  return `<div class="start-meet">${startMeetingFrequency(m.freq)}<input type="time" name="start" step="300" class="set-time" value="${esc(m.start || "")}" aria-label="${tr("会議の開始時刻")}">
    <span aria-hidden="true">〜</span><input type="time" name="end" step="300" class="set-time" value="${esc(m.end || "")}" aria-label="${tr("会議の終了時刻")}">
    <input type="text" name="title" maxlength="60" value="${esc(m.title || "")}" placeholder="${tr("例: チーム定例")}" aria-label="${tr("会議の名前")}"></div>`;
}
function startForm(page) {
  const kind = { hours: "basics", projects: "project", later: "person" }[page];
  const draft = START.draft?.kind === kind ? START.draft : null;
  const v = draft || startStep(page)?.actions.find((a) => a.form === kind)?.values || {};
  const field = (label, name, { required = false, max = 40, placeholder = "" } = {}) => `<label class="ds-field">${tr(label)}
    <input type="text" name="${name}" value="${esc(v[name] || "")}" maxlength="${max}" ${required ? "required" : ""} placeholder="${esc(tr(placeholder))}"></label>`;
  let fields;
  if (kind === "basics") {
    fields = `${field("名前", "name", { required: true, placeholder: "例: 田中" })}
      <fieldset><legend>${tr("勤務時間")}</legend><div class="set-work-hours">${settingsProfileTime("work_start", v.work_start)}<span aria-hidden="true">〜</span>${settingsProfileTime("work_end", v.work_end)}</div></fieldset>
      <fieldset><legend>${tr("昼休み")}</legend><div class="set-work-hours">${settingsProfileTime("lunch_start", v.lunch_start)}<span aria-hidden="true">〜</span>${settingsProfileTime("lunch_end", v.lunch_end)}</div></fieldset>
      <details data-start-meetings ${START.meetingOpen || v.meetings?.length ? "open" : ""}>
        <summary>${tr("固定の会議を追加")}</summary>
        ${(v.meetings?.length ? v.meetings : [{}]).map(startMeetingRow).join("")}
        <button class="btn sm" type="button" data-start-row>${tr("会議を足す")}</button>
        <small class="sub">${tr("無ければ空のまま。昼休み・出社日は「設定」で")}</small>
      </details>`;
  } else if (kind === "project") {
    fields = `${(startStep(page).projects || []).map((p) => `<span class="start-chip">${esc(p)}</span>`).join(" ")}
      ${field("大枠の名前", "name", { required: true, placeholder: "例: 新サービスの立ち上げ" })}
      ${field("目的（任意）", "goal", { max: 200 })}`;
  } else {
    fields = `<h2>${tr("メンバー")}</h2>${(startStep("projects").people || []).map((p) => `<span class="start-chip">${esc(p)}</span>`).join(" ")}
      ${field("名前", "name", { required: true, placeholder: "例: 田中さん" })}${field("関係（任意）", "relation")}
      <button class="btn" type="submit">${tr("メンバーを足す")}</button>`;
  }
  return `<form id="start-main-form" class="start-form set-form" data-start-form="${kind}">${fields}</form>`;
}
function startReadForm(form) {
  const fd = new FormData(form);
  const req = { kind: form.dataset.startForm };
  for (const name of ["name", "goal", "relation", "work_start", "work_end", "lunch_start", "lunch_end"]) {
    if (fd.has(name)) req[name] = fd.get(name);
  }
  if (req.kind === "basics") req.meetings = [...form.querySelectorAll(".start-meet")].map((row) =>
    Object.fromEntries(["freq", "start", "end", "title"].map((name) => [name, row.querySelector(`[name=${name}]`).value])));
  return req;
}
function startRemember(form) {
  START.draft = startReadForm(form);
}

function startGo(target, discard = false) {
  if (START.saving) return;
  const dest = target === "next" ? startNext() : target;
  if (START.draft && !discard) {
    START.pending = dest;
    render(false);
    document.querySelector('[data-start-choice="save"]')?.focus();
    return;
  }
  START.draft = null;
  START.pending = "";
  START.saveError = "";
  START.meetingOpen = false;
  if (dest.startsWith("#")) { location.hash = dest; return; }
  if (dest === "today") { location.hash = "#/today"; return; }
  if (dest === "chat") {
    const agent = startConnected()[0];
    if (agent) startOpenChat(agent.id);
    return;
  }
  if (dest !== "welcome") localStorage.setItem(startKey(), "1");
  else if (!startOpened()) localStorage.setItem(startKey(), "appearance");
  const hash = "#/start?step=" + dest;
  if (location.hash === hash) render(false);
  else location.hash = hash;
}

async function startOpenChat(agent) {
  if (!(await chatWhenReady()) || !CH.agents?.some((a) => a.id === agent && a.ok)) {
    loadStart(true);
    return;
  }
  if (route() !== "start" || !(await chatPanelCanSwitch())) return;
  const draftSlot = `start:${D.root}`;
  const busy = (p) => chatRuns().some((run) => run.msgs === p.msgs) || Boolean(p.cur && chatSess(p.cur)?.running);
  let index = CH.panes.findIndex((p) => !p.cur && p.draftSlot === draftSlot && !busy(p));
  if (index < 0) index = CH.panes.findIndex((p) => !p.cur && !p.msgs.length && !p.draft && !p.imgs.length && !p.files.length && !busy(p));
  if (index < 0 && CH.panes.length < CHAT_MAX_PANES) index = CH.panes.length;
  if (index < 0) index = CH.panes.findIndex((p) => !busy(p));
  if (index < 0) {
    toast(tr("チャットの窓（{0}つ）がどれも処理中です。どれかが終わるか、窓を1つ閉じてから始めてください", { 0: CHAT_MAX_PANES }));
    return;
  }
  if (CH.panes[index]) chatStash(CH.panes[index]);
  const pane = chatPane({ agent, draftSlot, proj: "", place: "" });
  chatUnstash(pane);
  pane.draft ||= tr("今日やることを整理したい。まず私に、今日終わらせたいことを聞いて。");
  chatStash(pane);
  CH.panes[index] = pane;
  CH.ap = index;
  chatSavePanes();
  location.hash = "#/chat";
  render(false);
  chatTa(index)?.focus();
}

async function startSubmit(form, requested = "") {
  if (START.saving) return;
  const req = startReadForm(form);
  START.draft = req;
  START.saving = true;
  START.saveError = "";
  const buttons = document.querySelectorAll('.start-wizard [type="submit"], .start-wizard [data-start-choice]');
  const submitter = document.querySelector(START.pending ? '[data-start-choice="save"]' : '.start-wizard [type="submit"]');
  const label = submitter?.textContent;
  buttons.forEach((b) => { b.disabled = true; });
  if (submitter) submitter.textContent = tr("保存中…");
  try {
    const j = await api("/api/start", req);
    START.data = j.start;
    START.draft = null;
    START.pending = "";
    START.saving = false;
    apply(j.data, false);
    const target = requested || (req.kind === "person" ? "" : "next");
    if (target) startGo(target, true);
    else render(false);
  } catch (e) {
    START.saving = false;
    START.saveError = tr("保存できませんでした: {msg}", { msg: e.message });
    const alert = document.querySelector("[data-start-error]");
    if (alert) { alert.hidden = false; alert.textContent = START.saveError; }
    if (submitter) submitter.textContent = label;
    buttons.forEach((b) => { b.disabled = false; });
  }
}

async function startAct(key) {
  const [si, i] = key.split(":").map(Number);
  const a = START.data?.steps[si]?.actions[i];
  if (!a || START.saving) return;
  if (a.kind === "chat") chatOpenNew({ proj: "" }, a.text, a.title);
  if (a.kind === "add-folder") docsAddDlg({ kind: a.folder, force: true, onClose: () => loadStart(true) });
  if (a.kind === "add-launch" && await addLaunch(true)) loadStart(true);
  if (a.kind === "autostart") {
    START.saving = true;
    try {
      const j = await api("/api/start", { kind: "autostart" });
      START.data = j.start;
      toast(tr("ログイン時に自動で起動するようにしました"), "ok");
    } catch (e) { toast(tr("登録できませんでした: {error}", { error: e.message }), "err"); }
    finally { START.saving = false; render(false); }
  }
}

document.addEventListener("input", (e) => {
  const form = e.target.closest?.("[data-start-form]");
  if (form && !START.saving) startRemember(form);
});
document.addEventListener("submit", (e) => {
  const form = e.target.closest?.("[data-start-form]");
  if (form) { e.preventDefault(); startSubmit(form, START.pending); }
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (route() !== "start" || !document.querySelector("#view > .start-intro")) return;
  // Leave native activation of the focused Start and Skip buttons to the browser.
  if (e.target.closest?.("button, a, input, textarea, select, [contenteditable]")) return;
  e.preventDefault();
  startGo("welcome");
});
document.addEventListener("click", (e) => {
  const el = e.target;
  if (!(el instanceof Element)) return;
  const go = el.closest("[data-start-go]");
  if (go) { startGo(go.dataset.startGo); return; }
  const choice = el.closest("[data-start-choice]");
  if (choice) {
    if (choice.dataset.startChoice === "save") document.querySelector("[data-start-form]")?.requestSubmit();
    else if (choice.dataset.startChoice === "discard") startGo(START.pending, true);
    else { START.pending = ""; render(false); }
    return;
  }
  const act = el.closest("[data-start-act]");
  if (act) { startAct(act.dataset.startAct); return; }
  const setup = el.closest("[data-start-setup]");
  if (setup) {
    const setupHash = location.hash;
    openAgentSetup(setup.dataset.startSetup, { onboarding: true });
    const observer = new MutationObserver(() => {
      if (drawer.classList.contains("open")) return;
      observer.disconnect();
      if (location.hash === setupHash) loadStart(true);
    });
    observer.observe(drawer, { attributes: true, attributeFilter: ["class"] });
    return;
  }
  if (el.closest("[data-start-refresh]")) { loadStart(true); return; }
  const firstChat = el.closest("[data-first-chat]");
  if (firstChat) { chatOpenDraft(firstChat.dataset.firstChat); return; }
  if (el.closest("[data-first-hide]")) { localStorage.setItem("focus-first-steps-hide", "1"); paintStart(); return; }
  if (el.closest("[data-start-hide]")) { localStorage.setItem("focus-start-hide", "1"); render(false); return; }
  const form = el.closest("[data-start-form]");
  if (!form || START.saving) return;
  const option = el.closest("[data-start-freq]");
  if (option) {
    const row = option.closest(".start-meet");
    chatPickClose();
    row.querySelector("[data-start-frequency]").outerHTML = startMeetingFrequency(option.dataset.startFreq);
    row.querySelector("[data-chat-pick]").focus();
    startRemember(form);
  }
  const add = el.closest("[data-start-row]");
  if (add) {
    add.insertAdjacentHTML("beforebegin", startMeetingRow());
    add.previousElementSibling.querySelector("[data-chat-pick]").focus();
    startRemember(form);
  }
  if (el.closest("[data-set-work-part]")) queueMicrotask(() => startRemember(form));
  if (el.closest("[data-start-meetings] summary")) START.meetingOpen = !el.closest("details").open;
});
window.addEventListener("hashchange", (e) => {
  const oldHash = new URL(e.oldURL).hash;
  if (START.draft && /^#\/?start(?:\?|$)/.test(oldHash)) {
    START.pending = new URL(e.newURL).hash || "#";
    history.replaceState(history.state, "", oldHash);
    render(false);
    return;
  }
  if (route() === "start" && startParam() === "ai" && /#\/settings\?/.test(e.oldURL)) loadStart(true);
});
window.addEventListener("beforeunload", (e) => {
  if (START.draft && route() === "start") e.preventDefault();
});
