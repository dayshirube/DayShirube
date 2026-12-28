/* DayShirube — 一画面ずつ進める「はじめに」。設定は /api/start で保存する。 */
"use strict";

const START = { data: null, loading: false, language: null, at: 0, error: "",
  saving: false, draft: null, pending: "", saveError: "", meetingOpen: false, focusHeading: false,
  enter: { page: "", at: 0, dir: 1 }, point: null };
const START_PAGES = ["ai", "hours", "projects", "phone", "buy"];
const START_SETUP_PAGES = ["welcome", ...START_PAGES];
const START_ORDER = ["intro", "account", ...START_SETUP_PAGES, "complete", "later"];
const startMotion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
// Milliseconds since `at` while an entrance animation is still running, otherwise -1.
// Repaints pass it as a negative delay so status updates do not restart the animation.
const startSince = (at, span) => { const t = Date.now() - (at || 0); return at && t < span ? t : -1; };
const startKey = () => "focus-start-opened:" + D.root;
const startOpened = () => localStorage.getItem(startKey()) === "1";
const startParams = () => new URLSearchParams(location.hash.split("?")[1]);
const startParam = () => startParams().get("step");
const startStep = (id) => START.data?.steps.find((s) => s.id === id);
const startIsDone = (id) => id === "ai" ? startAiDone() : id === "phone" ? !!startPhoneChoice()
  : id === "buy" ? startBuyDone() : startStep(id)?.done;
const startNext = () => START_PAGES.find((id) => !startIsDone(id)) || "complete";

async function loadStart(force = false) {
  if (!SERVED || START.loading) return;
  if (!force && START.language === uiLanguage && Date.now() - START.at < 30000) return;
  START.loading = true;
  const language = uiLanguage;
  try {
    START.data = await apiGet("/api/start");
    START.error = "";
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
function startPage() {
  const next = startNext(), current = startParam();
  if (["account", "welcome", "ai", "later"].includes(current)) return current;
  if (START_PAGES.includes(current) && (startIsDone(current) || current === next)) return current;
  if (current || startOpened() || next === "complete") return next;
  return localStorage.getItem(startKey()) === "appearance" ? "welcome" : "intro";
}
function startButton(target, label, primary = false, disabled = false) {
  return `<button type="button" class="btn ${primary ? "primary" : ""}" data-start-go="${target}" ${disabled ? "disabled" : ""}>${esc(tr(label))}</button>`;
}

const START_LABELS = { welcome: "見た目", ai: "AI", hours: "働く時間", projects: "プロジェクト", phone: "スマホ", buy: "申し込み" };
const startLabel = (id) => id === "buy" && !startBuyPlan() ? "プラン" : START_LABELS[id];
function startDeferred(id) {
  if (id === "phone") return startPhoneChoice() === "later";
  if (id === "buy") return startBuyChoice() === "later";
  const state = startHandoff();
  return id === "hours" ? state.hours_deferred : id === "projects" && state.deferred;
}

// The last step subscribes when DayShirube AI or Cloud was picked. Someone who signed in first sees the plan they have.
const startSetupPages = () => START_SETUP_PAGES.filter((id) => id !== "buy" || startBuyPlan() || startSigninOn());

function startProgress(page) {
  const pages = startSetupPages();
  const total = pages.length;
  const current = pages.indexOf(page);
  const remaining = START_PAGES.filter((id) => !startIsDone(id)).length + (page === "welcome" && !startOpened() ? 1 : 0);
  const progress = page === "complete" ? total : page === "later" ? total - remaining : Math.max(0, current);
  const label = current >= 0 ? tr("ステップ {current} / {total}", { current: current + 1, total })
    : progress === total ? tr("{total} ステップ完了", { total })
      : tr("全 {total} ステップ", { total });
  // The line runs between the step dots: it reaches the current dot, or the last one when finished.
  const reach = current >= 0 ? current : page === "complete" ? total - 1 : Math.max(0, progress - 1);
  const entering = START.enter.page === page && START.enter.dir > 0;
  const steps = pages.map((id, i) => {
    const done = page === "complete" || (id === "welcome" ? current !== 0 : startIsDone(id));
    const state = i === current ? "current" : !done ? "todo" : startDeferred(id) ? "deferred" : "done";
    const just = entering && state === "done" && (i === current - 1 || (page === "complete" && i === total - 1));
    const title = tr(startLabel(id));
    const hint = state === "deferred" ? tr("{name}（あとで決める）", { name: title }) : title;
    const inner = `<span class="start-node-dot">${state === "deferred" ? I.clock : state === "done" ? I.check : i + 1}</span><span class="start-node-name">${esc(title)}</span>`;
    return `<li class="start-node ${state}${just ? " just" : ""}">${done && i !== current
      ? `<button type="button" data-start-jump="${id}" aria-label="${esc(hint)}" title="${esc(hint)}">${inner}</button>`
      : `<span ${state === "current" ? 'aria-current="step"' : ""}>${inner}</span>`}</li>`;
  }).join("");
  return `<div class="start-progress" style="--steps:${total}">
    <div class="start-progress-caption" id="start-progress-caption"><b>${esc(label)}</b>
      ${current >= 0 && remaining ? `<span>${esc(tr("残り {count} ステップ", { count: remaining }))}</span>` : ""}</div>
    <div class="start-progress-track" role="progressbar" aria-labelledby="start-progress-caption"
      aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${progress}">
      <span class="start-progress-fill" style="width:${reach / (total - 1) * 100}%"></span>
    </div>
    <ol class="start-nodes">${steps}</ol>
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
  // Fixed seed: the markup must stay identical between repaints.
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const motes = Array.from({ length: 30 }, () => `<i style="--x:${(rand() * 100).toFixed(1)}%;--y:${(20 + rand() * 80).toFixed(1)}%;--s:${(1.2 + rand() * 2.4).toFixed(1)}px;--d:${(7 + rand() * 9).toFixed(1)}s;--delay:${(-rand() * 16).toFixed(1)}s"></i>`).join("");
  return `<section class="start-intro" data-start-page="intro">
    <div class="start-intro-sky" aria-hidden="true">${motes}</div>
    <div class="start-intro-center">
      <h1 tabindex="-1" aria-label="${esc(tr("DayShirube へようこそ"))}">
        <span>${esc(tr("ようこそ、"))}</span>
        <svg class="start-signature" viewBox="0 0 402 124" aria-hidden="true" focusable="false">
          ${strokes.map((d, i) => `<path d="${d}" pathLength="1" style="--stroke:${i}"/>`).join("")}
          <circle class="start-nib" r="3" style="offset-path:path('${strokes.at(-1)}');--stroke:${strokes.length - 1}"/>
        </svg>
      </h1>
      <div class="start-intro-actions" style="--start-last-stroke:${strokes.length - 1}">
        ${startButton("welcome", "セットアップを始める", true)}
        <small>${esc(tr("Enter キーでも進めます"))}</small>
        <button type="button" class="btn" data-start-signin>${esc(tr("アカウントを持っている"))}</button>
      </div>
    </div>
    <div class="start-intro-skip">${startButton("today", "スキップ")}</div>
  </section>`;
}

function viewStart() {
  START.focusHeading = false;
  if (!SERVED) return `<h1>${tr("はじめに")}</h1><p class="readonly-note">${tr("経由（http://localhost:8765）で使えます。")}</p>`;
  const launchIntro = startParam() === "intro";
  loadStart();
  if (startSigninStored() && !ACCT.data && !ACCT.error && !ACCT.loading) loadAccount().then(startSigninPaint);
  if (!launchIntro && (!START.data || START.language !== uiLanguage)) return `<section class="panel start-wizard"><h1>${tr("はじめに")}</h1>
    <p role="status">${esc(START.error || tr("確認しています…"))}</p>${START.error ? `<button class="btn" data-start-refresh>${tr("再試行")}</button>` : ""}
    ${startButton("today", "スキップ")}</section>`;
  const page = launchIntro ? "intro" : startPage(), s = startStep(page);
  const previousScreen = document.querySelector("#view [data-start-page]");
  const changingPage = previousScreen?.dataset.startPage !== page;
  START.focusHeading = changingPage ? "new-page" :
    previousScreen.querySelector("h1") === document.activeElement;
  if (changingPage && (START.enter.page !== page || Date.now() - START.enter.at > 300)) {
    const from = previousScreen?.dataset.startPage;
    START.enter = { page, at: Date.now(), dir: START_ORDER.indexOf(from) > START_ORDER.indexOf(page) ? -1 : 1 };
    START.enter.celebrate = page === "complete" && START_PAGES.includes(from) && startMotion();
  }
  if (page === "intro") return startIntro();
  const titles = { account: startSigninTitle(), buy: startBuyPlan() ? "内容を確認して申し込む" : "プランを確かめる", phone: "どこにいても、あなたの秘書と。", welcome: "表示を設定する", complete: "あなたの仕事環境が整いました。", later: "あとから設定" };
  const n = START_PAGES.indexOf(page);
  const previous = n > 0 ? startButton(START_PAGES[n - 1], "戻る") : n === 0 ? startButton("welcome", "戻る") : "";
  const next = startButton("next", "続ける", true, page === "ai" && !startAgents().length && !startWish().ai);
  let body = "", actions = "";
  if (page === "account") {
    body = startSigninBody();
    actions = startSigninActions();
  } else if (page === "welcome") {
    body = `<div class="start-preferences">
      ${START.data.existing || START.data.sync_ready ? `<details class="start-result"><summary>${tr("この PC のデータで続ける・ほかの PC から引き継ぐ")}</summary>
        <p>${tr("そのまま進むと、登録済みの仕事を使えます。")}</p>
        ${START.data.sync_ready ? `<button type="button" class="btn" data-start-pull>${tr("同期先から最新のデータを取り込む")}</button>`
          : `<p>${tr("同期先は未設定です。別の PC から引き継ぐ場合は、新しく登録する前に同期の準備をしてください。")}</p>
            <button class="btn" type="button" data-start-sync-help>${tr("同期の準備をチャットで相談する")}</button>`}</details>` : ""}
      ${startLook()}</div>`;
    actions = startButton(startSigninOn() ? "account" : "intro", "戻る") + startButton("ai", "この見た目で続ける", true);
  } else if (page === "ai") {
    body = `<p>${esc(s.why)}</p>${startSigninOn() ? `<p class="sub">${tr("Claude Code・Codex のログインは、PC ごとに必要です。")}</p>` : ""}${startAiPaths(s)}`;
    actions = previous + startButton("manual", "AI なしで進む") + next;
  } else if (page === "hours" || page === "projects") {
    const help = page === "projects" && startAiSelection().manual
      ? tr("仕事ごとにタスクをまとめます。フォルダを選ばず、名前だけでも始められます。") : s.why;
    body = `<p>${esc(help)}</p>${page === "projects" ? startSigninProjects() : ""}${startForm(page)}`;
    const busy = page === "projects" && START_SIGNIN.busy;
    actions = `${previous}${startButton("defer-" + page, "あとで決める")}<button type="submit" form="start-main-form" class="btn primary" ${busy ? "disabled" : ""}>${busy ? startSpinner() : ""}${tr(busy ? "タスクを受け取っています…" : "保存して続ける")}</button>
      ${page === "projects" && s.done ? next : ""}`;
  } else if (page === "phone") {
    body = startPhoneBody();
    actions = previous + startPhoneActions();
  } else if (page === "buy") {
    body = startBuyBody();
    actions = startBuyActions();
  } else if (page === "complete") {
    body = startSummary() + startFirstDay() + startDayFlow();
    if (SERVED && !EDIT && !isPlanDraft(D.daily?.[startHandoff().first_day])) {
      body += `<small class="sub">${tr("タスクや時間割を編集するときは、「今日」の上部にあるペンで編集モードをオンにできます。")}</small>`;
    }
    actions = `${startButton("later", "あとから設定")}${startButton("today", "今日を開く", true)}${startAiSelection().manual ? "" : startButton("chat", "チャットを開く", false, startSelection().missing)}`;
  } else if (page === "later") {
    body = startOptional();
    actions = startButton(startNext(), "戻る");
  } else {
    body = `<p role="status">${tr("確認しています…")}</p>`;
  }
  const animate = START.enter.page === page && (page !== "complete" || START.enter.celebrate);
  const entering = animate ? startSince(START.enter.at, 1600) : -1;
  const enter = entering < 0 ? "" : ` start-enter${START.enter.dir < 0 ? " back" : ""}" style="--start-elapsed:${entering}ms`;
  const hero = page === "complete" ? startDoneMark() : "";
  return `<section class="panel start-wizard${enter}" data-start-page="${page}">
    <header>${page === "account" ? "" : startProgress(page)}
      ${startButton("today", ["complete", "later"].includes(page) ? "閉じる" : "中断して今日へ")}</header>
    ${hero}<h1 tabindex="-1">${esc(s?.title || tr(titles[page]))}</h1>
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
  startPhoneMount(name);
  if (name !== "start" || !document.querySelector("[data-start-look]")) START.look = null;
  if (name !== "start") return;
  startPreviewPaint();
  if (START.offerRequest && document.querySelector("#view [data-start-offer]")) {
    if (START.offerRequest === startHandoff().request) startRequestPlan();
    START.offerRequest = "";
  }
  if (!START.focusHeading) return;
  if (START.focusHeading === "new-page") window.scrollTo(0, 0);
  START.focusHeading = false;
  document.querySelector("#view [data-start-page] h1")?.focus({ preventScroll: true });
}

function startOptional() {
  const row = (s, si) => `<li class="start-row ${s.done ? "done" : ""}"><span class="start-row-mark">${s.done ? I.check : ""}</span>
    <div class="start-row-t"><b>${esc(s.title)}</b><small>${esc(s.why)}</small></div><div class="start-acts">${s.actions.map((a, i) =>
      a.kind === "copy" ? copyBtn(a.text, tr("コマンドをコピーしました"), a.label)
        : a.kind === "chat" && (!startIsDone("ai") || startAiSelection().manual) ? ""
          : `<button type="button" class="btn sm" data-start-act="${si}:${i}">${esc(a.label)}</button>`).join("")}</div></li>`;
  return `<ul class="start-rows">${START.data.steps.map((s, i) => s.optional ? row(s, i) : "").join("")}</ul>
    <div class="start-acts"><a class="btn sm" href="#/settings?tab=integrations">${tr("カレンダー連携")}</a>
      <a class="btn sm" href="#/settings?tab=remote">${tr("スマホ")}</a>
      <a class="btn sm" href="#/settings?tab=general">${tr("週の区切り")}</a></div>${startForm("later")}`;
}

function startBanner() {
  if (!SERVED) return "";
  loadStart();
  if (startIsDone("hours") && startIsDone("projects")) return startTodayTasks() + startFirstSteps();
  if (localStorage.getItem("focus-start-hide") === "1") return "";
  if (!START.data) return "";
  return `<div class="readonly-note start-banner" style="background:var(--accent-soft)">${I.flag}<span><b>${tr("初めての設定")}</b> ·
    ${tr("次は「{title}」。", { title: esc(startStep(startNext()).title) })}</span><span class="memo-spacer"></span>
    <a class="btn sm primary" href="#/start">${tr("はじめにを開く")}</a>${closeBtn('data-start-hide')}</div>`;
}
// 初回の設定を途中で閉じた人向け。ホーム（チャット）の空の画面から「はじめに」へ戻れるようにする
function startHint() {
  if (!SERVED) return "";
  loadStart();
  const ready = START.data && START.language === uiLanguage;
  const setup = ready && !(startIsDone("hours") && startIsDone("projects"));
  const html = !ready ? "" : !setup ? startFirstSteps()
    : localStorage.getItem("focus-start-hide") === "1" ? "" : `<a class="btn sm primary" href="#/start">${tr("初めての設定を続ける")}</a>`;
  return `<span data-start-hint>${html}</span>`;
}

// Suggest actions that work with the selected setup.
function startDayFlow() {
  const rows = startAiSelection().manual ? [
    ["朝", "今日のゴール", "今日終えることを決める"],
    ["日中", "タスク", "次の一手と期限を記録する"],
    ["会議のあと", "メモ帳", "決まったこととやることに分けて残す"],
    ["終わり", "明日の準備", "残ったタスクを見直す"],
  ] : [["朝", "チャットで「おはよう」", "今日の時間割とゴールを確かめる"], ["日中", "「今日」の画面", "今の枠を見ながら作業。思いつきはメモ帳へ"],
    ["会議のあと", "「議事録にして」", "決まったこととやることに分けて残す"], ["終わり", "「お疲れ」", "振り返って、明日の時間割まで作る"]];
  const sun = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/></svg>';
  const icons = [sun, I.board, I.note, I.moon];
  return `<ol class="start-flow">${rows.map(([when, what, why], i) => `<li style="--i:${i}"><span class="start-flow-icon" aria-hidden="true">${icons[i] || ""}</span>
    <small>${tr(when)}</small><b>${tr(what)}</b><span class="sub">${tr(why)}</span></li>`).join("")}</ol>`;
}

// Light travels along two fans of curves to the seal. Keep the geometry stable
// between renders and let the browser resume every animation at --start-elapsed.
function startDoneMark() {
  const ribbons = [-1, 1].map((side) => {
    const strands = Array.from({ length: 9 }, (_, i) => {
      const y = (i - 4) * side;
      const d = `M0 ${50 + y * 5} C100 ${50 - side * 69 + y * 6} 153 ${50 + side * 69 - y * 11} 288 50`;
      return `<path d="${d}" opacity="${i === 4 ? .8 : .22}"/>${i === 4 ? `<path d="${d}" class="start-comet" pathLength="1"/>` : ""}`;
    }).join("");
    return `<svg class="start-ribbon" viewBox="0 0 288 100" preserveAspectRatio="none">${strands}</svg>`;
  }).join("");
  const sparks = [[12, 43], [19, 75], [24, 23], [30, 58], [36, 34], [39, 78],
    [60, 22], [64, 68], [71, 43], [77, 76], [82, 32], [88, 58]];
  return `<div class="start-done-mark" aria-hidden="true">
    ${ribbons}
    ${sparks.map(([x, y], i) => `<i style="left:${x}%;top:${y}%;--d:${620 + Math.abs(x - 50) * 11}ms;--size:${[4, 2, 11, 3, 7][i % 5]}px"></i>`).join("")}
    <span class="start-seal"><svg viewBox="0 0 64 64">
      <circle cx="32" cy="32" r="30" pathLength="1"/>
      <path d="M18 33l9 9 19-21" pathLength="1"/>
    </svg></span>
  </div>`;
}

// Theme switch in setup: the new look spreads in a circle from the pressed button.
function startThemeReveal(apply) {
  const root = document.documentElement;
  let { x, y, at } = START.point || {};
  if (!at || Date.now() - at > 1500) {
    const box = document.activeElement?.getBoundingClientRect?.();
    x = box ? box.left + box.width / 2 : innerWidth / 2;
    y = box ? box.top + box.height / 2 : innerHeight / 2;
  }
  START.point = null;
  root.style.setProperty("--start-vt-x", `${x}px`);
  root.style.setProperty("--start-vt-y", `${y}px`);
  root.style.setProperty("--start-vt-r", `${Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))}px`);
  root.classList.add("start-theme-vt");
  startScreenTransition(apply).finished.finally(() => root.classList.remove("start-theme-vt"));
}

// 設定のあとの「はじめの一歩」。チャットの空の画面と「今日」に出す。全部済むか閉じると出さない
const startFirstHidden = () => localStorage.getItem("focus-first-steps-hide") === "1";
function startFirstSteps() {
  const steps = START.data?.first_steps || [];
  const items = startAiSelection().manual ? steps.flatMap((step) => {
    if (step.id === "task") return [{ ...step, why: tr("次の一手と期限を記録する"), action: { kind: "task" } }];
    if (step.id === "memo") return [{ ...step, why: tr("決まったこととやることに分けて残す") }];
    return [];
  }) : steps;
  if (!items.length || startFirstHidden() || items.every((x) => x.done)) return "";
  const done = items.filter((x) => x.done).length;
  return `<section class="start-first" aria-label="${tr("はじめの一歩")}">
    <header><b>${tr("はじめの一歩")}</b><small class="sub">${done} / ${items.length}</small><span class="memo-spacer"></span>
      ${closeBtn('data-first-hide')}</header>
    <ul>${items.map((x) => `<li class="${x.done ? "done" : ""}"><span class="start-row-mark">${x.done ? I.check : ""}</span>
      <div><b>${esc(x.title)}</b><small class="sub">${esc(x.why)}</small></div>
      ${x.done ? "" : x.action.kind === "task" ? `<button type="button" class="btn sm" data-first-task>${tr("タスクを追加")}</button>`
        : x.action.kind === "route" ? `<a class="btn sm" href="#/${esc(x.action.route)}">${esc(x.action.label)}</a>`
        : `<button type="button" class="btn sm" data-first-chat="${esc(x.action.text)}">${esc(x.action.label)}</button>`}</li>`).join("")}</ul>
  </section>`;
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
  const kind = { hours: "basics", projects: "projects", later: "person" }[page];
  const draft = START.draft?.kind === kind ? START.draft : null;
  const saved = startStep(page)?.actions.find((a) => a.form === kind)?.values || {};
  const v = draft || (kind === "basics" ? startCarriedHours(saved) : saved);
  const mark = (key) => kind === "basics" ? startCarried(key, startCarriedSame(key, v)) : "";
  const field = (label, name, { required = false, max = 40, placeholder = "" } = {}) => `<label class="ds-field"><span>${tr(label)} ${name === "name" ? mark(name) : ""}</span>
    <input type="text" name="${name}" value="${esc(v[name] || "")}" maxlength="${max}" ${required ? "required" : ""} placeholder="${esc(tr(placeholder))}"></label>`;
  let fields;
  if (kind === "basics") {
    fields = `${field("名前", "name", { required: true, placeholder: "例: 田中" })}
      <div class="start-hours-pair"><fieldset><legend>${tr("勤務時間")} ${mark("work_start")}</legend><div class="set-work-hours">${settingsTimeRange("work", v.work_start, v.work_end)}</div></fieldset>
      <fieldset><legend>${tr("昼休み")} ${mark("lunch_start")} <label class="start-no-lunch"><input type="checkbox" name="no_lunch" ${v.no_lunch ? "checked" : ""}> ${tr("休憩の時間は未定")}</label></legend>
        <div class="set-work-hours" data-lunch ${v.no_lunch ? "hidden" : ""}>${settingsTimeRange("lunch", v.lunch_start || "12:00", v.lunch_end || "13:00")}</div></fieldset></div>
      ${startDay(v)}
      ${startFocus(v)}
      <details ${v.officeOpen ? "open" : ""}><summary>${tr("出社日")}</summary>
        <div class="set-days">${SET_WD.map(([k, n], i) => `<label><input type="checkbox" name="office_days" value="${k}" ${(v.office_days || D.profile?.office_days || []).includes(k) ? "checked" : ""}>${uiLanguage === "ja" ? n : uiWeekday(new Date(2024, 0, i + 1))}</label>`).join("")}</div></details>
      <details data-start-meetings ${START.meetingOpen || v.meetings?.length ? "open" : ""}>
        <summary>${tr("固定の会議を追加")}</summary>
        ${(v.meetings?.length ? v.meetings : [{}]).map(startMeetingRow).join("")}
        <button class="btn sm" type="button" data-start-row>${tr("会議を足す")}</button>
        <small class="sub">${tr("会議がなければ空のままにできます。")}</small>
      </details>
      ${startRoutineFields(v)}`;
  } else if (kind === "projects") {
    fields = startProjectFields(v);
  } else {
    fields = `<h2>${tr("メンバー")}</h2>${(startStep("projects").people || []).map((p) => `<span class="start-chip">${esc(p)}</span>`).join(" ")}
      ${field("名前", "name", { required: true, placeholder: "例: 田中さん" })}${field("関係（任意）", "relation")}
      <button class="btn" type="submit">${tr("メンバーを足す")}</button>`;
  }
  return `<form id="start-main-form" class="start-form set-form" data-start-form="${kind}">${fields}</form>`;
}
// Focus time as a segmented control; a value typed in Settings stays as its own option.
function startFocus(v) {
  const cur = v.focus_time ?? D.profile?.preferences?.focus_time ?? "";
  const label = tr("集中したい時間帯");
  return `<div class="start-look-row start-focus"><span><b>${label} ${startCarried("focus_time", startCarriedSame("focus_time", { focus_time: cur }))}</b><small>${tr("優先度の高い仕事をこの時間に寄せます。")}</small></span>
    <input type="hidden" name="focus_time" value="${esc(cur)}">
    ${segBar("data-start-focus", [...new Set(["", "午前", "午後", cur])].map((k) => [k, esc(tr(k || "決めていない"))]), cur, { label })}</div>`;
}
function startReadForm(form) {
  if (form.dataset.startForm === "projects") return startReadProjects(form);
  const fd = new FormData(form);
  const req = { kind: form.dataset.startForm };
  for (const name of ["name", "goal", "relation", "work_start", "work_end", "lunch_start", "lunch_end"]) {
    if (fd.has(name)) req[name] = fd.get(name);
  }
  if (req.kind === "basics") {
    startReadRoutine(form, req);
    req.no_lunch = fd.has("no_lunch");
    if (req.no_lunch) req.lunch_start = req.lunch_end = "";
    form.querySelector("[data-lunch]").hidden = req.no_lunch;
    req.focus_time = fd.get("focus_time");
    req.office_days = fd.getAll("office_days");
    req.officeOpen = form.querySelector("[name=office_days]").closest("details").open;
    req.meetings = [...form.querySelectorAll(".start-meet")].map((row) =>
      Object.fromEntries(["freq", "start", "end", "title"].map((name) => [name, row.querySelector(`[name=${name}]`).value])));
  }
  return req;
}
function startRemember(form) {
  START.draft = startReadForm(form);
  if (START.draft.kind === "projects") form.querySelector("[data-project-summary]").innerHTML = startProjectSummary(START.draft);
  if (START.draft.kind === "basics") startCarriedPaint(form, START.draft);
  if (START.draft.kind === "basics") startDayPaint(form.querySelector("[data-start-day]"), START.draft);
}

// Live picture of the working day under the hours form.
const startMinutes = (t) => /^\d{1,2}:\d{2}$/.test(t || "") ? Number(t.slice(0, -3)) * 60 + Number(t.slice(-2)) : null;
function startDayModel(v) {
  const ws = startMinutes(v.work_start), we = startMinutes(v.work_end);
  if (ws == null || we == null || we <= ws) return null;
  const ls = startMinutes(v.no_lunch ? "" : v.lunch_start), le = startMinutes(v.lunch_end);
  if (ls != null && le != null && ls >= le) return null;
  const lunch = ls != null && le != null && Math.min(le, we) > Math.max(ls, ws) ? [Math.max(ls, ws), Math.min(le, we)] : null;
  const meetings = (v.meetings || []).map((m) => [startMinutes(m.start), startMinutes(m.end)]).filter(([a, b]) => a != null && b != null && b > a);
  const from = Math.min(6 * 60, Math.floor(ws / 180) * 180), to = Math.max(21 * 60, Math.ceil(we / 180) * 180);
  return { from, to, work: [ws, we], lunch, meetings, minutes: we - ws - (lunch ? lunch[1] - lunch[0] : 0) };
}
function startDuration(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h && m ? tr("{h}時間{m}分", { h, m }) : h ? tr("{h}時間", { h }) : tr("{m}分", { m });
}
function startDayParts(m) {
  const span = m.to - m.from;
  const pos = ([a, b]) => `left:${((a - m.from) / span * 100).toFixed(2)}%;width:${((b - a) / span * 100).toFixed(2)}%`;
  const ticks = [];
  for (let t = Math.ceil(m.from / 180) * 180; t <= m.to; t += 180) ticks.push(`<span style="left:${((t - m.from) / span * 100).toFixed(2)}%">${t / 60}</span>`);
  return { work: pos(m.work), lunch: m.lunch ? pos(m.lunch) : "", meets: m.meetings.map((x) => `<i style="${pos(x)}"></i>`).join(""),
    ticks: ticks.join(""), sum: tr("実働 {time}", { time: startDuration(m.minutes) }) };
}
function startDay(v) {
  const m = startDayModel(v), p = m ? startDayParts(m) : { work: "width:0", lunch: "", meets: "", ticks: "", sum: tr("終了時刻は開始時刻より後にしてください。") };
  return `<div class="start-day${m ? "" : " empty"}" data-start-day>
    <div class="start-day-bar" aria-hidden="true"><span class="start-day-work" style="${p.work}"></span>
      <span class="start-day-lunch" style="${p.lunch}" ${p.lunch ? "" : "hidden"}></span><span class="start-day-meets">${p.meets}</span></div>
    <div class="start-day-ticks" aria-hidden="true">${p.ticks}</div>
    <p class="start-day-sum" tabindex="-1" aria-live="polite">${esc(p.sum)}</p>
  </div>`;
}
function startDayPaint(box, v) {
  if (!box) return;
  const m = startDayModel(v);
  box.classList.toggle("empty", !m);
  if (!m) {
    box.querySelector(".start-day-sum").textContent = tr("終了時刻は開始時刻より後にしてください。");
    return;
  }
  const p = startDayParts(m), lunch = box.querySelector(".start-day-lunch");
  box.querySelector(".start-day-work").style.cssText = p.work;
  lunch.hidden = !p.lunch;
  if (p.lunch) lunch.style.cssText = p.lunch;
  box.querySelector(".start-day-meets").innerHTML = p.meets;
  box.querySelector(".start-day-ticks").innerHTML = p.ticks;
  const sum = box.querySelector(".start-day-sum");
  if (sum.textContent !== p.sum) sum.textContent = p.sum;
}

function startGo(target, discard = false) {
  if (START.saving) return;
  if (START.look && document.querySelector("[data-start-look]") && target === "ai") return startSaveLook();
  if (target === "manual") { finishStartAi(true); target = "next"; }
  else if (target === "next" && document.querySelector('#view [data-start-page="ai"]') && !finishStartAi()) return;
  if (target.startsWith("defer-") && (discard || !START.draft))
    return startSubmit(document.querySelector("[data-start-form]"), "", { kind: target });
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
  if (dest === "today") {
    state.day = null;
    state.tlExtra = 0;
    location.hash = "#/today";
    return;
  }
  if (dest === "chat") {
    startOpenChat();
    return;
  }
  if (document.querySelector("#view > .start-intro") && startMotion()) {
    const root = document.documentElement;
    root.classList.add("start-from-intro");
    setTimeout(() => root.classList.remove("start-from-intro"), 1200);
  }
  if (!["account", "welcome"].includes(dest)) localStorage.setItem(startKey(), "1");
  else if (!startOpened()) localStorage.setItem(startKey(), "appearance");
  const hash = "#/start?step=" + dest;
  if (location.hash === hash) render(false);
  else location.hash = hash;
}

async function startOpenChat() {
  const ready = await chatWhenReady();
  const agent = startAgents()[0];
  const usable = ready && CH.agents?.some((a) => a.id === agent && a.ok);
  if (!usable) {
    if (route() === "start") {
      startGo("ai");
      toast(tr("選んだ AI の接続を確認してください。"), "err");
    }
    return;
  }
  if (route() !== "start" || !(await chatPanelCanSwitch())) return;
  const { project, task, place, missing } = startSelection();
  if (missing) return startGo("projects");
  const draftSlot = `start:${D.root}:${startHandoff().request || ""}`;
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
  const pane = chatPane({ agent, draftSlot, proj: project?.id || "", place, task: task?.id || null });
  chatUnstash(pane);
  pane.draft ||= startPrompt(project, task);
  chatStash(pane);
  CH.panes[index] = pane;
  CH.ap = index;
  chatSavePanes();
  location.hash = "#/chat";
  render(false);
  chatTa(index)?.focus();
}

async function startSubmit(form, requested = "", override = null) {
  if (START.saving || START_SIGNIN.busy) return;
  const req = override || startReadForm(form);
  if (req.kind === "basics" && !startDayModel(req)) {
    const day = form.querySelector("[data-start-day]");
    startDayPaint(day, req);
    day.querySelector(".start-day-sum").focus();
    return;
  }
  if (!override) START.draft = req;
  if (req.kind === "projects" && startSigninChosen().length) {
    await startSigninReceive();
    if (Object.keys(START_SIGNIN.failed).length || route() !== "start") return;   // each row says why; pressing again retries
  }
  if (req.kind === "projects" && startSigninCovers() && !req.groups.some(startGroupFilled)) return startGo(requested || "next", true);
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
    if (req.kind === "projects") START.offerRequest = req.request;
    START.draft = null;
    START.pending = "";
    START.saving = false;
    if (req.kind === "pull") {
      START.look = null;
      LOOK_LOCAL = null;
      toast(tr("最新のデータを確認しました"), "ok");
    }
    apply(j.data, false);
    if (route() !== "start") return;
    const target = requested.startsWith("defer-") ? "next" : requested || (req.kind === "person" ? "" : "next");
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
  if (a.kind === "autostart" || a.kind === "autostart-off") {
    START.saving = true;
    try {
      const j = await api("/api/start", { kind: a.kind });
      START.data = j.start;
      toast(tr(a.kind === "autostart" ? "ログイン時に自動で起動するようにしました" : "自動起動を解除しました"), "ok");
    } catch (e) { toast(tr("保存できませんでした: {msg}", { msg: e.message }), "err"); }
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
  if (el.closest("[data-start-pull]")) return startSubmit(null, "welcome", { kind: "pull" });
  if (el.closest("[data-start-sync-help]")) {
    chatOpenDraft(tr("別の PC の DayShirube データを引き継ぎたい。同期の状況と必要な準備を確認して、変更する前に教えて。"), { proj: "", place: "" });
    return;
  }
  const go = el.closest("[data-start-go], [data-start-jump]");
  if (go) { startGo(go.dataset.startGo || go.dataset.startJump); return; }
  const choice = el.closest("[data-start-choice]");
  if (choice) {
    if (choice.dataset.startChoice === "save") document.querySelector("[data-start-form]")?.requestSubmit();
    else if (choice.dataset.startChoice === "discard") startGo(START.pending, true);
    else { START.pending = ""; render(false); }
    return;
  }
  const act = el.closest("[data-start-act]");
  if (act) { startAct(act.dataset.startAct); return; }
  if (el.closest("[data-start-refresh]")) { loadStart(true); return; }
  if (el.closest("[data-first-task]")) { addTask(); return; }
  const firstChat = el.closest("[data-first-chat]");
  if (firstChat) { chatOpenDraft(firstChat.dataset.firstChat); return; }
  if (el.closest("[data-first-hide]")) { localStorage.setItem("focus-first-steps-hide", "1"); paintStart(); return; }
  if (el.closest("[data-start-hide]")) { localStorage.setItem("focus-start-hide", "1"); render(false); return; }
  const form = el.closest("[data-start-form]");
  if (!form || START.saving) return;
  const focus = el.closest("[data-start-focus]");
  if (focus) {
    const box = focus.closest(".start-focus");
    box.querySelector("[name=focus_time]").value = focus.dataset.startFocus;
    box.querySelectorAll("[data-start-focus]").forEach((b) => {
      b.classList.toggle("on", b === focus);
      b.setAttribute("aria-pressed", b === focus);
    });
    startRemember(form);
  }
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
  if (el.closest("[data-start-meetings] summary")) START.meetingOpen = !el.closest("details").open;
});
document.addEventListener("pointerdown", (e) => {
  if (route() === "start") START.point = { x: e.clientX, y: e.clientY, at: Date.now() };
}, true);
window.addEventListener("hashchange", (e) => {
  const oldHash = new URL(e.oldURL).hash;
  if (START.draft && /^#\/?start(?:\?|$)/.test(oldHash)) {
    START.pending = new URL(e.newURL).hash || "#";
    history.replaceState(history.state, "", oldHash);
    render(false);
    return;
  }
});
window.addEventListener("beforeunload", (e) => {
  if (START.draft && route() === "start") e.preventDefault();
});
