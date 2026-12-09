/* Bridge — 右パネルの Web を、Mac アプリが重ねる本物のページで出す
 * 素の JS（ビルド不要）。chat-web.js の次に読み込む。Mac アプリの窓（WKWebView の dsWeb）の中でだけ動く。ブラウザでは何もしない。
 * 右パネルには場所だけ置き（.chat-web-native）、その位置・大きさをアプリへ送る。アプリが2枚目の WKWebView を重ねる。
 * ログインも検索（Google）も、埋め込みを断るサイトも、そのまま使える。設計: docs/screens.md「右パネルの Web（Mac アプリ）」。 */
"use strict";

const WEB_NATIVE = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.dsWeb);
const WEB_SEARCH_NATIVE = "https://www.google.com/search?hl=ja&q=";
// DayShirube 自身（同じ出どころ）は今までどおり枠で出す。ほかの http(s) はアプリが重ねる
const webNativeOk = (url) => WEB_NATIVE && /^https?:$/.test(url.protocol) && url.origin !== location.origin;

if (WEB_NATIVE) {
  const post = (m) => { try { window.webkit.messageHandlers.dsWeb.postMessage(m); } catch { /* アプリが閉じている */ } };
  let last = "", lastIds = "";
  const sent = {};   // タブごとに、アプリへ伝えた（アプリが今開いている）アドレス

  // アプリからの知らせ: ページの中で移った・題が変わった・戻れる／進めるが変わった
  window.DayShirubeHost = {
    webEvent(e) {
      const W = WEBS.get(e.id); if (!W) return;
      if (e.url) { W.url = e.url; sent[e.id] = e.url; }
      W.title = e.title || W.title || ""; W.nav = { canBack: !!e.canBack, canForward: !!e.canForward };
      const v = drawer.querySelector(`.chp-view[data-chp="web"][data-wid="${CSS.escape(e.id)}"]`);
      if (!v) return;
      if (e.url) v.dataset.url = e.url;
      v.dataset.title = W.title || (() => { try { return new URL(W.url).host; } catch { return ""; } })();
      const input = v.querySelector("[data-web-addr] input");
      if (input && e.url && document.activeElement !== input) input.value = e.url;
      v.querySelector("[data-web-back]")?.toggleAttribute("disabled", !W.nav.canBack);
      v.querySelector("[data-web-fwd]")?.toggleAttribute("disabled", !W.nav.canForward);
      v.querySelector(".chat-web-native")?.classList.toggle("loading", !!e.loading);
      if (typeof chatPanelSync === "function") chatPanelSync();   // タブの名前を新しい題に
    },
  };

  // 戻る・進む・読み込み直すは、アプリの WKWebView を動かす（chat-web.js の履歴ではなく）
  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element && e.target.closest("[data-web-back],[data-web-fwd],[data-web-reload]");
    const v = b && b.closest('.chp-view[data-chp="web"]');
    if (!v || !v.querySelector(".chat-web-native")) return;
    e.preventDefault(); e.stopImmediatePropagation();
    post({ op: b.matches("[data-web-back]") ? "back" : b.matches("[data-web-fwd]") ? "forward" : "reload", id: v.dataset.wid });
  }, true);

  function webNativeTick() {
    const d = document.getElementById("drawer");
    const v = d && d.classList.contains("open") && d.querySelector('.chp-view[data-chp="web"]');
    // 開いている Web のタブの一覧（閉じたタブのページをアプリが捨てられるように）
    const ids = [...new Set([...(typeof CHP !== "undefined" ? CHP.tabs : []).filter((t) => t.kind === "web" && t.id).map((t) => t.id), ...(v ? [v.dataset.wid] : [])])];
    const idKey = ids.join(",");
    if (idKey !== lastIds) { lastIds = idKey; post({ op: "sync", ids }); }
    let msg = { op: "hide" };
    if (v && v.dataset.url && v.querySelector(".chat-web-native")) {
      const bar = v.querySelector(".chp-webbar"), r = v.getBoundingClientRect(), b = bar ? bar.getBoundingClientRect() : r;
      // 右パネルの枠（#drawer）いっぱいに広げる（左右・下に余白が見えないように）。下の角は枠の丸みに合わせる
      const dr = d.getBoundingClientRect(), bottom = Math.min(dr.bottom - 1, innerHeight);
      const radius = Math.max(0, (parseFloat(getComputedStyle(d).borderBottomLeftRadius) || 0) - 1);
      const top = Math.max(b.bottom, 0), rect = { x: dr.left + 1, y: top, w: dr.width - 2, h: bottom - top, radius };
      // メニューやダイアログが右パネルにかぶっているときは隠す（真ん中の点が右パネルの中でなければ、何かが上にある）
      const hit = document.elementFromPoint(rect.x + rect.w / 2, rect.y + Math.min(rect.h / 2, 120));
      if (rect.w > 40 && rect.h > 40 && hit && d.contains(hit)) {
        const id = v.dataset.wid, url = v.dataset.url;
        const nav = sent[id] !== url; sent[id] = url;   // 画面がアドレスを変えたときだけ読み直す（ページの中の移動は上書きしない）
        msg = { op: "show", id, url, nav, rect };
      }
    }
    const s = JSON.stringify(msg);
    if (s !== last) { last = s; post(msg); }
    requestAnimationFrame(webNativeTick);
  }
  requestAnimationFrame(webNativeTick);
}
