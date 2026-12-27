/* Bridge — チャットの右パネルの Web
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * サーバーは tools/web_fetch.py（/api/web。この PC の画面からだけ）。 */
"use strict";

// ================= 右の列で Web のページを見る =================
// 先にサーバーでページを取り、埋め込みを許すサイトはそのまま（iframe）、断るサイトは本文だけを読みやすく出す（DOMPurify を通す）。
// タブごとに行き来の履歴（戻る・進む）を持つ。読みやすい表示の中のリンクは、同じタブで開く。
// PDF と、埋め込みを断ると分かっているサイト・ログインの画面は、ブラウザの別ウィンドウで開く。
// 検索は、サーバーが Bing の結果を読んで返し（/api/web?q=）、右のタブに一覧で出す。結果のリンクも同じタブで開く。
const WEBS = new Map();
let webSeq = 0;
const WEB_SEPARATE = ["www.e-tax.nta.go.jp", "trademark.justia.com", "trademarks.justia.com"];
const WEB_SEARCH = "https://www.bing.com/search?setlang=ja&cc=JP&q=";
// 検索サイト（Google・Bing・DuckDuckGo・Yahoo! 検索）。埋め込みを断るので、結果のページは右のタブの一覧に、入口（トップ）は検索欄に置き換える
const WEB_ENGINES = /^(www\.)?(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.(co\.jp|com))$/i;
const webIsEngine = (u) => WEB_ENGINES.test(u.hostname);
const webIsSearch = (u) => webIsEngine(u) && (u.searchParams.get("q") || u.searchParams.get("p") || "").trim();
const webIsEngineHome = (u) => webIsEngine(u) && /^\/(webhp|search)?$/.test(u.pathname);
// ログインの画面（tools/web_fetch.py の is_login と同じ見分け方）。埋め込みを断るうえクッキーが要るので、右のタブでは開けない
const WEB_LOGIN_HOSTS = ["ciamlogin.com", "b2clogin.com", "login.microsoftonline.com", "login.live.com", "accounts.google.com", "appleid.apple.com", "okta.com", "auth0.com", "onelogin.com"];
const webIsLogin = (u) => WEB_LOGIN_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith("." + h))
  || /\/(oauth2?|openid-connect|saml2?)\/|\/authorize\b|\/(auth\/)?(login|signin|sign-in|sso)(?=\/|\.|$)/i.test(u.pathname);
const webShown = (wid) => !!drawer.querySelector(`.chp-view[data-chp="web"][data-wid="${CSS.escape(wid)}"]`);

// 出典の「右に開く」・右パネルの URL 欄・タブから
async function chatOpenWeb(url, label, from, wid) { return webGo(url, { label, from, wid }); }

// Reading links use the same viewer as sources. Explicit launches, payments and
// modified clicks still belong to the system browser.
document.addEventListener("click", (e) => {
  if (!SERVED || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  const a = e.target.closest?.("a[data-about-page], a[data-read-page], .memo-body a[href]");
  if (!a || !/^https?:\/\//i.test(a.getAttribute("href"))) return;
  const url = chatWebUrl(a.href);
  if (!url) return;
  e.preventDefault();
  const dialog = a.closest("dialog");
  if (dialog?.open) dialog.close();
  webGo(url, { label: (a.querySelector("span") || a).textContent.trim(), from: a, reading: true });
});

async function webGo(url, { label = "", from = null, wid = "", push = true, mode = null, reading = false } = {}) {
  const current = chatPanelOpening();
  if (!await docEditLeaveOk() || !current()) return;   // outside the chat screen it opens in the center (settings-about.js)
  if (wid.startsWith("wb") && !WEBS.has(wid)) return;
  wid = wid || "w" + ++webSeq;
  const W = WEBS.get(wid) || { hist: [], i: -1 };
  WEBS.set(wid, W);
  if (push) { W.hist = W.hist.slice(0, W.i + 1); W.hist.push(url.href); W.i = W.hist.length - 1; }
  if (W.browser && W.url !== url.href) W.scroll = 0;
  Object.assign(W, { url: url.href, label: label || (W.browser ? "" : W.label) || "", mode, info: null, read: null, title: "", creation: null, seq: (W.seq || 0) + 1 });
  const seq = W.seq;
  if (typeof webNativeOk === "function" && webNativeOk(url)) {   // The desktop app overlays the native page on the right panel.
    W.info = { native: true }; W.read = null; W.mode = "native";
    webRender(wid, "native", from); return;
  }
  const separate = url.origin !== location.origin && (/\.pdf$/i.test(url.pathname) || WEB_SEPARATE.includes(url.hostname) || webIsLogin(url));
  if (separate) W.info = { login: webIsLogin(url) };
  webRender(wid, separate ? "separate" : "loading", from);
  if (separate) { if (!reading) chatOpenWebWindow(url); return; }
  const q = webIsSearch(url);
  if (q) {
    let result;
    try { result = await apiGet("/api/web?q=" + encodeURIComponent(q)); } catch (e) { result = { q, error: e.message, results: [] }; }
    if (!current() || W.seq !== seq || WEBS.get(wid) !== W || (!W.browser && (!webShown(wid) || !drawer.classList.contains("open")))) return;
    W.info = result;
    W.title = tr("「{0}」の検索結果", { 0: q }); W.read = null; W.mode = "search";
    webRender(wid, "search"); return;
  }
  if (webIsEngineHome(url)) { W.info = { home: true }; W.title = tr("Web で検索"); W.mode = "search"; webRender(wid, "search"); return; }
  if (url.origin === location.origin) W.info = { local: true, frame_ok: true };
  else {
    let result;
    try { result = await apiGet("/api/web?url=" + encodeURIComponent(url.href)); }
    catch (e) { result = { error: e.message, frame_ok: true }; }   // 取れなくても、まず埋め込みで試す
    if (W.seq !== seq) return;
    W.info = result;
  }
  if (!current() || W.seq !== seq || WEBS.get(wid) !== W || (!W.browser && (!webShown(wid) || !drawer.classList.contains("open")))) return;
  if (W.info.url && W.info.url !== W.url) { W.url = W.info.url; W.hist[W.i] = W.url; }   // 転送された先
  if (W.info.login) { webRender(wid, "separate"); return; }   // 転送の先がログインの画面だった（押してもらって別ウィンドウへ）
  if (W.info.html) W.read = webReader(W.info.html, W.url);
  W.title = W.read?.title || "";
  W.mode = mode || (W.info.frame_ok || !W.read ? "page" : "read");
  webRender(wid, W.mode);
}

// 本文だけを取り出す（記事・main があればそこ）。リンク・画像は絶対アドレスに直し、DOMPurify でスクリプトなどを外す
function webReader(html, base) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const title = (doc.querySelector("meta[property='og:title']")?.content || doc.title || "").trim();
  const root = doc.querySelector("article") || doc.querySelector("main, [role=main]") || doc.body;
  if (!root) return { title, html: "" };
  root.querySelectorAll("script, style, noscript, iframe, object, embed, form, nav, aside, footer, svg, canvas, button, input, select, textarea, dialog, template, [aria-hidden=true], [hidden]").forEach((e) => e.remove());
  if (root === doc.body) root.querySelectorAll("header").forEach((e) => e.remove());
  const abs = (v) => { try { return new URL(v, base).href; } catch { return ""; } };
  root.querySelectorAll("a[href]").forEach((a) => { const h = a.getAttribute("href"); if (!h.startsWith("#")) { a.setAttribute("href", abs(h)); a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); } });
  root.querySelectorAll("img").forEach((img) => {
    const src = img.getAttribute("data-src") || img.getAttribute("src") || "";
    if (!src || src.startsWith("data:")) { img.remove(); return; }
    img.setAttribute("src", abs(src)); img.removeAttribute("srcset"); img.setAttribute("loading", "lazy"); img.setAttribute("referrerpolicy", "no-referrer");
  });
  const clean = DOMPurify.sanitize(root.innerHTML, { ALLOW_DATA_ATTR: false, FORBID_ATTR: ["style", "class", "id", "width", "height"], ALLOWED_URI_REGEXP: /^(?:https?:|#)/i, ADD_ATTR: ["target"] });
  return { title, html: clean };
}

function webRender(wid, state, from) {
  const W = WEBS.get(wid); if (!W) return;
  let url; try { url = new URL(W.url); } catch { return; }
  const href = esc(url.href), name = W.title || W.label || url.host;
  const openWindow = `<a class="btn sm" href="${href}" target="_blank" rel="noopener noreferrer" data-chat-web-window>${tr("{0}右の別ウィンドウで開く", { 0: I.expand })}</a>`;
  const info = W.info || {};
  let body;
  if (state === "separate") body = `<div class="chat-web-unavailable"><h2>${esc(W.label || url.host)}</h2><p>${esc(url.host)}</p><p>${info.login ? tr("ログインの画面は右のタブでは開けないので、ブラウザの別ウィンドウで開きます。") : tr("このページは右側の別ウィンドウで開きます。")}</p>${openWindow}</div>`;
  else if (state === "search") body = `<article class="md-body chp-reader chp-results"><h1>${esc(W.title)}</h1>${info.home
    ? `<form class="chp-search-form" data-web-search><input name="q" type="search" placeholder="${tr("検索する言葉")}" aria-label="${tr("検索する言葉")}" enterkeyhint="search" autocomplete="off"><button class="btn primary" type="submit">${I.search}${tr("検索")}</button></form>`
    : info.error
    ? `<p class="sub">${esc(info.error)}</p><div class="chat-web-hint">${openWindow}</div>`
    : (info.results || []).map((x) => { let host = ""; try { host = new URL(x.url).host; } catch { /* 表示だけ */ }
      return `<section class="chp-result"><a href="${esc(x.url)}">${esc(x.title || x.url)}</a><small class="sub">${esc(host)}</small>${x.snippet ? `<p>${esc(x.snippet)}</p>` : ""}</section>`; }).join("")}</article>`;
  else if (state === "native") body = `<div class="chat-web-native sub">${loadingNote(tr("読み込み中…"))}</div>`;
  else if (state === "loading") body = loadingShape("list");
  else if (state === "read") body = `<div class="chat-web-hint">${info.frame_ok ? "" : `<span class="sub">${tr("このサイトはほかのページへの埋め込みを断っているので、本文だけを表示しています。")}</span>`}${openWindow}</div>
    <article class="md-body chp-reader">${W.read?.title ? `<h1>${esc(W.read.title)}</h1>` : ""}${W.read?.html || `<p class="sub">${tr("本文を取り出せませんでした")}</p>`}</article>`;
  else {
    const same = url.origin === location.origin;   // DayShirube 自身は、画面の中身に触れないよう切り離す
    const hint = info.local || info.html ? "" : `<div class="chat-web-hint"><span class="sub">${info.error ? esc(info.error) + " " : ""}${tr("サイトの制限などで表示されないときは")}</span>${openWindow}</div>`;   // 埋め込めると確かめられなかったときだけ
    body = `${hint}
      <iframe class="pdf-view chat-web-frame" src="${href}" title="${esc(name)}" sandbox="allow-scripts ${same ? "" : "allow-same-origin "}allow-forms allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>`;
  }
  const canRead = !!W.read && state !== "separate";
  const seg = canRead ? segBar("data-web-mode", [["page", tr("ページ")], ["read", tr("本文")]], state, { label: tr("表示"), cls: "chp-web-mode" }) : "";
  const html = `<div class="mdoc chp-view chat-web-doc" data-chp="web" data-wid="${esc(wid)}" data-url="${href}" data-title="${esc(name)}">
    <div class="mdoc-bar chp-webbar"${state === "native" ? " data-tip-above" : ""}>
      ${iconBtn(I.left, tr("戻る"), `data-web-back ${(W.nav ? W.nav.canBack : W.i > 0) ? "" : "disabled"}`)}
      ${iconBtn(I.right, tr("進む"), `data-web-fwd ${(W.nav ? W.nav.canForward : W.i < W.hist.length - 1) ? "" : "disabled"}`)}
      ${iconBtn(I.refresh, tr("読み込み直す"), "data-web-reload")}
      <form class="chp-addr" data-web-addr><input name="u" value="${href}" aria-label="${tr("アドレス")}" spellcheck="false" autocomplete="off" enterkeyhint="go"></form>
      ${state === "native" ? `<form class="chp-find" data-web-find hidden><input name="q" type="search" placeholder="${tr("ページ内を検索")}" aria-label="${tr("ページ内を検索")}" autocomplete="off" spellcheck="false"><span class="sub" data-web-found></span>${closeBtn('data-web-find-close')}</form>` : ""}
      ${seg}
      <span class="mdoc-path" title="${href}" hidden><bdi>${esc(url.host)}</bdi></span>
      ${state === "native" ? `${iconBtn(I.note, tr("メモに切り抜く"), "data-web-clip", { tip: tr("メモに切り抜く（選択中ならその部分）") })}` : ""}
      ${state === "native" ? `${iconBtn(I.spark, tr("このページを AI に渡す"), "data-web-ai", { tip: tr("このページを AI に渡す（選択中ならその部分）") })}` : ""}
      ${state === "separate" || typeof webLibStarBtn !== "function" ? "" : webLibStarBtn(url.href)}
      ${state === "native" ? webPasswordButton(W.creation) : ""}
      ${iconBtn(I.link, tr("別タブで開く"), "", { href: url.href, tip: tr("ブラウザの別タブで開く") })}
      ${chatDockBtn()}
      ${closeBtn('data-doc-close', { cls: "sm mdoc-close", escKey: true })}
    </div>
    ${body}
  </div>`;
  if (W.browser) {
    W.browser.render(html);
    if (state === "page" || state === "read") webLibVisit(url.href, W.title);
    return;
  }
  DOCS.cur = null; DOCS.stack = [];
  if (typeof codeDispose === "function") codeDispose();
  CHD.on = true;
  openDrawer(html, drawer.classList.contains("open") && drawer.classList.contains("dock"), { center: true, from, focus: false });
  if ((state === "page" || state === "read") && typeof webLibVisit === "function") webLibVisit(url.href, W.title);   // history (web-library.js)
  if (state === "search" && info.home) drawer.querySelector(`.chp-view[data-wid="${CSS.escape(wid)}"] [data-web-search] input`)?.focus();
}

// 検索: 右のタブに結果の一覧を出す
function webSearch(q, wid, from) { return webGo(new URL((typeof WEB_NATIVE !== "undefined" && WEB_NATIVE ? WEB_SEARCH_NATIVE : WEB_SEARCH) + encodeURIComponent(q)), { wid, from, label: q }); }
// AI に調べてもらう: 入力欄に頼み方を入れる（送るのは本人）
function webAskAi(q) {
  const box = $(".chat-main.on .chat-input") || $(".chat-input"); if (!box) return;
  box.value = tr("「{0}」について Web で調べて、出典つきで教えて", { 0: q });
  box.dispatchEvent(new Event("input", { bubbles: true })); box.focus();
}

document.addEventListener("click", (e) => {
  const el = e.target instanceof Element && e.target; if (!el || (!drawer.contains(el) && !el.closest(".wb-page"))) return;
  const view = el.closest('.chp-view[data-chp="web"]'); if (!view) return;
  const wid = view.dataset.wid, W = WEBS.get(wid); if (!W) return;
  let b;
  if ((b = el.closest("[data-web-back],[data-web-fwd]"))) {
    e.preventDefault(); W.i += b.matches("[data-web-back]") ? -1 : 1;
    webGo(new URL(W.hist[W.i]), { wid, push: false }); return;
  }
  if (el.closest("[data-web-reload]")) { e.preventDefault(); webGo(new URL(W.url), { wid, push: false, mode: W.mode }); return; }
  if ((b = el.closest("[data-web-mode]"))) { e.preventDefault(); W.mode = b.dataset.webMode; webRender(wid, W.mode); return; }
  const a = el.closest(".chp-reader a[href]");
  if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
    const h = a.getAttribute("href");
    if (h.startsWith("#")) return;
    const u = chatWebUrl(h); e.preventDefault(); if (u) webGo(u, { wid });
  }
});
// AI の返事の中の Web のリンクも右のタブで開く（⌘・Ctrl・Shift を押しながらならブラウザ）
document.addEventListener("click", (e) => {
  const a = e.target instanceof Element && e.target.closest(".chat-md a[href]");
  if (!a || drawer.contains(a) || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  if (!chatVisible() || !chatDockFits()) return;
  const u = chatWebUrl(a.getAttribute("href")); if (!u) return;
  e.preventDefault(); webGo(u, { label: a.textContent.trim(), from: a });
});
document.addEventListener("submit", (e) => {
  const sf = e.target.closest?.("[data-web-search]");
  if (sf) { e.preventDefault(); const q = sf.elements.q.value.trim(); if (q) webSearch(q, sf.closest(".chp-view")?.dataset.wid); return; }
  const f = e.target.closest?.("[data-web-addr]"); if (!f) return;
  e.preventDefault();
  const wid = f.closest(".chp-view")?.dataset.wid, q = f.elements.u.value.trim(); if (!q) return;
  const u = chpUrl(q);
  if (u) webGo(u, { wid }); else webSearch(q, wid);
});
