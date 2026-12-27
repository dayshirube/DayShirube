/* Desktop Web panels use WKWebView on macOS and a separate WebView2 on Windows.
 * Loaded after chat-web.js. Ordinary browsers have no native bridge.
 * Send the placeholder bounds to the host so it can overlay the native page.
 * See docs/screens/chat/web.md for sign-in, search and sites that disallow frames. */
"use strict";

const webNativeBridge = window.webkit?.messageHandlers?.dsWeb || window.dayShirubeWeb;
const WEB_NATIVE = !!webNativeBridge;
const WEB_SEARCH_NATIVE = "https://www.google.com/search?hl=ja&q=";
// DayShirube 自身（同じ出どころ）は今までどおり枠で出す。ほかの http(s) はアプリが重ねる
const webNativeOk = (url) => WEB_NATIVE && /^https?:$/.test(url.protocol) && url.origin !== location.origin;

let webNativeBehind = null;   // (id, url): load a page for the AI without showing it (chat-web-assist.js)

// The native page draws above HTML, so notices move into the room on its left.
// Returns the notices that have no such room; the page is shortened around those.
const WEB_NOTICES = "#toast:not(.orb-hint), .toast-ghost, #topNotices > *";
let webNativeLeft = null;   // left edge of the page on screen, null when there is none
function webNativeNotices() {
  const room = webNativeLeft === null ? 0 : webNativeLeft - 24, beside = room >= 300;
  const chat = beside && document.querySelector(".chat-main.on, .chat-main")?.getBoundingClientRect();
  if (beside) document.body.style.setProperty("--notice-max", `${Math.round(room)}px`);
  else document.body.style.removeProperty("--notice-max");
  const all = [...document.querySelectorAll(WEB_NOTICES)];
  for (const el of all) {
    if (!beside) { el.style.removeProperty("--notice-x"); continue; }
    const half = el.offsetWidth / 2, mid = chat?.width ? chat.left + chat.width / 2 : webNativeLeft / 2;
    el.style.setProperty("--notice-x", `${Math.round(Math.max(12 + half, Math.min(mid, webNativeLeft - 12 - half)))}px`);
  }
  return beside || webNativeLeft === null ? [] : all;
}

if (WEB_NATIVE) {
  if (window.webkit?.messageHandlers?.dsWeb) document.documentElement.classList.add("mac-window");
  const post = (m) => { try { webNativeBridge.postMessage(m); } catch { /* Host is closing. */ } };
  let last = "", lastIds = "";
  const sent = {};   // タブごとに、アプリへ伝えた（アプリが今開いている）アドレス

  webNativeBehind = (id, url) => { sent[id] = url; post({ op: "webAssistLoad", id, url }); };   // showing it later does not load it again

  // アプリからの知らせ: ページの中で移った・題が変わった・戻れる／進めるが変わった
  window.DayShirubeHost = {
    webEvent(e) {
      const W = WEBS.get(e.id); if (!W) return;
      if (e.url) { W.url = e.url; sent[e.id] = e.url; }
      if (e.icon) W.icon = e.icon;
      W.loading = !!e.loading;
      W.creation = e.creation?.token ? e.creation : null;
      W.title = e.title || W.title || ""; W.nav = { canBack: !!e.canBack, canForward: !!e.canForward };
      if (!e.loading && typeof webLibVisit === "function") webLibVisit(W.url, W.title);   // history (web-library.js)
      W.browser?.title(e.url);
      const v = document.querySelector(`.chp-view[data-chp="web"][data-wid="${CSS.escape(e.id)}"]`);
      if (!v) return;
      if (e.url) v.dataset.url = e.url;
      v.dataset.title = W.title || (() => { try { return new URL(W.url).host; } catch { return ""; } })();
      const input = v.querySelector("[data-web-addr] input");
      if (input && e.url && document.activeElement !== input) input.value = e.url;
      v.querySelector("[data-web-back]")?.toggleAttribute("disabled", !W.nav.canBack);
      v.querySelector("[data-web-fwd]")?.toggleAttribute("disabled", !W.nav.canForward);
      const key = v.querySelector("[data-web-pw]");
      if (key && (key.dataset.webPw || "") !== (W.creation?.token || "") && typeof PasswordVault !== "undefined") {
        key.outerHTML = webPasswordButton(W.creation);
      }
      v.classList.toggle("web-loading", !!e.loading);
      if (typeof webLibStarSync === "function") webLibStarSync();
      if (typeof chatPanelSync === "function") chatPanelSync();   // タブの名前を新しい題に
    },
  };

  // Tab favicon: the app tells the page's icon address; the tab strip shows it in place of the globe.
  // The strip is rebuilt often, so a MutationObserver puts the icons back (an icon that fails to load is given up on).
  const tabIcons = () => {
    for (const b of drawer.querySelectorAll(".chp-tab > button[data-chp-tab^='web:']")) {
      const W = WEBS.get(b.dataset.chpTab.slice(4)), svg = b.querySelector(":scope > svg");
      if (!W?.icon || W.iconBad === W.icon || !svg) continue;
      const img = document.createElement("img");
      img.className = "chp-ico"; img.alt = ""; img.referrerPolicy = "no-referrer"; img.src = W.icon;
      img.onerror = () => { W.iconBad = W.icon; img.replaceWith(svg); };
      svg.replaceWith(img);
    }
  };
  new MutationObserver(tabIcons).observe(drawer, { childList: true, subtree: true });

  // Links that open a new window (target=_blank) become a new right-panel tab
  window.DayShirubeHost.webOpen = (href) => {
    let u; try { u = new URL(href); } catch { return; }
    if (!drawer.classList.contains("open") && /^https?:$/.test(u.protocol)) {
      const tab = WEBS.get(document.querySelector(".wb-page [data-wid]")?.dataset.wid);
      if (tab?.browser) return tab.browser.open(u);
    }
    if (/^https?:$/.test(u.protocol) && typeof chatOpenWeb === "function") chatOpenWeb(u, "", null);
  };
  // The page text (or the selection) read by the app goes into the chat input as a draft; the user sends it
  window.DayShirubeHost.webExtract = (r, mode) => {
    if (mode === "memo") return webClipToMemo(r);
    const box = $(".chat-main.on .chat-input") || $(".chat-input");
    if (!box || !r) return;
    const text = (r.selection || r.text || "").trim();
    if (!text) { toast(tr("このページから文章を取り出せませんでした"), "err"); return; }
    const head = tr(r.selection ? "次のページの選んだ部分について" : "次のページを読んで") + "\n" + (r.title || "") + "\n" + r.url + "\n\n";
    const block = head + "```\n" + text.replace(/```/g, "'''") + "\n```\n", had = box.value.trim();
    box.value = had ? had + "\n\n" + block : block;   // keep what was already typed
    box.dispatchEvent(new Event("input", { bubbles: true })); box.focus();
    box.setSelectionRange(had.length, had.length);
  };
  // Clip to a memo: the selection as a quote (or just the link when nothing is selected), with the source
  async function webClipToMemo(r) {
    if (!r) return;
    const sel = (r.selection || "").trim(), title = (r.title || r.url).trim();
    const text = `# ${title.replace(/\n+/g, " ")}\n\n${tr("出典")}: [${r.url}](${r.url})\n` + (sel ? "\n" + sel.split("\n").map((l) => "> " + l).join("\n") + "\n" : "");
    try {
      const res = await api("/api/memo", { action: "save", title, text, context: typeof memoNowCtx === "function" ? memoNowCtx() : undefined, quiet: true });
      const id = res.memo?.id;
      toast(tr("メモに切り抜きました"), "ok", null, id && typeof memoOpen === "function" ? () => { location.hash = "#/memo"; setTimeout(() => memoOpen(id), 50); } : null);
    } catch (e) { toast(tr("メモに残せませんでした") + ": " + e.message, "err"); }
  }
  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-web-clip]");
    const v = b && b.closest('.chp-view[data-chp="web"]'); if (!v) return;
    e.preventDefault(); post({ op: "extract", id: v.dataset.wid, mode: "memo" });
  });
  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-web-ai]");
    const v = b && b.closest('.chp-view[data-chp="web"]'); if (!v) return;
    e.preventDefault(); post({ op: "extract", id: v.dataset.wid });
  });

  // Find in page (Cmd+F) and Cmd+L: the app's menu items call these. The find box takes the place of the address bar.
  const curView = () => (drawer.classList.contains("open") ? drawer : document.querySelector(".wb-page"))?.querySelector('.chp-view[data-chp="web"] .chat-web-native')?.closest(".chp-view");
  const findBox = (v) => v?.querySelector("[data-web-find]");
  const findClose = (v) => {
    const f = findBox(v); if (!f || f.hidden) return;
    f.hidden = true; v.classList.remove("web-finding"); post({ op: "find", id: v.dataset.wid, q: "" });
  };
  window.DayShirubeHost.webFind = () => {
    const v = curView(), f = findBox(v); if (!f) return;
    f.hidden = false; v.classList.add("web-finding");
    const i = f.elements.q; i.focus(); i.select();
  };
  window.DayShirubeHost.webFocusAddr = () => {
    const v = curView(); if (!v) return;
    findClose(v);
    const i = v.querySelector("[data-web-addr] input"); i?.focus(); i?.select();
  };
  window.DayShirubeHost.webFound = (e) => {
    const f = findBox(document.querySelector(`.chp-view[data-chp="web"][data-wid="${CSS.escape(e.id)}"]`)); if (!f) return;
    f.querySelector("[data-web-found]").textContent = f.elements.q.value && !e.found ? tr("見つかりません") : "";
  };
  const findGo = (f, back) => {
    const v = f.closest(".chp-view"), q = f.elements.q.value;
    if (q) post({ op: "find", id: v.dataset.wid, q, back });
    else { post({ op: "find", id: v.dataset.wid, q: "" }); f.querySelector("[data-web-found]").textContent = ""; }
  };
  document.addEventListener("input", (e) => { const f = e.target.closest?.("[data-web-find]"); if (f) findGo(f, false); });
  document.addEventListener("submit", (e) => { const f = e.target.closest?.("[data-web-find]"); if (f) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  document.addEventListener("keydown", (e) => {
    const f = e.target.closest?.("[data-web-find]"); if (!f) return;
    if (e.key === "Enter") { e.preventDefault(); findGo(f, e.shiftKey); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); findClose(f.closest(".chp-view")); }
  }, true);
  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-web-find-close]"); if (b) findClose(b.closest(".chp-view"));
  });

  // Back / forward / reload drive the app's WKWebView (not the history kept in chat-web.js)
  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-web-back],[data-web-fwd],[data-web-reload]");
    const v = b && b.closest('.chp-view[data-chp="web"]');
    if (!v || !v.querySelector(".chat-web-native")) return;
    e.preventDefault(); e.stopImmediatePropagation();
    post({ op: b.matches("[data-web-back]") ? "back" : b.matches("[data-web-fwd]") ? "forward" : "reload", id: v.dataset.wid });
  }, true);

  function webNativeTick() {
    const d = drawer.classList.contains("open") ? drawer : document.querySelector(".wb-page");
    const v = d && d.querySelector('.chp-view[data-chp="web"]');
    // 開いている Web のタブの一覧（閉じたタブのページをアプリが捨てられるように）
    const ids = [...new Set([...(typeof CHP !== "undefined" ? CHP.tabs : []).filter((t) => t.kind === "web" && t.id).map((t) => t.id), ...[...WEBS].filter(([, w]) => w.browser && w.mode === "native").map(([id]) => id),
      ...(typeof chatWebAssist === "function" ? chatWebAssist.keep() : []), ...(v ? [v.dataset.wid] : [])])];
    const idKey = ids.join(",");
    if (idKey !== lastIds) { lastIds = idKey; post({ op: "sync", ids }); }
    let msg = { op: "hide" };
    if (v && v.dataset.url && v.querySelector(".chat-web-native")) {
      const bar = v.querySelector(".chp-webbar"), r = v.getBoundingClientRect(), b = bar ? bar.getBoundingClientRect() : r;
      // 右パネルの枠（#drawer）いっぱいに広げる（左右・下に余白が見えないように）。下の角は枠の丸みに合わせる
      const dr = d.getBoundingClientRect(), bottom = Math.min(dr.bottom - 1, innerHeight);
      const radius = Math.max(0, (parseFloat(getComputedStyle(d).borderBottomLeftRadius) || 0) - 1);
      const top = Math.max(b.bottom, 0), rect = { x: dr.left + 1, y: top, w: dr.width - 2, h: bottom - top, radius };
      const work = document.querySelector("#workPanel.open");   // the native page draws above HTML: leave room for the right edge panel
      if (work) rect.w = Math.min(rect.w, work.getBoundingClientRect().left - rect.x);
      // Permission cards must stay visible: move them aside, or end the page above them when there is no room.
      if (document.getElementById("approvalTray")) {
        approvalTray.place();
        for (const card of document.querySelectorAll("#approvalTray > *")) {
          const c = card.getBoundingClientRect();
          if (c.left < rect.x + rect.w && c.right > rect.x && c.bottom > rect.y && c.top - 8 < rect.y + rect.h) {
            rect.h = c.top - 8 - rect.y; rect.radius = 0;
          }
        }
      }
      webNativeLeft = rect.x;
      for (const el of webNativeNotices()) {
        if (el.id === "toast" ? !el.classList.contains("show") : !el.closest("#topNotices")) continue;
        // Layout positions, not the animated ones: the page must not resize on every frame.
        const half = el.offsetWidth / 2, x = el.offsetLeft;
        if (x + half <= rect.x || x - half >= rect.x + rect.w) continue;
        const y = el.offsetTop + (el.id === "toast" ? 0 : el.parentElement.offsetTop), end = rect.y + rect.h;
        if (el.id === "toast") { if (y - 8 < end) { rect.h = y - 8 - rect.y; rect.radius = 0; } }
        else if (y + el.offsetHeight + 8 > rect.y) { rect.y = y + el.offsetHeight + 8; rect.h = end - rect.y; }
      }
      // メニューやダイアログが右パネルにかぶっているときは隠す（真ん中の点が右パネルの中でなければ、何かが上にある）
      const hit = document.elementFromPoint(rect.x + rect.w / 2, rect.y + Math.min(rect.h / 2, 120));
      if (rect.w > 40 && rect.h > 40 && hit && d.contains(hit)) {
        const id = v.dataset.wid, url = v.dataset.url;
        const nav = sent[id] !== url; sent[id] = url;   // 画面がアドレスを変えたときだけ読み直す（ページの中の移動は上書きしない）
        msg = { op: "show", id, url, nav, rect, scale: devicePixelRatio };
      }
    }
    if (msg.op === "hide" && webNativeLeft !== null) { webNativeLeft = null; webNativeNotices(); }
    const s = JSON.stringify(msg);
    if (s !== last) { last = s; post(msg); }
    requestAnimationFrame(webNativeTick);
  }
  requestAnimationFrame(webNativeTick);
}
