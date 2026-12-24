/* DayShirube のパックの画面（枠の中）から、本体の窓口を呼ぶための小さな部品。
 * パックの HTML で <script src="/pack-sdk.js"></script> と読み、DayShirube.call("tasks.list") のように使う。
 * 枠の中の画面は本体の画面・API に直接は触れない。窓口（app/js/features/packs.js の PACK_BROKER）が、
 * pack.yaml の permissions を見て通す・断る。使える窓口は docs/packs.md の「枠の中の画面」。 */
"use strict";
(() => {
  let seq = 0;
  // Shows "Loading…" when a press waits and the pack draws nothing itself (js/core/loading.js). It comes with pack-ui.js;
  // a page without that gets it from here, and the requests already on their way are handed over.
  const early = new Map(), here = document.currentScript?.src;
  const wait = (job, o) => {
    if (typeof loadingWait === "function") return loadingWait(job, o);
    const settled = () => early.delete(job);
    early.set(job, o); job.then(settled, settled);
    return job;
  };
  const handOver = () => { for (const [job, o] of early) loadingWait(job, o); early.clear(); };
  addEventListener("DOMContentLoaded", () => {
    if (typeof loadingWait === "function") return handOver();
    if (!here) return;
    const look = document.createElement("link"), code = document.createElement("script");
    look.rel = "stylesheet"; look.href = new URL("loading.css", here); code.src = new URL("js/core/loading.js", here);
    code.onload = handOver;
    document.head.append(look, code);
  });
  const ask = window.fetch;   // answers from outside (permissions: network) are waited for as well
  window.fetch = (...args) => wait(ask.apply(window, args));
  const waiting = new Map();
  // Owner authentication can take 90 seconds before the store finishes writing.
  // The frame path may include a relay prefix. It only selects a timeout, never permissions.
  const bookkeeping = location.pathname.includes("/pack-frame/bookkeeping/");
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data || {};
    const w = waiting.get(m.re); if (!w) return;
    waiting.delete(m.re);
    clearTimeout(w.timer);
    m.ok ? w.resolve(m.value) : w.reject(new Error(m.error || "失敗しました"));
  });
  window.DayShirube = Object.freeze({
    call(method, args) {
      const id = ++seq;
      const job = new Promise((resolve, reject) => {
        const request = { resolve, reject };
        parent.postMessage({ dayshirube: 1, id, method, args }, "*");
        waiting.set(id, request);
        if (method === "chat.draft" || method === "githubWatch.change") return;
        const ownerSave = bookkeeping && method === "store.set" &&
          [undefined, null, "journal", "seal"].includes(args?.group);
        request.timer = setTimeout(() => {
          if (waiting.delete(id)) reject(new Error(ownerSave
            ? "保存結果を確認できませんでした。再度保存する前に、会計帳簿を開き直して内容を確認してください。"
            : "応答がありません"));
        }, ownerSave ? 120000 : 15000);
      });
      // Calls that wait for the person's answer, or only pass something to the app, are left out.
      if (/^(ui|chat)\./.test(method) || method === "githubWatch.change") return job;
      return wait(job, { saving: method === "store.set" });
    },
  });
})();
