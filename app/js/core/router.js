/* Bridge — ルーティング・描画・サイドバー
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ルーティング・描画 =================
const VIEWS = { today: viewToday, board: viewBoard, projects: viewProjects, people: viewPeople, retro: viewRetro, docs: viewDocs, launcher: viewLauncher, memo: viewMemo, minutes: viewMinutes, claude: viewClaude, toolbox: viewToolbox, "toolbox-rules": viewToolbox, bots: viewBots, chat: viewChat, start: viewStart, settings: viewSettings, apps: viewApps, pc: viewPc, packs: viewPacks, guide: viewGuide };
Object.assign(VIEWS, { "pc-processes": viewPc, "pc-settings": viewPc, "pc-disk": viewPcDisk });
VIEWS["ai-history"] = viewAiHistory;
// 画面を描いた後に呼ぶ処理（拡張の画面の after）。route → 関数
const VIEW_AFTER = { settings: ({ el }) => settingsSupportAfter(el), packs: packsAfter, guide: guideAfter };
VIEW_AFTER["ai-history"] = aiHistoryAfter;
VIEW_AFTER.today = opts => launchWork.today(opts);
VIEW_AFTER.board = () => boardAi?.after();
VIEW_AFTER.toolbox = skillEffectsAfter;
// サイドバーの1項目の中に、切り替えで並ぶ画面（画面の上の「週 ／ 月 ／ 長期」など）。項目の route → [画面の route, 名前]
// 古い URL（#/week・#/projects など）はそのまま開ける。サイドバーの項目を押すと、その中で最後に見た画面を開く
const NAV_SUBS = {
  claude: [["claude", "利用状況"], ["toolbox", "スキル"], ["toolbox-rules", "ルール・設定"], ["ai-history", "記憶と操作履歴"]],
  calendar: [["week", "週"], ["calendar", "月"], ["long", "長期"]],
  board: [["board", "状態別"], ["projects", "カテゴリ別"], ["jira", "チケット"]],
  memo: [["memo", "メモ"], ["minutes", "議事録"]],
  pc: [["pc", "概要"], ["pc-processes", "稼働中"], ["apps", "アプリ"], ["pc-disk", "ディスク"], ["pc-settings", "設定"]],
  guide: [["guide", "使い方"], ["hello", "パックを作る"]],   // パックを作る＝公式の hello パック（入れたときだけ出る）
};
const NAV_ALIAS = Object.fromEntries(Object.entries(NAV_SUBS).flatMap(([g, xs]) => xs.map(([r]) => [r, g])));   // 画面 → サイドバーのどの項目の中か
// サイドバーの項目（やキー）で開く画面: その中で最後に見た画面（無ければ先頭）
function navTarget(g) {
  const xs = NAV_SUBS[g]; if (!xs) return g;
  let last = null; try { last = localStorage.getItem("focus-nav-" + g); } catch {}
  const off = typeof packOffRoutes === "function" ? packOffRoutes() : new Set();   // 外したパックの画面は開かない
  const ok = xs.filter(([r]) => !off.has(r) && subShown(r));
  return ok.some(([r]) => r === last) ? last : (ok[0] || xs[0])[0];
}
function navRemember(r) {
  const g = NAV_ALIAS[r]; if (!g) return;
  try { localStorage.setItem("focus-nav-" + g, r); } catch {}
  const a = $(`#nav a[data-route="${g}"]`); if (a) a.setAttribute("href", "#/" + r);
}
// 画面の上の切り替え（週 ／ 月 ／ 長期 など）。badge: route → 数（チケットの要対応など）
function subSeg(cur, badge = {}) {
  const g = NAV_ALIAS[cur]; if (!g) return "";
  const off = packOffRoutes();   // 外したパックの画面（features/packs.js）
  const xs = NAV_SUBS[g].filter(([r]) => subShown(r) && !off.has(r));
  if (xs.length < 2) return "";
  return `<div class="seg sub-seg" data-seg-main role="tablist" aria-label="${tr("表示")}">${xs.map(([r, name]) => `<a class="${r === cur ? "on" : ""}" href="#/${r}" role="tab"${r === cur ? ' aria-selected="true"' : ""}>${esc(tr(name))}${badge[r] ? `<span class="seg-n">${badge[r]}</span>` : ""}</a>`).join("")}</div>`;
}
const EXT_OWNER = {};   // route → その画面を足した拡張の id（エラー表示用）
// パックのない初期状態では、最初にストアを開く。朝（今日の計画があり、朝の確認がまだ）は「今日」。個別の URL はその画面を優先する。
function homeRoute() {
  const hidden = D?.ui?.nav_hidden || [];
  if (D?.packs?.length && !D.packs.some((p) => p.enabled) && !hidden.includes("packs")) return "packs";
  if (typeof morningPending === "function" && morningPending()) return "today";   // morning: show today's plan first (features/plan-draft.js)
  return "chat";   // チャットはサイドバーから隠せない（nav-edit.js）
}
// Extension views register after the first paint. Keep a requested panel on its
// own route so the fallback chat cannot restore a second copy of the session.
let columnViewsReady = false;
const route = () => {
  const hash = location.hash.replace(/^#\/?/, "").split("?")[0] || homeRoute();
  const r = hash === "pc-startup" ? "pc-settings" : hash;
  if (document.documentElement.hasAttribute("data-column-frame") && /^[a-z0-9][a-z0-9-]*$/.test(r)) return r;
  return VIEWS[r] ? r : homeRoute();
};

function viewHtml(r) {
  try {
    if (document.documentElement.hasAttribute("data-column-frame") && !Object.hasOwn(VIEWS, r)) {
      if (!columnViewsReady) return `<div class="ds-loading" role="status">${tr("画面を読み込んでいます…")}</div>`;
      const ext = EXT_LOADED.find(x => x.id === r);
      const waiting = ext?.pending && ext.enabled && !ext.error && !ext.safe;
      const detail = waiting ? tr("許可が必要") : ext?.error || tr("画面を読み込めませんでした。");
      return `<div class="ds-empty-line" role="alert"><strong>${esc(ext?.name || r)}</strong><p>${esc(detail)}</p>
        ${waiting ? `<button class="btn" data-ext-review>${tr("コードを確かめる")}</button>` : ""}
        <button class="btn primary" data-column-reload>${tr("再読み込み")}</button></div>`;
    }
    const content = VIEWS[r]();
    return content && typeof screenChat !== "undefined" ? content + screenChat.html(r, content) : content;
  }
  catch (ex) { console.error("画面 %s の描画で失敗", r, ex); return `<div class="ds-empty-line">${tr("この画面（{0}）を描けませんでした。", { 0: esc(r) })}<br><code>${esc(ex.message || ex)}</code>${EXT_OWNER[r] ? `<br>${tr("拡張「{0}」の画面です。ワークスペースの extensions/ を確認してください。", { 0: esc(EXT_OWNER[r]) })}` : ""}</div>`; }
}

// 同じ画面の描き直し（データの更新・返事の到着など）は「静かに」: 入場アニメを出さず、スクロール位置・開いた「ツール」・入力中の場所を保つ
const SCROLLERS = ".chat-log, .memo-list, .chat-side, .chat-side-list, .cl-list, .support-log";
// 依頼カードの見出しは進捗で変わる。開閉状態は会話と依頼の ID で引き継ぐ。
function detailKey(d) {
  if (d.dataset.detailKey) return d.dataset.detailKey;
  const session = d.closest("[data-chat-bot-requests]")?.dataset.chatBotRequests;
  const request = d.dataset.botRequestId || d.dataset.requestBatch;
  if (session && request) return `request:${session}:${request}`;
  const summary = d.querySelector("summary");
  return summary?.textContent.trim() || summary?.getAttribute("aria-label");   // a "…" menu has only an icon: without its name, one open menu opened them all
}
// 日本語入力の変換中に描き直すと入力欄が作り直されて変換が途切れる。静かな描き直しは変換が終わるまで待つ
const IME = { on: false, wait: false };
document.addEventListener("compositionstart", () => { IME.on = true; }, true);
document.addEventListener("compositionend", () => { IME.on = false; if (IME.wait) { IME.wait = false; setTimeout(() => { if (!IME.on) render(false); }); } }, true);
// 最後に描いた画面の HTML。ifChanged のときは中身が同じなら描き直さない（データの読み直しだけで画面が入れ替わらないように）
let LAST_VIEW = { r: "", html: "" };
function render(animate = true, opts = {}) {
  const r = route(), view = $("#view"), same = !animate && view.dataset.route === r;
  if (r === "chat" && view.dataset.route === r && chatSideDeferPaint(() => render(animate, opts), true)) return;
  if (same && IME.on && view.contains(document.activeElement)) { IME.wait = true; return; }
  const held = same && packFrameHeld(view);
  const html = same && (opts.ifChanged || held) ? viewHtml(r) : null;
  if (html != null && LAST_VIEW.r === r && LAST_VIEW.html === html) {
    if (held && !opts.ifChanged) view.dataset.packStale = "1";   // redrawn when the AI is done (js/core/screen-act.js)
    return;
  }
  if (same && opts.ifChanged && r === "chat" && LAST_VIEW.r === r && chatPatchView(view, html, LAST_VIEW.html)) {
    LAST_VIEW = { r, html };
    return;
  }
  // A pack that put its question beside itself keeps its frame: rebuilding it would lose the reader's place and answers.
  const aside = same && typeof screenChat !== "undefined" && screenChat.held(r);
  const keep = same ? {
    y: window.scrollY,
    sc: $$(SCROLLERS, view).map((el) => [el.className + "|" + (el.dataset.pane || ""), el.scrollTop, el.scrollHeight - el.scrollTop - el.clientHeight < 120]),
    open: $$("details[open]:not(.doc-dir)", view).map(detailKey),
    chatFolds: chatFolds.keep(view),   // also what is open inside a closed one
    budget: r === "settings" ? $(".usage-budget details[open] input[name=quota]:enabled", view) : null,
    modelMenu: r === "settings" ? settingsChatModelMenuState(view) : null,
    act: document.activeElement,
    sel: (() => { const a = document.activeElement; return a && "selectionStart" in a ? [a.selectionStart, a.selectionEnd] : null; })(),
  } : null;
  const paint = () => {
    navRemember(r);
    $("#settingsBtn").setAttribute("aria-current", r === "settings" ? "page" : "false");
    const timeline = r === "today" ? $(".tl-scroll", view) : null;
    const timelineScroll = timeline && { day: timeline.dataset.day, top: timeline.scrollTop };
    const fromSetup = view.dataset.route === "start" && r === "today";
    view.dataset.route = r;
    const h = html ?? viewHtml(r); LAST_VIEW = { r, html: h };
    if (!aside || !screenChat.repaint(h)) chatPaintWithVideo(view, h);
    if (keep) quietly(view, r);   // before anything below measures the screen, or every style is worked out twice
    if (fromSetup) window.scrollTo({ top: 0, behavior: "instant" });
    if (r === "today") tlScrollInit($(".tl-scroll", view), timelineScroll);
    if (chatVisible()) {
      chatDelegateSync();
    }
    $$("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === (NAV_ALIAS[r] || r)));
    moveIndicator();
    if (keep) {
      afterPaint(true);
      // Expanded history contributes to the scroll range, so restore it first.
      const reopen = (el) => $$("details:not(.doc-dir)", el).forEach((d) => {
        if (!keep.open.includes(detailKey(d))) return;
        d.open = true;
        if (chatFolds.fill(d)) reopen(d);   // its rows are only made now (chat-folds.js)
      });
      reopen(view);
      keep.chatFolds();
      $$(SCROLLERS, view).forEach((el) => { const k = keep.sc.find((x) => x[0] === el.className + "|" + (el.dataset.pane || "")); if (el.classList.contains("support-log")) { el.scrollTop = !k || k[2] ? el.scrollHeight : k[1]; return; } if (k) el.scrollTop = el.classList.contains("chat-log") && chatPinned(el.dataset.pane) ? el.scrollHeight : k[1]; });
      window.scrollTo(0, keep.y);
      const a = keep.act;
      // Account refreshes repaint the usage tab even while the budget is being edited.
      if (keep.budget) {
        const input = $(".usage-budget details[open] input[name=quota]:enabled", view);
        if (input && input.defaultValue === keep.budget.defaultValue) {
          input.replaceWith(keep.budget);
          if (a === keep.budget) a.focus({ preventScroll: true });
        }
      }
      if (a && a.matches?.(".chat-input, #launcherMaterial, #memoTitle, #memoText, #packSearch, #guideSearch, [data-support-form] [id]")) {
        let n = a.classList.contains("chat-input") ? $(`.chat-input[data-pane="${a.dataset.pane}"]`) : $("#" + a.id);
        // 中身が同じなら、書いていた入力欄そのものを戻す（⌘Z の取り消し履歴や拡張がつけた状態を保つ）
        if (n && n !== a && n.tagName === a.tagName && n.value === a.value) {
          for (const at of [...a.attributes]) if (at.name !== "style" && !n.hasAttribute(at.name)) a.removeAttribute(at.name);
          for (const at of [...n.attributes]) if (at.name !== "style") a.setAttribute(at.name, at.value);
          n.replaceWith(a); n = a;
        }
        if (n && !n.disabled) { n.focus({ preventScroll: true }); if (keep.sel) { try { n.setSelectionRange(...keep.sel); } catch {} } }
      }
      if (r === "memo") memoAfter(a?.matches(".memo-ed .toastui-editor-ww-container .ProseMirror") && MEMO.edFor === MEMO.cur);
      if (r === "docs") docsRestoreFocus(a);
      else listKeys.restore(a);
      if (keep.modelMenu) settingsRestoreChatModelMenu(keep.modelMenu);
      viewAfter(r, true);
      bridgeEmit("render", r);
      return;
    }
    afterPaint(); if (r === "memo") memoAfter(); if (r === "chat") { chatScroll(); if (!chatBusy()) chatTa()?.focus(); }
    viewAfter(r, false);
    bridgeEmit("render", r);
  };
  if (animate && document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    // Moving down the sidebar slides the new screen up from below, moving up slides it down (motion.css).
    const items = $$("#nav > :is(a:not([hidden], [data-nav-folder-member]), [data-nav-folder])");
    const from = items.indexOf(navFolderRow($("#nav a.active")));
    const to = items.indexOf(navFolderRow($(`#nav a[data-route="${CSS.escape(NAV_ALIAS[r] || r)}"]`)));
    const root = document.documentElement;
    if (!root.dataset.vtDir && from >= 0 && to >= 0 && from !== to) root.dataset.vtDir = to > from ? "down" : "up";
    const transition = startScreenTransition(paint);
    transition.finished.finally(() => { if (root.dataset.vtDir === "down" || root.dataset.vtDir === "up") delete root.dataset.vtDir; });
  }
  else paint();
}

// Nothing moves for two frames after a quiet repaint. The rows of a conversation are left out: they start no motion of
// their own, and taking the mark off again would restyle all of them.
function quietly(view, r) {
  const parts = r === "chat" ? $$(".chat-side, .chat-where, .chat-box", view) : [view];
  const name = r === "chat" ? "quiet-part" : "quiet";
  parts.forEach((el) => el.classList.add(name));
  requestAnimationFrame(() => requestAnimationFrame(() => parts.forEach((el) => el.classList.remove(name))));
}

function startScreenTransition(paint) {
  const transition = document.startViewTransition(paint);
  // Only the animation is skipped: a quick second action supersedes it, a busy PC does not draw in time, or the window is
  // hidden. The screen is painted all the same. An error of paint itself still shows.
  transition.ready.catch((error) => { if (!["AbortError", "TimeoutError", "InvalidStateError"].includes(error.name)) throw error; });
  return transition;
}

function viewAfter(r, quiet) {
  const fn = VIEW_AFTER[r]; if (!fn) return;
  try { fn({ quiet, el: $("#view") }); } catch (ex) { console.error("[拡張] %s の after で失敗", r, ex); }
}

const COUNT_SEEN = new Map();   // last number shown per counter, so a quiet repaint can roll from it
const countKey = (el, k) => `${route()}|${el.closest("[data-jump]")?.dataset.jump || k}`;
function afterPaint(quiet = false) {
  listKeys.prepare($("#view"));
  $$(".chat-input").forEach(chatGrow);
  chatDraftObserve();
  $$(".chat-log").forEach((b) => { chatLiveRow.mark(b); chatLater.resume(b); });
  if (typeof chatTools !== "undefined") chatTools.mount();
  if (typeof chatAttention !== "undefined") chatAttention?.place();
  if (quiet) { $$("[data-count]").forEach((el, k) => { const small = el.querySelector("small")?.outerHTML || "", key = countKey(el, k), was = COUNT_SEEN.get(key); el.innerHTML = el.dataset.count + small; COUNT_SEEN.set(key, el.dataset.count); if (was != null && was !== el.dataset.count && typeof motionRoll === "function") motionRoll(el.firstChild, was); }); $$(".reveal", $("#view")).forEach((el) => el.classList.remove("reveal")); $$(".ring .fg").forEach((c) => (c.style.strokeDashoffset = c.dataset.offset)); tickClock(); return; }
  // Count up from zero on a fresh paint; quiet repaints roll only the digits that changed (above).
  $$("[data-count]").forEach((el, k) => {
    COUNT_SEEN.set(countKey(el, k), el.dataset.count);
    const to = +el.dataset.count; const small = el.querySelector("small")?.outerHTML || ""; const t0 = performance.now();
    const step = (now) => { const p = Math.min(1, (now - t0) / 700); const e = 1 - Math.pow(1 - p, 3); el.innerHTML = Math.round(to * e) + small; if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  // 進捗リング
  requestAnimationFrame(() => requestAnimationFrame(() => $$(".ring .fg").forEach((c) => (c.style.strokeDashoffset = c.dataset.offset))));
  tickClock();
}

// target: the item to point at (default: the active one). motion.js slides the indicator on the compositor;
// calls from resize events or animation frames (an Event or a timestamp) place it without motion.
function moveIndicator(target) {
  const active = $("#nav a.active");
  const selected = navFolderRow(active);
  $$("#nav > [data-nav-folder]").forEach((folder) => folder.classList.toggle("active", folder === selected));
  const a = navSectionRow(target instanceof Element ? navFolderRow(target) : selected);
  const ind = $("#navIndicator"); if (!a || !ind) return;
  const instant = target != null && !(target instanceof Element);
  const horizontal = matchMedia("(max-width: 860px)").matches;
  ind.style.height = `${a.offsetHeight}px`;
  ind.style.width = horizontal ? `${a.offsetWidth}px` : "";
  const to = horizontal ? `translateX(${a.offsetLeft}px)` : `translateY(${a.offsetTop}px)`;
  if (typeof motionSlideTo === "function" && !instant) motionSlideTo(ind, to); else { ind.getAnimations?.().forEach((x) => x.cancel()); ind.style.transform = to; ind.dataset.motionTo = to; }
}

function tickClock() {
  const el = $("#clock"); if (!el) return;
  const n = new Date();
  el.innerHTML = `${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}<small>${tr("データ更新")} ${esc((D.generated_at || "").replace("T", " "))}</small>`;
}
setInterval(() => {
  tickClock();
  if (route() !== "today" || state.day || drawer.classList.contains("open")) return;
  if (personalToday()) {
    updatePersonalTime();
    actualTick();
    return;
  }
  const tl = $(".timeline");
  if (tl) {
    if (tl.nextElementSibling?.classList.contains("tl-extend")) tl.nextElementSibling.remove();
    tl.outerHTML = timeline(D.daily?.[iso(TODAY)], meetingsFor(TODAY));
  }
  const nc = $("#now-card");
  if (nc && !nc.querySelector(":popover-open")) nc.outerHTML = nowPanel();   // an open "…" menu waits for the next minute
  actualTick();
}, 60000);

// ================= サイドバー・フィルタ =================
// The mode chip under the sidebar is the same switch as the pen in the top bar
document.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("[data-mode-toggle]")) toggleEdit(); });
// The person using the app, under the sidebar: their icon and name (Settings > General > Profile). Opens the account settings.
const meIcon = () => (/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(D.me_icon || "") ? D.me_icon : "");
function footMe() {
  const own = ME.name, name = own || tr("アカウント"), icon = meIcon();
  return `<a class="foot-me" href="#/settings?tab=account" title="${esc(own ? `${own} · ${tr("アカウント")}` : name)}">
    <span class="foot-avatar" aria-hidden="true">${icon ? `<img alt="" src="${esc(icon)}">` : own ? esc(Array.from(own)[0]) : I.users}</span><span class="foot-name">${esc(name)}</span></a>`;
}
// A security update stays visible here after its card is closed, and a known vulnerability in a Git working copy.
// The rest of the version details live in Settings.
function footAlert() {
  if (typeof appUpdateSecurity === "function" && appUpdateSecurity()) return `<button type="button" class="foot-alert foot-security" data-app-update-show title="${tr("安全のための更新があります")}" aria-label="${tr("安全のための更新があります")}">${I.shield}<span>${tr("要更新")}</span></button>`;
  return D.bridge?.git && DEPS?.counts?.vuln ? `<a class="foot-alert" href="#/settings?tab=developer">${depsBadge()}</a>` : "";
}
function renderChrome() {
  setUiLanguage(D.ui?.language);
  packWelcomeBadge();
  if ($("#legend")) $("#legend").innerHTML = PROJECTS.map((p) => `<div title="${esc(p.name)}"><span class="dot" style="--pc:${p.color}"></span>${esc(p.short || p.name)}</div>`).join("");
  // サイドバーの下: 1行目＝モード（押すと編集のオン・オフ）と、データを作った時刻（今日なら時刻だけ）。2行目＝使っている人（押すとアカウント）
  const gen = (D.generated_at || "").replace("T", " "), genShort = gen.startsWith(iso(TODAY)) ? gen.slice(11, 16) : gen.slice(5, 16).replace("-", "/");
  $("#updated").innerHTML = `<div class="foot-row"><button type="button" class="mode ${EDIT ? "on" : ""}" data-mode-toggle title="${EDIT ? tr("編集モード: オン（押すとオフ）") : SERVED ? tr("編集モード: オフ。オンにすると、完了のチェック・ドラッグ・時間割・タスクの追加と編集ができます") : tr("ファイルを直接開いています。編集するには python3 tools/tasks.py serve")}"><i></i>${EDIT ? tr("編集中") : SERVED ? tr("編集オフ") : tr("表示専用")}</button><span class="foot-time" title="${tr("データ更新: {0}", { 0: esc(gen) })}">${esc(genShort)} ${tr("更新")}</span></div><div class="foot-row">${footMe()}${footAlert()}</div>`;
  renderProjectFilter();
}

function renderProjectFilter() {
  const slot = $("#filters");
  const selected = PROJECTS.filter((p) => state.proj.has(p.id));
  const cap = tr("プロジェクト");
  const names = selected.map((p) => p.short || p.name);
  const label = names.length > 1 ? tr("{0}件のプロジェクト", { 0: names.length }) : names[0] || cap;
  const hint = names.length ? `${cap}: ${selected.map((p) => p.name || p.short).join(", ")}` : cap;
  const current = document.activeElement;
  const menu = $(".chat-pick.open .chat-pick-menu", slot);
  const scrollTop = menu?.scrollTop;
  const focused = slot.contains(current);
  const option = focused ? current.dataset.proj : undefined;
  const all = !state.proj.size;
  const items = [{ attrs: 'data-proj=""', name: tr("すべて"), on: all }, ...PROJECTS.map((p) => ({
    attrs: `data-proj="${esc(p.id)}" style="--pc:${esc(p.color)}"`, name: p.name || p.short || p.id, on: state.proj.has(p.id),
  }))];

  // Nothing selected: the folder alone. A selection shows its name.
  slot.innerHTML = pickHtml({ cap, capHidden: true, label, icon: "folder", title: hint, ariaLabel: hint, cls: all ? "at-default" : "",
    down: true, hot: !all, multiple: true, groups: [{ items }] }) +
    (all ? "" : `${iconBtn(I.x, tr("絞り込みを解除"), 'data-proj=""', { cls: "project-filter-clear" })}`);
  const trigger = $("[data-chat-pick]", slot);
  if (menu) {
    trigger.parentElement.classList.add("open");
    trigger.setAttribute("aria-expanded", "true");
    $(".chat-pick-menu", slot).scrollTop = scrollTop;
  }
  if (focused) {
    const next = menu && option !== undefined ? $(`.chat-pick-opt[data-proj="${CSS.escape(option)}"]`, slot) : trigger;
    (next || trigger).focus({ preventScroll: true });
  }
}
