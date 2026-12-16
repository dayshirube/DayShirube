/* DayShirube のパックの画面（枠の中）から、本体の窓口を呼ぶための小さな部品。
 * パックの HTML で <script src="/pack-sdk.js"></script> と読み、DayShirube.call("tasks.list") のように使う。
 * 枠の中の画面は本体の画面・API に直接は触れない。窓口（app/js/features/packs.js の PACK_BROKER）が、
 * pack.yaml の permissions を見て通す・断る。使える窓口は docs/packs.md の「枠の中の画面」。 */
"use strict";
(() => {
  let seq = 0;
  const waiting = new Map();
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data || {};
    const w = waiting.get(m.re); if (!w) return;
    waiting.delete(m.re);
    m.ok ? w.resolve(m.value) : w.reject(new Error(m.error || "失敗しました"));
  });
  window.DayShirube = Object.freeze({
    call(method, args) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        parent.postMessage({ dayshirube: 1, id, method, args }, "*");
        if (method !== "chat.draft" && method !== "githubWatch.change") setTimeout(() => { if (waiting.delete(id)) reject(new Error("応答がありません")); }, 15000);
      });
    },
  });
})();
