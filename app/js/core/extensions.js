/* Bridge — 個人の拡張（ワークスペースの extensions/<id>/）を読み込む口と、拡張に渡す API（window.Bridge）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 *
 * 拡張は本体の外（ワークスペース）に置くので、本体を更新しても消えない。
 * 拡張から使ってよいのは window.Bridge だけ（本体の内部の関数は版が上がると変わる）。
 * Bridge.apiVersion を上げるのは、下の約束を壊すときだけ。手順と例は docs/extensions.md。
 * The names below are a promise to every customization: docs/extension-api.json lists them and tests/test_extension_contract.py
 * fails when one disappears. */
"use strict";

const BRIDGE_API_VERSION = 1;
const BRIDGE_EVENTS = {};          // 名前 → [関数]
const EXT_LOADED = [];             // 読み込んだ拡張（一覧・エラー表示用）
const EXT_NAV_GROUP = "拡張";
const CORE_VIEWS = { ...VIEWS };   // 本体の画面（拡張が replace: true なしで上書きしないように）
let extCurrent = null;             // 今読み込んでいる拡張の id
// Safe mode (http://localhost:8765/?safe) opens the app without the user's extensions, code forks and skin,
// so a broken customization can always be switched off from inside the app. The server reads the same flag from Referer.
const SAFE_MODE = new URLSearchParams(location.search).has("safe");
// Places on the core screens where an extension may add its own block (Bridge.slot). Same names as packSlotAdd.
const EXT_SLOTS = ["today.top", "today.side", "today.tasks", "today.personal", "today.personal.side",
  "task.badges", "task.detail", "settings.integrations", "chat.sidebar"];

function bridgeEmit(name, arg) {
  for (const fn of BRIDGE_EVENTS[name] || []) {
    try { fn(arg); } catch (ex) { console.error(`[拡張] イベント ${name} で失敗`, ex); if (fn.extOwner) extFailed(fn.extOwner, ex); }
  }
}

// サイドバーに拡張の画面を足す（同じ見出しがあればその最後、なければ末尾に見出しを作る）
function extNavAdd({ route, title, icon, group }) {
  const nav = $("#nav"); if (!nav || $(`#nav a[data-route="${CSS.escape(route)}"]`)) return;
  const g = group || EXT_NAV_GROUP;
  let head = $$(".nav-group", nav).find((h) => h.textContent === g || h.textContent === tr(g));
  if (!head) { head = document.createElement("span"); head.className = "nav-group"; head.textContent = g; nav.append(head); }
  let at = head.nextElementSibling;
  while (at && !at.classList.contains("nav-group")) at = at.nextElementSibling;
  const a = document.createElement("a");
  a.href = `#/${route}`; a.dataset.route = route; a.dataset.ext = "1";
  a.innerHTML = `<svg viewBox="0 0 24 24">${icon || '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 12h6M12 9v6"/>'}</svg><span>${esc(title)}</span>`;
  nav.insertBefore(a, at);
  if (typeof applyNav === "function") applyNav();   // 隠す設定とキーの割り当てを合わせる
}

window.Bridge = Object.freeze({
  apiVersion: BRIDGE_API_VERSION,
  get version() { return D.bridge?.version || ""; },
  get data() { return D; },                 // data.js の中身（読むだけ。書き換えない）
  get tasks() { return TASKS; },            // 整形済みのタスク（t.project・t.dueD・t.kids など）
  get projects() { return PROJECTS; },
  get editMode() { return EDIT; },
  get served() { return SERVED; },
  util: Object.freeze({ $, $$, esc, md, iso, pd, mdw, addDays, mdHtml: (t) => mdHtml(t) }),
  ui: Object.freeze({
    toast: (msg, kind) => toast(msg, kind), copy: (text, msg) => copyText(text, msg),
    drawer: (html) => openDrawer(html), closeDrawer: () => closeDrawer(), openTask: (id) => openTask(id),
    ask: (o) => ask(o), taskCard: (t, i, o) => taskCard(t, i, o), taskList: (ts, o) => taskList(ts, o),
    rerender: () => render(false),
  }),
  // 本体の API（/api/...）。書き込みは編集モードと同じ約束（X-Focus ヘッダ）で送る
  api: (path, body) => api(path, body),
  // 拡張の API（extensions/<id>/api.py の handle）を呼ぶ。body を渡すと POST
  extApi: (id, sub = "", body) => api(`/api/ext/${encodeURIComponent(id)}/${sub}`, body),
  // データを読み直す（拡張の API でタスクを書き換えたあとなど）
  reload: async () => { const j = await api("/api/data"); apply(j.data, false); },
  /** 画面を足す / 本体の画面を差し替える
   *  { route, title, render: () => html, after?: ({el, quiet}) => void, icon?: SVG の中身, group?: サイドバーの見出し,
   *    replace?: true（本体と同じ route を差し替えるとき。明示しないと本体の画面は上書きしない） } */
  registerView(v) {
    if (!v || !v.route || typeof v.render !== "function") throw new Error("registerView には route と render が要ります");
    if (!/^[a-z0-9][a-z0-9-]*$/.test(v.route)) throw new Error(`route は英小文字・数字・ハイフンで（${v.route}）`);
    const core = Object.prototype.hasOwnProperty.call(CORE_VIEWS, v.route);
    if (core && !v.replace) throw new Error(`「${v.route}」は本体の画面です。差し替えるときは replace: true を付けてください`);
    // Errors are named after the extension, then go on as before (the screen shows its own message)
    const owner = extCurrent || "?";
    const guard = (fn) => (...args) => { try { return fn(...args); } catch (ex) { extFailed(owner, ex); throw ex; } };
    VIEWS[v.route] = guard(v.render); EXT_OWNER[v.route] = owner;
    if (v.after) VIEW_AFTER[v.route] = guard(v.after); else delete VIEW_AFTER[v.route];
    if (!core) extNavAdd({ route: v.route, title: v.title || v.route, icon: v.icon, group: v.group });
  },
  /** 本体の画面の決まった場所に欄を足す（画面ごと差し替えずに済む）。fn(...args) は HTML の文字列を返す（空なら出さない）。
   *  場所は EXT_SLOTS（docs/extensions.md の表）。例外はその拡張のエラーとして知らせ、本体の画面は描き続ける */
  slot(place, fn) {
    if (!EXT_SLOTS.includes(place)) throw new Error(`slot の場所は ${EXT_SLOTS.join("・")} のどれかです（${place}）`);
    if (typeof fn !== "function") throw new Error("slot には HTML を返す関数を渡してください");
    const owner = extCurrent || "?";
    packSlotAdd(place, (...args) => {
      try { return fn(...args) || ""; } catch (ex) { extFailed(owner, ex); return ""; }
    });
  },
  /** 本体の出来事を受け取る: "data"（データを読み直した）・"render"（画面を描いた。引数は route） */
  on(name, fn) {
    const own = (arg) => fn(arg);   // the same function may be registered by two extensions
    own.extOwner = extCurrent;
    (BRIDGE_EVENTS[name] ||= []).push(own);
  },
});

// /api/extensions から一覧をもらい、CSS と JS を順に読み込む（serve 経由のときだけ）
async function loadExtensions() {
  if (!SERVED) return [];
  let list = [];
  try { list = (await api("/api/extensions")).extensions || []; } catch (ex) { console.warn(tr("拡張の一覧を取れませんでした"), ex); return []; }
  for (const x of list) {
    const rec = { ...x, loaded: false, error: x.error || null }; EXT_LOADED.push(rec);
    if (SAFE_MODE && x.enabled) { rec.safe = true; continue; }
    if (!x.enabled || rec.error || x.pending) continue;   // pending: its code waits for approval (extension-review.js)
    if (x.api_version && x.api_version > BRIDGE_API_VERSION) { rec.error = tr("この拡張は拡張 API {0} 用です（本体は {1}）。本体を更新してください", { 0: x.api_version, 1: BRIDGE_API_VERSION }); continue; }
    const base = `/ext/${encodeURIComponent(x.id)}/`;
    for (const s of x.styles || []) {
      const l = document.createElement("link"); l.rel = "stylesheet"; l.href = base + s; document.head.append(l);
    }
    extCurrent = x.id;
    for (const s of x.scripts || []) {
      try {
        await new Promise((ok, ng) => { const el = document.createElement("script"); el.src = base + s; el.onload = ok; el.onerror = () => ng(new Error(tr("{0} を読めませんでした", { 0: s }))); document.body.append(el); });
        rec.loaded = !rec.error;
      } catch (ex) { rec.error = ex.message; console.error(`[拡張] ${x.id}`, ex); }
    }
    extCurrent = null;
  }
  extBarPaint();
  return EXT_LOADED;
}

// 拡張のスクリプトの中で例外が出たら、どの拡張のものかを記録する（一覧に出す）
window.addEventListener("error", (e) => {
  const m = String(e.filename || "").match(/\/ext\/([^/]+)\//);
  const id = m ? decodeURIComponent(m[1]) : extCurrent;   // 読み込み中の例外は、今読み込んでいる拡張のもの
  if (id) extFailed(id, e.error || e.message);
});
// The same for async code. Only mistakes in the code: being offline or a refused request is not a broken customization
window.addEventListener("unhandledrejection", (e) => {
  const ex = e.reason;
  if (!(ex instanceof ReferenceError || ex instanceof TypeError) || /fetch|load failed|network/i.test(ex.message)) return;
  const m = String(ex.stack || "").match(/\/ext\/([^/]+)\//);
  if (m) extFailed(decodeURIComponent(m[1]), ex);
});

// ---- When a customization breaks: say which one, and offer to stop it or ask the AI to fix it ----
const EXT_BAR = { closed: new Set() };
function extFailed(id, ex) {
  const rec = EXT_LOADED.find((x) => x.id === id);
  if (!rec) return;
  rec.error = String(ex?.message || ex || ""); rec.loaded = false;
  console.error(`[拡張] ${id}`, ex);
  if (document.readyState !== "loading") queueMicrotask(extBarPaint);
}

function extBarPaint() {
  let bar = $("#extBar");
  const broken = EXT_LOADED.filter((x) => (x.error || x.missing) && x.enabled && !x.safe && !EXT_BAR.closed.has(x.id));
  const updated = globalThis.extCheckBar?.(broken[0]);   // just after an app update (extension-check.js)
  const html = SAFE_MODE && !EXT_BAR.closed.has("safe")
    ? `${I.alert}<span><b>${tr("セーフモード")}</b> · ${tr("自分の改造・自作のコード・着せ替えを止めて開いています。")}</span>
      <a class="btn sm" href="?safe#/packs?tab=create">${tr("自分の改造を見る")}</a>
      <button type="button" class="btn sm primary" data-ext-normal>${tr("通常に戻す")}</button>
      ${closeBtn('data-ext-bar-close="safe"')}`
    : globalThis.extReviewBar?.() ? extReviewBar()
    : broken.length ? `${I.alert}<span>${updated || tr("自分の改造「{0}」でエラーが出ました。", { 0: esc(broken[0].name || broken[0].id) })}</span>
      <button type="button" class="btn sm" data-ext-fix="${esc(broken[0].id)}">${I.spark}${tr("AI に直してもらう")}</button>
      <button type="button" class="btn sm" data-ext-stop="${esc(broken[0].id)}">${tr("止める")}</button>
      ${closeBtn(`data-ext-bar-close="${esc(broken[0].id)}"`)}`
    : updated || "";
  if (!html) { bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "extBar"; bar.className = "ext-bar"; bar.setAttribute("role", "status");
  }
  bar.innerHTML = html;
  if (bar.querySelector("[data-ext-review]")) topNoticeStack().prepend(bar);
  else if (bar.parentElement !== document.body) document.body.append(bar);
}

document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element ? e.target : null;
  const close = el?.closest("[data-ext-bar-close]");
  if (close) { EXT_BAR.closed.add(close.dataset.extBarClose); extBarPaint(); globalThis.extCheckSeen?.(); return; }
  if (el?.closest("[data-ext-normal]")) { location.href = "/" + location.hash; return; }
  const stop = el?.closest("[data-ext-stop]");
  if (stop) {
    stop.disabled = true; EXT_BAR.closed.add(stop.dataset.extStop);
    try { await globalThis.extCheckSeen?.(); await api("/api/packs", { id: stop.dataset.extStop, enabled: false, kind: "extension" }); location.reload(); }
    catch (ex) { stop.disabled = false; EXT_BAR.closed.delete(stop.dataset.extStop); toast(tr("止められませんでした: {0}", { 0: ex.message }), "err"); }
    return;
  }
  const fix = el?.closest("[data-ext-fix]");
  if (fix) {
    const rec = EXT_LOADED.find((x) => x.id === fix.dataset.extFix); if (!rec) return;
    EXT_BAR.closed.add(rec.id); extBarPaint(); globalThis.extCheckSeen?.();
    chatOpenDraft(globalThis.extCheckDraft?.(rec) || tr("自分の改造「{0}」（extensions/{1}）でエラーが出ます。直してください。\nエラー: {2}", { 0: rec.name || rec.id, 1: rec.id, 2: rec.error }) + "\n");
  }
});

// 画面共有で見えても困らないよう、ホームのフォルダは ~ にする
function shortPath(p) { return String(p || "").replace(/^\/(Users|home)\/[^/]+/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+/, "~"); }

// 開発者向け（場所・拡張・部品の版と脆弱性・更新）。設定の「開発者」に出す
function developerSections() {
  const b = D.bridge || {};
  const row = (x) => {
    const [status, tone] = x.safe ? [tr("セーフモードで停止中"), ""]
      : x.enabled && !x.error && x.pending ? [tr("許可が必要"), ""]
      : x.error || (x.enabled && !x.loaded) ? [tr("読み込み失敗"), "bad"]
      : x.loaded ? [tr("読み込み済み"), "ok"] : [tr("無効（extension.yaml の enabled）"), ""];
    return `<li class="dev-row">
      <div class="dev-row-head"><div><strong>${esc(x.name)}</strong>
        <small><code>${esc(x.id)} ${esc(x.version || "")}</code></small></div>
        <span class="dev-status ${tone}">${status}</span></div>
      ${x.error ? `<small class="deps-bad">${esc(x.error)}</small>` : ""}
      ${x.description ? `<small>${esc(x.description)}</small>` : ""}</li>`;
  };
  return `<section class="dev-section"><h3>${tr("場所")}</h3>
    <dl class="dev-paths">
      <div><dt>${I.folder}${tr("アプリ本体")}</dt><dd><code>${esc(shortPath(b.core))}</code></dd></div>
      <div><dt>${I.folder}${tr("ワークスペース")}</dt><dd><code>${esc(shortPath(D.root))}</code></dd></div>
    </dl></section>
    <section class="dev-section">
      <div class="dev-section-head"><div><h3>${tr("個人の拡張")}</h3><small><code>extensions/</code></small></div>
        <span class="dev-status">${tr("拡張 API: {0}", { 0: esc(String(b.api_version || BRIDGE_API_VERSION)) })}</span></div>
      ${EXT_LOADED.length ? `<ul class="dev-list">${EXT_LOADED.map(row).join("")}</ul>` : `<p class="dev-note">${tr("まだありません。")}<code>python3 tools/tasks.py ext new &lt;id&gt;</code> ${tr("で雛形を作れます（本体の docs/extensions.md）。")}</p>`}
      ${SERVED ? "" : `<p class="dev-note">${tr("拡張は serve 経由で開いたときだけ読み込みます。")}</p>`}</section>
    ${b.git ? depsSection() : ""}
    <div class="dev-section">${appUpdateButton() || `<button type="button" class="btn sm" data-dev-help="update" aria-haspopup="dialog">${I.note}${tr("本体の更新方法")}</button>`}</div>`;
}

function openDeveloperHelp(kind) {
  const update = kind === "update";
  const title = tr(update ? "本体の更新方法" : "確認ルール");
  const body = update
    ? (D.bridge?.git
        ? tr("本体は Git の作業コピーです。{0} で更新します。", { 0: "<code>git pull</code>" })
        : tr("配られた ZIP で更新します。{0} 前の版に戻すには {1} を使います。", { 0: "<code>python3 tools/release.py update &lt;ZIP&gt;</code>", 1: "<code>rollback</code>" }))
      + " " + tr("変更点は本体の CHANGELOG.md にあります。")
    : tr("部品は1日1回確認します。送るのは部品の名前と版だけです。取り下げられた版と、出てから7日たっていない版は使いません。");
  const dialog = document.createElement("dialog");
  dialog.className = "ask ask-ok";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = `<form method="dialog">
    <header class="ask-head"><h3>${esc(title)}</h3>
      ${closeBtn("autofocus", { cls: "", escKey: true, submit: true })}</header>
    <p class="ask-hint">${body}</p></form>`;
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  showDismissibleDialog(dialog);
}
document.addEventListener("click", (e) => {
  const button = e.target instanceof Element && e.target.closest("[data-dev-help]");
  if (button) openDeveloperHelp(button.dataset.devHelp);
});

// Repaint the settings tabs that show the version, parts and update state
function refreshDeveloperViews() {
  if (route() === "settings" && typeof setTab === "function" && ["developer", "about"].includes(setTab())) render(false);
}

// ---- 部品（画面のライブラリ・PyYAML・Codex）の版と既知の脆弱性。サーバーが1日1回調べる（tools/deps.py） ----
let DEPS = null, DEPS_BUSY = false;
async function loadDeps(force = false) {
  if (!SERVED || !D.bridge?.git) return;   // a release gets its libraries with an app update
  try { DEPS = await api("/api/deps" + (force ? "?refresh=1" : "")); } catch (e) { DEPS = { error: e.message }; }
  renderChrome(); refreshDeveloperViews();
}
// An advisory that was read meanwhile leaves the screen without a reload
async function recheckDeps() {
  if (!DEPS?.counts?.vuln || DEPS_BUSY || document.hidden) return;
  const now = await api("/api/deps").catch(() => null);
  if (!now?.counts || DEPS_BUSY || JSON.stringify(now.items) === JSON.stringify(DEPS.items)) return;
  DEPS = now; renderChrome(); refreshDeveloperViews();
}
setInterval(recheckDeps, 60000);
function depsBadge() {
  const c = DEPS?.counts; if (!c) return "";
  if (c.affected) return ` <span class="deps-bad" title="${tr("使っている部品に既知の脆弱性があります")}">${tr("⚠ 脆弱性 {0}", { 0: c.affected })}</span>`;
  // Most advisories turn out not to reach DayShirube, so one that nobody has read yet stays quiet (tools/deps_reviewed.json)
  if (c.vuln) return ` <span class="deps-check" title="${tr("部品の告知が届いています。影響があるかはまだ確かめていません")}">${tr("確認待ち {0}", { 0: c.vuln })}</span>`;
  if (c.update) return ` <span class="deps-up" title="${tr("上げられる部品があります")}">↑${c.update}</span>`;
  return "";
}
function depsSection() {
  if (!SERVED) return "";
  const lab = { affected: [tr("脆弱性あり"), "bad"], vuln: [tr("確認待ち"), "wait"], update: [tr("更新可能"), "up"], major: [tr("大きな更新（要確認）"), "up"], wait: [tr("更新待機中"), "wait"], unknown: [tr("未確認"), "wait"], ok: [tr("最新版"), "ok"] };
  const d = DEPS;
  const order = { vuln: 0, unknown: 1, update: 2, major: 3, wait: 4, ok: 5 };
  const advisory = (v) => `<small>${v.part ? tr("中の {0}: ", { 0: esc(`${v.part} ${v.part_version}`) }) : ""}${esc(v.id)} ${esc(v.severity || "")} ${esc(v.summary)}${v.fixed ? tr("（{0} で修正）", { 0: esc(v.fixed) }) : ""}${v.reason ? `<br>${esc(v.reason)}` : ""}${v.auto ? ` ${tr("（AI が自動で確認）")}` : ""}</small>`;
  const items = d?.items?.slice().sort((a, b) => (order[a.status] ?? 6) - (order[b.status] ?? 6)) || [];
  const body = !d ? `<p class="dev-note">${tr("調べています…")}</p>`
    : d.error ? `<p class="dev-note deps-bad">${esc(d.error)}</p>`
    : `<ul class="dev-list">${items.map((i) => {
      const [label, tone] = lab[i.vulns?.some((v) => v.affected) ? "affected" : i.status] || ["", ""];
      const next = i.status === "update" ? i.same : ["major", "vuln"].includes(i.status) ? i.latest : null;
      return `<li class="dev-row">
        <div class="dev-row-head dev-dep-head">
          <strong>${esc(tr(i.label || i.name))}</strong>
          <span><code>${esc(i.version)}</code>${next ? ` → <code>${esc(next)}</code>` : ""}</span>
          ${label ? `<span class="dev-status ${tone}">${label}</span>` : ""}</div>
        ${(i.vulns || []).slice(0, 3).map(advisory).join("")}
        ${i.vulns?.length > 3 ? `<details class="dev-note"><summary>${tr("ほか {0} 件", { 0: i.vulns.length - 3 })}</summary>${i.vulns.slice(3).map(advisory).join("")}</details>` : ""}
        ${i.reviewed?.length ? `<details class="dev-note" data-detail-key="reviewed ${esc(i.name)}"><summary>${tr("読んで対応不要と確かめた告知 {0} 件", { 0: i.reviewed.length })}</summary>${i.reviewed.map(advisory).join("")}</details>` : ""}
        ${i.unchecked?.length ? `<small>${tr("中の部品で未確認: {0}", { 0: esc(i.unchecked.map((x) => tr(x)).join(tr("、"))) })}</small>` : ""}
        ${(i.held || []).map((h) => `<small>${esc(h.version)}: ${h.reason === "取り下げ" ? tr("取り下げられた版なので使いません") : h.age != null ? tr("出てから{0}日（{1}日たってから上げる）", { 0: h.age, 1: h.age + h.days_left }) : esc(h.note)}</small>`).join("")}
        ${i.status !== "ok" && i.how ? `<small>${tr("上げ方: {0}", { 0: esc(tr(i.how)) })}</small>` : ""}</li>`;
    }).join("")}</ul>`;
  const checked = d?.checked_at ? tr("最終確認：{0}", { 0: esc(agoText(d.checked_at)) }) : "";
  const n = d?.counts?.update || 0;
  return `<section class="dev-section deps-sec">
    <div class="dev-section-head"><h3>${tr("使っている部品（版と脆弱性）")}</h3>
      <div class="dev-actions">${DSUI.refresh(tr("今すぐ調べる"), { data: { depsCheck: "" }, busy: DEPS_BUSY })}
      ${n ? `<button class="btn sm primary" data-deps-update ${DEPS_BUSY ? "disabled" : ""} title="${tr("画面のライブラリを、同じ大きな版の中の最新に上げる")}">${tr("上げる（{0}件）", { 0: n })}</button>` : ""}</div></div>
    ${body}
    <div class="dev-check-meta">
      ${checked ? `<span>${checked}</span>` : ""}
      <button type="button" class="btn sm" data-dev-help="check" aria-haspopup="dialog">${tr("確認ルール")}</button>
    </div></section>`;
}
async function depsAction(kind) {
  if (DEPS_BUSY) return; DEPS_BUSY = true; refreshDeveloperViews();
  try {
    if (kind === "check") await loadDeps(true);
    else { const r = await api("/api/deps", { action: "update" }); DEPS = r.status; toast(r.done.length ? tr("上げました: {0}。再読み込みします", { 0: r.done.join("、") }) : tr("上げるものはありませんでした")); if (r.done.length) setTimeout(() => location.reload(), 1500); }
  } catch (e) { toast(tr("できませんでした: {error}", { error: e.message }), "err"); }
  DEPS_BUSY = false; renderChrome(); refreshDeveloperViews();
}
document.addEventListener("click", (e) => { const el = e.target instanceof Element && e.target.closest("[data-deps-check],[data-deps-update]"); if (el) depsAction(el.matches("[data-deps-check]") ? "check" : "update"); });

// 設定の「アプリ情報」→ ライセンス: 本体の LICENSE と THIRD_PARTY_NOTICES.md。表の `app/vendor/…` は、そのライセンス文を開くリンクにする
async function openLicenses() {
  let j;
  try { j = await apiGet("/api/licenses"); } catch (e) { toast(tr("読み込めませんでした: {msg}", { msg: e.message }), "err"); return; }
  const box = document.createElement("div");
  box.innerHTML = DOMPurify.sanitize(marked.parse(j.notices || "", { gfm: true }), { ADD_ATTR: ["target"] });
  box.querySelectorAll("a[href]").forEach((a) => {   // 本体の中の場所へのリンク: 部品のライセンス文は /vendor/ に、本体の LICENSE は下の欄へ
    const h = a.getAttribute("href");
    if (h === "LICENSE") { a.setAttribute("href", "#"); a.onclick = (e) => { e.preventDefault(); document.querySelector(".licenses-pre")?.scrollIntoView({ behavior: "smooth" }); }; return; }
    if (h.startsWith("app/vendor/")) a.setAttribute("href", "/" + h.slice(4));
    a.target = "_blank"; a.rel = "noopener";
  });
  box.querySelectorAll("code").forEach((c) => {
    const m = c.textContent.match(/^app\/vendor\/([\w.\-/]+)$/);
    if (m) c.outerHTML = `<a class="inline-link" href="/vendor/${esc(m[1])}" target="_blank" rel="noopener"><code>${esc(c.textContent)}</code></a>`;
  });
  openDrawer(`<div class="task-top"><span class="task-id">DAYSHIRUBE</span></div>
    <h2 class="d-title">${tr("ライセンス")}</h2>
    <div class="d-sec md-body licenses-body">${box.innerHTML}</div>
    <div class="d-sec"><h4>DayShirube</h4><pre class="licenses-pre">${esc(j.license || "")}</pre></div>`);
}
