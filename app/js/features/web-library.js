/* Bridge — bookmarks, history and site data for the right-panel Web
 * Plain JS (no build). Loaded after chat-web.js / chat-web-native.js; top-level names are shared across files.
 * Server: tools/web_library.py (/api/web-library; this PC's screen only). Bookmarks live in data/bookmarks.yaml,
 * history in .bridge/web_history.json. Site data (cookies, storage) is listed and deleted by the Mac app
 * (op "sites" / "forgetSites" in tools/mac_desktop/DayShirube.swift), so that part shows only in the app.
 * Saved passwords are kept by the Mac app in the keychain; the screen only sees sites and user names (op "passwords"). */
"use strict";

const WEBLIB = { bookmarks: [], history: [], loaded: false, tab: "bookmarks", q: "", sites: null, passwords: null };
const webLibSent = new Map();   // url -> title already recorded (avoid posting the same visit again)
const webLibNative = () => typeof WEB_NATIVE !== "undefined" && WEB_NATIVE;
const webLibHost = (u) => { try { return new URL(u).host; } catch { return ""; } };
const webLibMarked = (u) => WEBLIB.bookmarks.some((b) => b.url === u);

async function webLibLoad() {
  if (!SERVED) return;
  try { Object.assign(WEBLIB, await apiGet("/api/web-library"), { loaded: true }); webLibRefresh(); } catch { /* the server may be older */ }
}
async function webLibPost(body) {
  const r = await api("/api/web-library", body);
  WEBLIB.bookmarks = r.bookmarks || []; WEBLIB.history = r.history || [];
  webLibRefresh();
  document.dispatchEvent(new Event("web-library-changed"));
}

// A page was shown: keep it in the history (not DayShirube's own screen)
function webLibVisit(url, title) {
  if (!SERVED || !url) return;
  let u; try { u = new URL(url); } catch { return; }
  if (!/^https?:$/.test(u.protocol) || u.origin === location.origin) return;
  title = String(title || "").trim();
  if (webLibSent.has(u.href) && (webLibSent.get(u.href) === title || !title)) return;
  webLibSent.set(u.href, title);
  if (webLibSent.size > 300) webLibSent.delete(webLibSent.keys().next().value);
  api("/api/web-library", { action: "visit", url: u.href, title }).then((r) => {
    WEBLIB.bookmarks = r.bookmarks || WEBLIB.bookmarks; WEBLIB.history = r.history || WEBLIB.history;
    if (WEBLIB.tab === "history") webLibRefresh();
    document.dispatchEvent(new Event("web-library-visited"));
  }).catch(() => { /* history is best effort */ });
}

// ---- the star in the Web bar ----
function webLibStarBtn(href) {
  if (!SERVED) return "";
  const on = webLibMarked(href);
  return `<button type="button" class="icon-btn sm web-star${on ? " on" : ""}" data-web-star aria-pressed="${on}" aria-label="${tr("ブックマーク")}" title="${on ? tr("ブックマークから外す") : tr("ブックマークに追加")}">${I.star}</button>`;
}
function webLibStarSync() {
  document.querySelectorAll('.chp-view[data-chp="web"] [data-web-star]').forEach((b) => {
    const on = webLibMarked(b.closest(".chp-view").dataset.url);
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    b.title = on ? tr("ブックマークから外す") : tr("ブックマークに追加");
  });
}
document.addEventListener("click", async (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-web-star]"); if (!b) return;
  e.preventDefault();
  const v = b.closest(".chp-view"), url = v?.dataset.url; if (!url) return;
  const on = webLibMarked(url);
  try {
    await webLibPost(on ? { action: "unbookmark", url } : { action: "bookmark", url, title: v.dataset.title || "" });
    toast(on ? tr("ブックマークから外しました") : tr("ブックマークに追加しました"));
  } catch (err) { toast(tr("ブックマークを保存できませんでした") + ": " + err.message, "err"); }
});

// ---- the "new tab" page: bookmarks, and matches while typing ----
function webLibHomeHtml() {
  if (!SERVED) return "";
  const list = WEBLIB.bookmarks.slice(0, 12);
  return `<div class="wl-home"><div class="chp-h wl-home-h">${tr("ブックマーク")}<button type="button" class="wl-all" data-chp-open="weblib">${tr("すべて・履歴")}</button></div>${list.length
    ? `<div class="chp-screens">${list.map((x) => `<button type="button" class="chp-scr" data-wl-open="${esc(x.url)}" title="${esc(x.url)}">${I.star}<span>${esc(x.title || webLibHost(x.url))}</span></button>`).join("")}</div>`
    : `<p class="sub wl-empty">${tr("Web のページの ☆ で追加できます")}</p>`}</div>`;
}
function webLibHits(q) {
  q = q.trim().toLowerCase(); if (!q || !SERVED) return "";
  const seen = new Set(), out = [];
  const add = (x, star) => {
    if (seen.has(x.url) || out.length >= 6) return;
    if (!(x.title || "").toLowerCase().includes(q) && !x.url.toLowerCase().includes(q)) return;
    seen.add(x.url);
    out.push(`<button type="button" class="chat-pick-opt chat-doc-row" data-wl-open="${esc(x.url)}">${star ? I.star : I.clock}<span><b>${esc(x.title || webLibHost(x.url))}</b><small>${esc(x.url)}</small></span></button>`);
  };
  WEBLIB.bookmarks.forEach((x) => add(x, true));
  WEBLIB.history.forEach((x) => add(x, false));
  return out.join("");
}

// ---- the "bookmarks and history" tab ----
function webLibWhen(s) {
  const d = new Date(s); if (isNaN(d)) return "";
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString(uiLanguage, { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString(uiLanguage, { month: "short", day: "numeric" });
}
function webLibRow(x, kind) {
  const sub = kind === "history" ? `${webLibHost(x.url)} · ${webLibWhen(x.at)}` : webLibHost(x.url);
  return `<div class="wl-row"><button type="button" class="wl-open" data-wl-open="${esc(x.url)}" title="${esc(x.url)}">${kind === "bookmarks" ? I.star : I.globe}<span><b>${esc(x.title || webLibHost(x.url))}</b><small>${esc(sub)}</small></span></button>
    <button type="button" class="icon-btn sm" data-wl-del="${kind}" data-url="${esc(x.url)}" aria-label="${tr("削除")}" title="${kind === "bookmarks" ? tr("ブックマークから外す") : tr("履歴から消す")}">${I.trash}</button></div>`;
}
function webLibSiteRow(s) {
  const kinds = [s.cookies && "Cookie", s.storage && tr("保存データ"), s.cache && tr("キャッシュ")].filter(Boolean).join(" · ");
  return `<div class="wl-row"><span class="wl-open">${I.globe}<span><b>${esc(s.host)}</b><small>${esc(kinds)}</small></span></span>
    <button type="button" class="btn sm" data-wl-forget="${esc(s.host)}">${tr("削除")}</button></div>`;
}
function webLibBody() {
  const q = WEBLIB.q.trim().toLowerCase(), tab = WEBLIB.tab;
  const hit = (x) => !q || (x.title || "").toLowerCase().includes(q) || (x.url || x.host || "").toLowerCase().includes(q);
  if (tab === "sites") {
    if (!WEBLIB.sites) return `<p class="sub chp-none">${tr("読み込み中…")}</p>`;
    const list = WEBLIB.sites.filter((s) => !q || s.host.toLowerCase().includes(q)).sort((a, b) => a.host.localeCompare(b.host));
    return `<div class="wl-head"><span class="sub">${tr("削除すると、そのサイトからログアウトします。")}</span>${WEBLIB.sites.length ? `<button type="button" class="btn sm danger" data-wl-forget-all>${tr("すべて削除")}</button>` : ""}</div>`
      + (list.length ? list.map(webLibSiteRow).join("") : `<p class="sub chp-none">${tr("データを残しているサイトはありません")}</p>`);
  }
  if (tab === "passwords") {
    const P = WEBLIB.passwords;
    if (!P) return `<p class="sub chp-none">${tr("読み込み中…")}</p>`;
    const items = P.items.filter((x) => !q || x.host.toLowerCase().includes(q) || x.account.toLowerCase().includes(q));
    const never = P.never.filter((h) => !q || h.toLowerCase().includes(q));
    return `<div class="wl-head"><span class="sub">${tr("Mac のキーチェーンに保存。入力は Web のバーの鍵から（Touch ID で確認）")}</span><button type="button" class="btn sm" data-wl-pwapp>${tr("パスワードアプリを開く")}</button></div>`
      + (items.length ? items.map((x) => `<div class="wl-row"><span class="wl-open">${I.key}<span><b>${esc(x.host)}</b><small>${esc(x.account || tr("（ユーザー名なし）"))}</small></span></span>
        <button type="button" class="btn sm" data-wl-pwdel="${esc(x.host)}" data-account="${esc(x.account)}">${tr("削除")}</button></div>`).join("") : `<p class="sub chp-none">${tr("保存したパスワードはありません。ログインすると保存するか聞きます")}</p>`)
      + (never.length ? `<div class="chp-h">${tr("保存しないサイト")}</div>` + never.map((h) => `<div class="wl-row"><span class="wl-open">${I.globe}<span><b>${esc(h)}</b></span></span><button type="button" class="btn sm" data-wl-allow="${esc(h)}">${tr("保存を許可する")}</button></div>`).join("") : "");
  }
  if (tab === "history") {
    const list = WEBLIB.history.filter(hit).slice(0, 300);
    return `<div class="wl-head"><span class="sub">${tr("右パネルで開いたページ（新しい順）")}</span>${WEBLIB.history.length ? `<button type="button" class="btn sm" data-wl-clear>${tr("履歴をすべて消す")}</button>` : ""}</div>`
      + (list.length ? list.map((x) => webLibRow(x, "history")).join("") : `<p class="sub chp-none">${tr("履歴はありません")}</p>`);
  }
  const list = WEBLIB.bookmarks.filter(hit);
  return list.length ? list.map((x) => webLibRow(x, "bookmarks")).join("") : `<p class="sub chp-none">${tr("Web のページの ☆ で追加できます")}</p>`;
}
function webLibHtml() {
  const tabs = [["bookmarks", tr("ブックマーク")], ["history", tr("履歴")], ...(webLibNative() ? [["passwords", tr("パスワード")], ["sites", tr("サイトのデータ")]] : [])];
  if (!tabs.some(([k]) => k === WEBLIB.tab)) WEBLIB.tab = "bookmarks";
  return chpShell("weblib", tr("ブックマークと履歴"), `<div class="wl">
    <div class="wl-bar"><div class="seg" role="tablist">${tabs.map(([k, n]) => `<button type="button" role="tab" class="${WEBLIB.tab === k ? "on" : ""}" aria-selected="${WEBLIB.tab === k}" data-wl-tab="${k}">${n}</button>`).join("")}</div>
      <label class="chp-search wl-q">${I.search}<input type="search" data-wl-q value="${esc(WEBLIB.q)}" placeholder="${tr("絞り込む")}" aria-label="${tr("絞り込む")}" autocomplete="off"></label></div>
    <div class="wl-list">${webLibBody()}</div></div>`);
}
function webLibShow(from) {
  chpShow(webLibHtml(), from);
  if (!WEBLIB.loaded) webLibLoad();
  if (WEBLIB.tab === "sites") webLibAskSites();
  if (WEBLIB.tab === "passwords") webLibPost2({ op: "passwords" });
}
// A message to the Mac app (passwords and site data are handled there)
function webLibPost2(m) { try { window.webkit.messageHandlers.dsWeb.postMessage(m); } catch { /* not in the app, or it is closing */ } }
function webLibAskSites() {
  if (!webLibNative()) return;
  try { window.webkit.messageHandlers.dsWeb.postMessage({ op: "sites" }); } catch { /* the app is closing */ }
}
// Redraw what is on screen after the data changed
function webLibRefresh() {
  webLibStarSync();
  const list = drawer.querySelector('.chp-view[data-chp="weblib"] .wl-list'); if (list) list.innerHTML = webLibBody();
  const home = drawer.querySelector('.chp-view[data-chp="home"] .wl-home'); if (home) home.outerHTML = webLibHomeHtml();
}

function webPasswordButton(creation) {
  if (creation?.token && typeof PasswordVault !== "undefined" && PasswordVault.state.exists) {
    const label = esc(tr("パスワードを作成"));
    return `<button type="button" class="btn sm pw-create" data-web-pw="${esc(creation.token)}" aria-label="${label}" title="${label}">${I.key}<span>${esc(tr("生成"))}</span></button>`;
  }
  return `<button type="button" class="icon-btn sm" data-web-pw aria-label="${tr("パスワードを入力")}" title="${tr("保存したパスワードを入力")}">${I.key}</button>`;
}

if (webLibNative() && window.DayShirubeHost) {
  DayShirubeHost.webSites = (list) => { WEBLIB.sites = Array.isArray(list) ? list : []; webLibRefresh(); };
  DayShirubeHost.webSitesGone = (n) => { toast(tr("{0} 件のサイトのデータを削除しました", { 0: n })); webLibAskSites(); };
  DayShirubeHost.webPasswords = (r) => { WEBLIB.passwords = { items: Array.isArray(r?.items) ? r.items : [], never: Array.isArray(r?.never) ? r.never : [] }; webLibRefresh(); };
  DayShirubeHost.webPwSaved = (host) => { toast(tr("{0} のパスワードを保存しました", { 0: host })); if (WEBLIB.tab === "passwords") webLibPost2({ op: "passwords" }); };
  DayShirubeHost.webPwNone = (host) => toast(host ? tr("{0} の保存したパスワードはありません", { 0: host }) : tr("このページでは入力できません"), "ok",
    { label: tr("パスワードアプリを開く"), icon: I.key, run: () => webLibPost2({ op: "openPasswords" }) });
  // The key button in the Web bar
  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-web-pw]"); const v = b && b.closest('.chp-view[data-chp="web"]');
    if (!v) return;
    e.preventDefault();
    const id = v.dataset.wid, offer = WEBS.get(id)?.creation;
    if (b.dataset.webPw && b.dataset.webPw !== offer?.token) return;
    if (typeof PasswordVault === "undefined" || !PasswordVault.fill(id, b.dataset.webPw ? offer : null)) webLibPost2({ op: "fillPassword", id });
  });
}

document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element && e.target; if (!el || !drawer.contains(el)) return;
  let b;
  if ((b = el.closest("[data-wl-open]"))) {
    e.preventDefault();
    const u = chatWebUrl(b.dataset.wlOpen), x = WEBLIB.bookmarks.find((y) => y.url === b.dataset.wlOpen);
    if (u) chatOpenWeb(u, x?.title || u.host, b);
    return;
  }
  if ((b = el.closest("[data-wl-tab]"))) {
    e.preventDefault(); WEBLIB.tab = b.dataset.wlTab;
    b.parentElement.querySelectorAll("button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-selected", String(x === b)); });
    if (WEBLIB.tab === "sites") { WEBLIB.sites = null; webLibAskSites(); }
    if (WEBLIB.tab === "passwords") { WEBLIB.passwords = null; webLibPost2({ op: "passwords" }); }
    webLibRefresh(); return;
  }
  try {
    if ((b = el.closest("[data-wl-del]"))) {
      e.preventDefault();
      await webLibPost({ action: b.dataset.wlDel === "bookmarks" ? "unbookmark" : "forget", url: b.dataset.url });
    } else if (el.closest("[data-wl-pwapp]")) {
      e.preventDefault(); webLibPost2({ op: "openPasswords" });
    } else if ((b = el.closest("[data-wl-pwdel]"))) {
      e.preventDefault();
      if (!await askOk(tr("{0} の保存したパスワードを削除しますか？（{1}）", { 0: b.dataset.wlPwdel, 1: b.dataset.account || tr("（ユーザー名なし）") }))) return;
      webLibPost2({ op: "forgetPassword", host: b.dataset.wlPwdel, account: b.dataset.account });
    } else if ((b = el.closest("[data-wl-allow]"))) {
      e.preventDefault(); webLibPost2({ op: "allowSave", host: b.dataset.wlAllow });
    } else if (el.closest("[data-wl-clear]")) {
      e.preventDefault();
      if (!await askOk(tr("履歴をすべて削除しますか？"))) return;
      await webLibPost({ action: "clear_history" }); webLibSent.clear();
    } else if ((b = el.closest("[data-wl-forget]"))) {
      e.preventDefault();
      if (!await askOk(tr("{0} のデータを削除しますか？（このサイトからログアウトします）", { 0: b.dataset.wlForget }))) return;
      window.webkit.messageHandlers.dsWeb.postMessage({ op: "forgetSites", hosts: [b.dataset.wlForget] });
    } else if (el.closest("[data-wl-forget-all]")) {
      e.preventDefault();
      if (!await askOk(tr("すべてのサイトのデータを削除しますか？（右パネルで開いたサイトから、すべてログアウトします）"))) return;
      window.webkit.messageHandlers.dsWeb.postMessage({ op: "forgetSites", all: true });
    }
  } catch (err) { toast(err.message, "err"); }
});
document.addEventListener("input", (e) => {
  const q = e.target.closest?.("[data-wl-q]"); if (!q) return;
  WEBLIB.q = q.value; const list = drawer.querySelector('.chp-view[data-chp="weblib"] .wl-list'); if (list) list.innerHTML = webLibBody();
});

if (SERVED) setTimeout(webLibLoad, 1500);
