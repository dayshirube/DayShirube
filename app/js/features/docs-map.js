/* DayShirube — 資料の地図
 * 資料（Markdown）の ```map（JSON。書き方は chat-map.js の先頭）を、チャットと同じ地図にする。
 * HTML・PDF・リッチコピーでは cmapImagesInto（chat-map.js）で、Word では wordBlocks（docs-word.js）で画像にする。 */
"use strict";

function docMaps(body) {
  const codes = [...body.querySelectorAll("pre > code.language-map")];
  for (const code of codes) {
    const wrap = document.createElement("div"); wrap.className = "md-map";
    wrap.innerHTML = cmapHtml(code.textContent);
    code.parentElement.replaceWith(wrap);
  }
  if (!codes.length) return;
  // 開くアニメが終わってから描く（縮んだ大きさで測らないように）
  settled().then(() => body.querySelectorAll(".md-map .cmap-box").forEach((box) => { if (box.isConnected) cmapDraw(box); }));
}
