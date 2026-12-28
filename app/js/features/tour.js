/* DayShirube — screen tours. The first visit to a screen explains what can be done there:
 * an intro card, then a spotlight that moves between the parts of the screen with a speech bubble.
 * The first tour of all also walks through the parts shared by every screen (sidebar, search, …). */
"use strict";

// Steps: [selector, title, text, text when the target sits in an edge bar that appears on hover].
// Steps whose target is missing or hidden are skipped.
const TOUR_SCREENS = {
  app: { title: "DayShirube の歩き方", lead: "どの画面でも使う場所を、ひととおり案内します。", steps: [
    ["#nav", "画面の切り替え", "仕事の画面はここに並びます。数字キー 1〜0 でも切り替えられます。",
      "画面の左端にマウスを寄せると、このメニューが出ます。数字キー 1〜0 でも切り替えられます。"],
    [".topbar .search", "まとめて探す", "タスク・会話・メモ・資料を言葉で探せます。/ キーでここへ移れます。",
      "画面の上端にマウスを寄せると、このバーが出ます。タスク・会話・メモ・資料を言葉で探せます（/ キーでも）。"],
    ["#notifyBtn", "お知らせ", "会議・期限・AI の許可待ちがここに届きます。"],
    ["#packAiBtn", "AI に相談", "どの画面からも、その画面を話題にして AI と話せます。"],
    ["#keysBtn", "困ったら", "ショートカットの一覧です。ここから、画面の説明をいつでも見直せます。"],
    ["#settingsBtn", "設定", "見た目・通知・AI の接続・スマホはここから整えます。"],
    ["#updated .mode", "編集モード", "オンにすると、画面の上でタスクを直したり動かしたりできます。"],
  ] },
  chat: { title: "チャット", lead: "AI 秘書と話して、計画・タスク・議事録を任せる場所です。", steps: [
    [".chat-box", "頼みごとを書く", "朝は「おはよう」で今日の計画、終わりは「お疲れ」で振り返り。画像やファイルも添えられます。"],
    ["[data-chat-new]", "新しい会話", "話題ごとに会話を分けると、AI が迷いません。"],
    [".chat-side-list", "これまでの会話", "続きから再開できます。並べて同時に進めることもできます。"],
  ] },
  today: { title: "今日", lead: "今日の時間割と、今やることを1枚で見る画面です。", steps: [
    [".today-view-switch", "勤務と自分時間", "勤務の時間割と、始業前・終業後の自分時間を切り替えます。"],
    ["[data-next-step]", "迷ったらここ", "終わっていないタスクと予定から、今手を付けるものを1つ選びます。"],
    ["#view .stats", "期限の状況", "期限超過・今日・5営業日以内・進行中の数です。押すとそのタスクを開きます。"],
    [".tl-panel", "時間割", "ドラッグで動かし、空きを押すと予定を足せます。朝のチャットで AI が組み立てます。"],
  ] },
  calendar: { title: "カレンダー", lead: "週・月・長期で、会議と期限の流れを見ます。", steps: [
    ["#view [data-seg-main]", "表示を切り替え", "週・月・長期を選べます。"],
    ["#view .week", "1週間の時間割", "日ごとの会議と作業枠です。タスクを日付へドラッグして置けます。"],
    ["#view .cap-panel", "負荷", "期限と見積から、詰め込みすぎの日を知らせます。"],
    ["[data-ics-manage]", "ほかのカレンダー", "ICS で購読すると、会社や家族の予定も並びます。"],
  ] },
  board: { title: "ボード", lead: "タスクを状態ごとに並べて、仕事の流れを見る画面です。", steps: [
    ["#view .board", "4つの列", "次にやる・進行中・待ち・実績の4列です。選んだ仕事と期限が近い仕事は「次にやる」、ほかの未着手は下の「バックログ」にあります。"],
    ['#view [data-col="waiting"]', "待ち", "人の返事を待つタスクはここへ。催促の時期をお知らせします。"],
    ["#view [data-seg-main]", "カテゴリ別", "大枠ごとの並びにも切り替えられます。"],
    ["#addBtn", "タスクを足す", "n キーでも足せます。チャットで頼んでも構いません。"],
  ] },
  people: { title: "メンバー", lead: "一緒に働く人と、その人に関わるタスクをまとめます。チャットで「田中さんをメンバーに追加して」と頼めます。", steps: [
    ["#view .ppl-tools", "並べ替え", "最近やり取りした順などで並べ替えます。"],
  ] },
  memo: { title: "メモ帳", lead: "会議中のメモも思いつきも、まずここに書きます。", steps: [
    ["#view .memo-actions", "新しいメモ", "書いたらチャットで「メモ整理して」。タスクや議事録に整えます。"],
    ["#view .memo-tpls", "テンプレート", "会議メモなどの型から書き始められます。"],
    ["#view .memo-body", "見たまま編集", "「/」で表や見出しを入れられます。文字を選ぶとコメントも付けられます。"],
    ["#view .memo-list", "メモの一覧", "書いたメモが並びます。ページの下にページを作ることもできます。"],
  ] },
  minutes: { title: "議事録", lead: "メモから整えた議事録が並びます。決まったことと、やることを見返せます。", steps: [
    ["#view [data-seg-main]", "メモと議事録", "書くのはメモ、整えた結果は議事録。上で切り替えます。"],
  ] },
  retro: { title: "ふりかえり", lead: "計画どおりに進んだか、時間をどう使ったかを見る画面です。", steps: [
    ["#view .ph-grid", "計画の健康状態", "前夜に計画を作れた日や、期限超過の数。習慣づくりの目安です。"],
    ["#view .stats", "時間の使い方", "集中作業・会議・完了の数と、見積の精度です。"],
    ["#view .wk-panel", "週報", "週の締めにチャットで「週報」と頼むと、KPT で振り返れます。"],
  ] },
  docs: { title: "資料", lead: "登録したフォルダの資料を読んで、直して、書き出す画面です。", steps: [
    ["#view .docs-library-nav", "資料庫", "フォルダごとに切り替えます。"],
    ["[data-docs-add]", "フォルダを足す", "仕事のフォルダを登録すると、AI もその資料を読めます。"],
    ["#view .docs-library-panel", "中身", "Markdown を開くと、HTML・PDF・Word に書き出せます。"],
  ] },
  launcher: { title: "ランチャー", lead: "よく使うアプリやサイトを、ボタン1つで開きます。", steps: [
    ["#view .lh-now", "いま", "会議の前は会議のアプリ、作業中はそのタスクの資料が先頭に出ます。"],
    ["[data-launch-add]", "追加", "アプリ・サイト・フォルダを登録できます。"],
  ] },
  pc: { title: "PC", lead: "PC の重さと、入っているアプリを見る画面です。", steps: [
    ["#view [data-pc-watch]", "見張る", "重くなったときに、原因のアプリを30秒見張って探します。"],
  ] },
  claude: { title: "AI エージェント", lead: "AI ごとの使った量と、スキル・ルールを見る画面です。", steps: [
    ["#view [data-seg-main]", "スキルとルール", "AI の手順（スキル）と共通のルールも、ここで見られます。"],
    ["#view .stats", "使った量", "今日・今週・30日間の量と、動いている会話の数です。"],
  ] },
  bots: { title: "AI bot", lead: "決まった時刻に、AI に仕事を頼む画面です。", steps: [
    ["#botList", "bot の一覧", "会議の準備・週報の下書きなどを選んで、オンにします。"],
    ['[data-bot-page="inbox"]', "確認待ち", "bot が仕上げたものは、ここで確かめてから使います。"],
    ['[data-bot-page="new"]', "bot を作る", "時刻と頼みごとを決めて、自分の bot を作れます。"],
  ] },
  packs: { title: "パック", lead: "機能のまとまりを入れて、DayShirube を自分用に育てます。", steps: [
    ["#view .pk-tabs", "見つける・入れたもの", "入れたパックの管理や、自分で作るのもここからです。"],
    ["#view .pk-chips", "種類で絞る", "仕事・暮らし・学びなどから探せます。"],
    ["#view .pk-search", "検索", "名前や目的で探せます。"],
  ] },
  settings: { title: "設定", lead: "見た目・通知・AI の接続・スマホをここで整えます。", steps: [
    ["#view .set-nav", "項目", "左で項目を選びます。プロフィールは変えるとすぐ保存されます。"],
    ['[data-set-tab="ai"]', "AI", "AI の接続と、使うモデルを選びます。"],
    ['[data-set-tab="remote"]', "スマホ", "スマホから同じデータを見られるようにします。"],
  ] },
};
// Screens shown under one sidebar item share a tour.
const TOUR_ALIAS = { week: "calendar", long: "calendar" };

const TOUR = { steps: [], i: 0, el: null, raf: 0, last: "", back: null, movingUntil: 0, route: "" };
// On a PC with a mouse, the sidebar and the top bar stay hidden until the pointer reaches the screen edge.
const tourEdgeLayout = () => matchMedia("(min-width: 861px) and (hover: hover)").matches;
const tourMotion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
const tourKey = (r) => TOUR_ALIAS[r] || r;
function tourSeen() {
  try { return new Set(JSON.parse(localStorage.getItem("focus-tour-seen") || "[]")); } catch { return new Set(); }
}
function tourMarkSeen(ids) {
  const seen = tourSeen();
  ids.forEach((id) => seen.add(id));
  try { localStorage.setItem("focus-tour-seen", JSON.stringify([...seen])); } catch { /* still works without storage */ }
}
function tourTarget(selector) {
  if (!selector) return null;
  const el = document.querySelector(selector);
  if (!el || !el.getClientRects().length) return null;
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4 ? el : null;
}
// The part of the target that can be seen: containers that scroll or clip their content cut it off.
function tourRect(el) {
  const r = el.getBoundingClientRect();
  let { left, top, right, bottom } = r;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const st = getComputedStyle(p);
    if (st.overflowX === "visible" && st.overflowY === "visible") continue;
    const c = p.getBoundingClientRect();
    left = Math.max(left, c.left); top = Math.max(top, c.top);
    right = Math.min(right, c.right); bottom = Math.min(bottom, c.bottom);
  }
  return { left, top, right, bottom };
}
// Round and pill-shaped targets get a frame of the same shape; others a softly rounded one.
function tourRadius(target, box, pad) {
  const raw = getComputedStyle(target).borderTopLeftRadius, r = target.getBoundingClientRect();
  const value = raw.endsWith("%") ? (parseFloat(raw) / 100) * Math.min(r.width, r.height) : parseFloat(raw) || 8;
  return value >= Math.min(r.width, r.height) / 2 - 1 ? Math.min(box.width, box.height) / 2 : Math.min(18, value + pad);
}
// The sidebar icon of the screen, drawn line by line on the intro card.
function tourIcon(id) {
  const nav = id === "app" ? null : document.querySelector(`#nav a[data-route="${CSS.escape(NAV_ALIAS[id] || id)}"] svg`);
  return (nav ? nav.outerHTML : I.spark).replace(/<(path|rect|circle)\b/g, '<$1 pathLength="1"');
}

// Builds the steps of one or more tours: an intro card, then the targets found on the screen.
function tourBuild(ids) {
  return ids.flatMap((id) => {
    const t = TOUR_SCREENS[id];
    if (!t) return [];
    const found = t.steps.filter(([sel]) => tourTarget(sel));
    return [{ tour: id, intro: true, title: t.title, text: t.lead, count: found.length },
      ...found.map(([at, title, text, edgeText], n) => ({ tour: id, at, title, n: n + 1, count: found.length,
        text: edgeText && tourEdgeLayout() && tourTarget(at)?.closest(".edge-bar") ? edgeText : text }))];
  });
}

function tourOpen(ids, { auto = false } = {}) {
  if (TOUR.el) tourClose(false);
  const steps = tourBuild(ids);
  if (!steps.length) return false;
  tourMarkSeen([...new Set(steps.map((s) => s.tour))]);
  TOUR.steps = steps;
  TOUR.i = 0;
  TOUR.auto = auto;
  TOUR.route = route();
  TOUR.back = document.activeElement;
  const el = document.createElement("div");
  el.className = "tour";
  el.innerHTML = `<div class="tour-hole" aria-hidden="true"></div>
    <section class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tourTitle" aria-describedby="tourText"></section>`;
  document.body.append(el);
  TOUR.el = el;
  requestAnimationFrame(() => el.classList.add("on"));
  tourShow();
  tourLoop();
  return true;
}

function tourClose(restore = true) {
  const el = TOUR.el;
  if (!el) return;
  cancelAnimationFrame(TOUR.raf);
  TOUR.el = null;
  document.querySelectorAll(".edge-bar.tour-edge").forEach((bar) => bar.classList.remove("tour-edge"));
  el.classList.remove("on");
  el.classList.add("off");
  setTimeout(() => el.remove(), tourMotion() ? 260 : 0);
  if (restore && TOUR.back?.isConnected) TOUR.back.focus({ preventScroll: true });
}

function tourShow() {
  const s = TOUR.steps[TOUR.i], card = TOUR.el.querySelector(".tour-card");
  const sameTour = TOUR.steps.filter((x) => x.tour === s.tour);
  const lastOfTour = sameTour.at(-1) === s, last = TOUR.i === TOUR.steps.length - 1;
  const nextTour = !last && lastOfTour ? TOUR_SCREENS[TOUR.steps[TOUR.i + 1].tour]?.title : "";
  const nextLabel = s.intro && s.count ? tr("案内を見る") : last ? tr("はじめる") : nextTour ? tr("「{name}」の説明へ", { name: tr(nextTour) }) : tr("次へ");
  const dots = sameTour.filter((x) => !x.intro).map((x) => `<i class="${x === s ? "on" : ""}"></i>`).join("");
  const kicker = s.tour === "app" ? tr("はじめての案内") : tr("この画面でできること");
  card.className = `tour-card${s.intro ? " intro" : ""}`;
  card.innerHTML = `${s.intro ? `<div class="tour-icon" aria-hidden="true">${tourIcon(s.tour)}</div>` : ""}
    <div class="tour-kicker"><span>${esc(kicker)}</span>${s.intro ? "" : `<small>${s.n} / ${s.count}</small>`}</div>
    <h2 id="tourTitle">${esc(tr(s.title))}</h2>
    <p id="tourText">${esc(tr(s.text))}</p>
    <div class="tour-foot">
      ${s.intro ? (TOUR.auto ? `<button type="button" class="tour-link" data-tour-off>${tr("説明を表示しない")}</button>` : "<span></span>")
        : `<div class="tour-dots" aria-hidden="true">${dots}</div>`}
      <span class="memo-spacer"></span>
      ${TOUR.i > 0 && !s.intro ? `<button type="button" class="btn sm" data-tour-prev>${tr("戻る")}</button>` : ""}
      ${s.intro ? `<button type="button" class="btn sm" data-tour-close>${tr("あとで")}</button>` : ""}
      <button type="button" class="btn sm primary" data-tour-next>${esc(nextLabel)}<kbd class="tour-kbd" aria-hidden="true">Enter</kbd></button>
    </div>
    ${closeBtn('data-tour-close', { cls: "sm tour-x" })}`;
  if (tourMotion()) { card.classList.remove("swap"); void card.offsetWidth; card.classList.add("swap"); }
  const target = tourTarget(s.at), bar = target?.closest(".edge-bar");
  // Keep the edge bar of this step open while it is explained.
  document.querySelectorAll(".edge-bar.tour-edge").forEach((x) => { if (x !== bar) x.classList.remove("tour-edge"); });
  bar?.classList.add("tour-edge");
  if (target && !bar) {
    const r = target.getBoundingClientRect();
    if (r.top < 70 || r.bottom > innerHeight - 20) target.scrollIntoView({ block: r.height > innerHeight * 0.7 ? "start" : "center", behavior: tourMotion() ? "smooth" : "auto" });
  }
  TOUR.movingUntil = Date.now() + 700;
  TOUR.last = "";
  card.querySelector("[data-tour-next]").focus({ preventScroll: true });
}

function tourGo(delta) {
  const i = TOUR.i + delta;
  if (i < 0) return;
  if (i >= TOUR.steps.length) { tourClose(); return; }
  TOUR.i = i;
  tourShow();
}

// Follows the target every frame, so scrolling, resizing and repaints keep the spotlight in place.
function tourLoop() {
  if (!TOUR.el) return;
  const s = TOUR.steps[TOUR.i], target = tourTarget(s.at);
  const hole = TOUR.el.querySelector(".tour-hole"), card = TOUR.el.querySelector(".tour-card");
  const vw = innerWidth, vh = innerHeight, pad = 6;
  let box = null;
  if (target) {
    const r = tourRect(target);
    const left = Math.max(8, r.left - pad), top = Math.max(8, r.top - pad);
    box = { left, top, width: Math.min(vw - 8, r.right + pad) - left, height: Math.min(vh - 8, r.bottom + pad) - top };
    if (box.width < 8 || box.height < 8) box = null;
  }
  const cw = card.offsetWidth, ch = card.offsetHeight;
  const key = JSON.stringify([box, cw, ch, vw, vh]);
  if (key !== TOUR.last) {
    TOUR.last = key;
    TOUR.el.classList.toggle("moving", Date.now() < TOUR.movingUntil);
    const radius = target && box ? tourRadius(target, box, pad) : 0;
    const h = box || { left: vw / 2, top: vh / 2, width: 0, height: 0 };
    Object.assign(hole.style, { left: `${h.left}px`, top: `${h.top}px`, width: `${h.width}px`, height: `${h.height}px`, borderRadius: `${radius}px` });
    hole.classList.toggle("empty", !box);
    const at = tourPlace(box, cw, ch, vw, vh);
    Object.assign(card.style, { left: `${at.left}px`, top: `${at.top}px` });
    card.dataset.side = at.side;
    card.style.setProperty("--arrow", `${at.arrow}px`);
  }
  TOUR.raf = requestAnimationFrame(tourLoop);
}

// Puts the bubble below, above, right or left of the spotlight, whichever has room.
function tourPlace(box, cw, ch, vw, vh) {
  const gap = 16, edge = 12, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  if (!box) return { left: (vw - cw) / 2, top: (vh - ch) / 2, side: "none", arrow: 0 };
  const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
  const horiz = () => clamp(cx - cw / 2, edge, vw - cw - edge), vert = () => clamp(cy - ch / 2, edge, vh - ch - edge);
  if (box.top + box.height + gap + ch <= vh - edge) { const left = horiz(); return { left, top: box.top + box.height + gap, side: "below", arrow: cx - left }; }
  if (box.top - gap - ch >= edge) { const left = horiz(); return { left, top: box.top - gap - ch, side: "above", arrow: cx - left }; }
  if (box.left + box.width + gap + cw <= vw - edge) { const top = vert(); return { left: box.left + box.width + gap, top, side: "right", arrow: cy - top }; }
  if (box.left - gap - cw >= edge) { const top = vert(); return { left: box.left - gap - cw, top, side: "left", arrow: cy - top }; }
  // The target fills the screen: float the bubble inside it, near the bottom.
  return { left: clamp(cx - cw / 2, edge, vw - cw - edge), top: clamp(box.top + box.height - ch - 24, edge, vh - ch - edge), side: "inside", arrow: 0 };
}

// Shown automatically on the first visit to a screen. Browser tests run without it (navigator.webdriver)
// unless they ask for it with focus-tour-force.
let TOUR_TIMER = 0, TOUR_PENDING = "";
function tourOnRender(r) {
  if (TOUR_PENDING === r) return;   // repaints of the same screen keep the pending timer
  clearTimeout(TOUR_TIMER);
  TOUR_PENDING = "";
  if (TOUR.el || r === "start") return;
  let force = false, off = false;
  try { force = localStorage.getItem("focus-tour-force") === "1"; off = localStorage.getItem("focus-tour-off") === "1"; } catch { return; }
  if (off || (navigator.webdriver && !force)) return;
  const seen = tourSeen(), id = tourKey(r);
  const ids = [!seen.has("app") && "app", TOUR_SCREENS[id] && !seen.has(id) && id].filter(Boolean);
  if (!ids.length) return;
  TOUR_PENDING = r;
  TOUR_TIMER = setTimeout(() => {
    TOUR_PENDING = "";
    if (TOUR.el || route() !== r || document.querySelector("dialog[open], #drawer.open, .tour")) return;
    tourOpen(ids, { auto: true });
  }, 900);
}
// Replays the current screen's tour (button in the shortcut list).
function tourReplay() {
  const id = tourKey(route());
  return tourOpen(TOUR_SCREENS[id] && id !== "app" ? [id] : ["app"]);
}

document.addEventListener("click", (e) => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return;
  if (el.closest("[data-tour-replay]")) {
    el.closest("dialog")?.close();
    tourReplay();
    return;
  }
  if (!TOUR.el || !TOUR.el.contains(el)) return;
  if (el.closest("[data-tour-next]")) tourGo(1);
  else if (el.closest("[data-tour-prev]")) tourGo(-1);
  else if (el.closest("[data-tour-close]")) tourClose();
  else if (el.closest("[data-tour-off]")) {
    try { localStorage.setItem("focus-tour-off", "1"); } catch { /* ignore */ }
    tourClose();
    toast(tr("画面の説明は、ショートカットの一覧（?）からいつでも見られます"));
  } else if (!el.closest(".tour-card")) tourGo(1);   // a click on the dimmed screen moves on
});
// While a tour is open, keys drive the tour and do not reach the screen underneath.
document.addEventListener("keydown", (e) => {
  if (!TOUR.el) return;
  const card = TOUR.el.querySelector(".tour-card");
  if (e.key === "Tab") {
    const items = [...card.querySelectorAll("button")];
    const i = items.indexOf(document.activeElement);
    e.preventDefault();
    items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
  } else if (e.key === "Escape") { e.preventDefault(); tourClose(); }
  else if (["Enter", " ", "ArrowRight", "ArrowDown", "PageDown"].includes(e.key)) {
    // Enter and Space move on from anywhere; on another button of the card (Back, Later, …) they press that button.
    const other = (e.key === "Enter" || e.key === " ") && document.activeElement?.closest?.(".tour-card button:not([data-tour-next])");
    if (!other || e.repeat) e.preventDefault();
    if (!other && !e.repeat) tourGo(1);   // holding the key does not race through the steps
  } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); if (!e.repeat) tourGo(-1); }
  else e.preventDefault();
  e.stopPropagation();
}, true);
// Space presses a focused button on key release; the tour already moved on at key press.
document.addEventListener("keyup", (e) => { if (TOUR.el && e.key === " ") { e.preventDefault(); e.stopPropagation(); } }, true);
// Screens may rewrite their own URL (an opened memo, a tab); only leaving the screen ends the tour.
// route() comes from router.js, which loads after this file: listen once every script is in.
document.addEventListener("DOMContentLoaded", () => {
  window.addEventListener("hashchange", () => { if (route() !== TOUR.route) tourClose(false); });
}, { once: true });
// BRIDGE_EVENTS is defined by core/extensions.js, which loads after this file. The first screen may
// already be painted by then, so check it once as well.
document.addEventListener("DOMContentLoaded", () => {
  (BRIDGE_EVENTS.render ||= []).push(tourOnRender);
  const painted = document.querySelector("#view")?.dataset.route;
  if (painted) tourOnRender(painted);
});
