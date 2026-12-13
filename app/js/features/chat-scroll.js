/* Bridge — チャットのスクロール位置を保つ
 * 返事の到着・描き直し・図や画像の読み込みで中身の高さが変わっても、勝手に上へ飛ばないようにする。
 * - 一番下にいる（下に付いている）ときは、中身が伸びても一番下に付いたまま
 * - 上に戻って読んでいるときは、見ている行が動かないように位置を合わせ直す
 * 下に付いているかどうかは、本人がスクロールしたとき（ホイール・ドラッグ・キー・タッチ）だけ判定し直す。
 * 送信したとき・会話を開いたときは chatScroll（chat.js）が一番下に付け直す。 */
"use strict";

const CHAT_PIN = {};             // pane → 下に付いているか
const CHAT_ANCHOR = {};          // pane → { idx, node, off }（上で読んでいるとき、見ている先頭の行）
const chatLogH = new WeakMap();  // .chat-log → 前に見た scrollHeight
let chatUserAt = 0, chatPointer = false;
const CHAT_NEAR = 120;

const chatPinned = (pane) => CHAT_PIN[pane] !== false;
function chatPinBottom(pane) { CHAT_PIN[pane] = true; delete CHAT_ANCHOR[pane]; }

function chatScrollToMessage(log, message) {
  const pane = log.dataset.pane;
  log.scrollTop += message.getBoundingClientRect().top - log.getBoundingClientRect().top - 12;
  CHAT_PIN[pane] = log.scrollHeight - log.scrollTop - log.clientHeight < 2;
  if (chatPinned(pane)) delete CHAT_ANCHOR[pane]; else chatAnchorSave(log);
}

function chatAnchorSave(b) {
  const top = b.getBoundingClientRect().top, kids = b.children;
  for (let k = 0; k < kids.length; k++) {
    const r = kids[k].getBoundingClientRect();
    if (r.bottom > top) { CHAT_ANCHOR[b.dataset.pane] = { idx: k, node: kids[k], off: r.top - top }; return; }
  }
}

// 本人の操作の直後のスクロールだけを、本人のスクロールとみなす（描き直しで位置が詰められたときの scroll は数えない）
const chatUserMark = () => { chatUserAt = Date.now(); };
document.addEventListener("wheel", (e) => { if (e.target.closest?.(".chat-log")) chatUserMark(); }, { capture: true, passive: true });
document.addEventListener("touchmove", (e) => { if (e.target.closest?.(".chat-log")) chatUserMark(); }, { capture: true, passive: true });
document.addEventListener("pointerdown", (e) => { if (e.target.closest?.(".chat-log")) { chatPointer = true; chatUserMark(); } }, true);
document.addEventListener("pointerup", () => { chatPointer = false; }, true);
document.addEventListener("keydown", (e) => { if (!e.target.closest?.("input, textarea, [contenteditable]")) chatUserMark(); }, true);
document.addEventListener("scroll", (e) => {
  const b = e.target;
  if (!(b instanceof Element) || !b.classList.contains("chat-log")) return;
  if (!chatPointer && Date.now() - chatUserAt > 600) { chatJitterDiag(b, b.dataset.pane, b.scrollHeight, CHAT_ANCHOR[b.dataset.pane], "S"); return; }   // TEMP diagnostic
  const pane = b.dataset.pane, near = b.scrollHeight - b.scrollTop - b.clientHeight < CHAT_NEAR;
  CHAT_PIN[pane] = near;
  if (near) delete CHAT_ANCHOR[pane]; else chatAnchorSave(b);
}, true);

// 毎フレーム、高さや中身が変わっていたら位置を合わせ直す（チャットの画面にいる間だけ）
function chatScrollKeep() {
  for (const b of document.querySelectorAll(".chat-log")) {
    const pane = b.dataset.pane, h = b.scrollHeight;
    const a = CHAT_ANCHOR[pane];
    const moved = chatLogH.get(b) !== h || (a && b.children[a.idx] !== a.node);
    chatLogH.set(b, h);
    if (moved) chatJitterDiag(b, pane, h, a, "K");   // TEMP diagnostic for the image jitter
    if (!moved || chatPointer) continue;
    if (chatPinned(pane)) { b.scrollTop = h; continue; }
    const node = a && b.children[a.idx];
    if (!node) continue;
    b.scrollTop += (node.getBoundingClientRect().top - b.getBoundingClientRect().top) - a.off;
    a.node = node;
  }
  requestAnimationFrame(chatScrollKeep);
}
requestAnimationFrame(chatScrollKeep);

// TEMP diagnostic: when the log height keeps changing without user input, report which children changed.
const chatDiag = { at: [], sizes: new WeakMap(), sent: 0, rows: [] };
function chatJitterDiag(b, pane, h, a, kind) {
  const now = Date.now();
  const kids = [...b.children], changed = [];
  kids.forEach((c, k) => {
    const r = c.getBoundingClientRect(), v = Math.round(r.height * 100) / 100, p = chatDiag.sizes.get(c);
    if (p == null) changed.push(`new#${k}:${(c.className || c.tagName).slice(0, 24)}=${v}`);
    else if (p !== v) changed.push(`#${k}:${(c.className || c.tagName).slice(0, 24)} ${p}->${v}`);
    chatDiag.sizes.set(c, v);
  });
  const imgs = [...b.querySelectorAll("img")].filter((im) => { const v = Math.round(im.getBoundingClientRect().height); const p = im._dh; im._dh = v; return p != null && p !== v; })
    .map((im) => `img ${im._dh} c=${im.complete}`);
  chatDiag.at = chatDiag.at.filter((t) => now - t < 3000).concat(now);
  chatDiag.rows.push(`${kind}${now % 100000} h=${h} ch=${b.clientHeight} cw=${b.clientWidth} top=${Math.round(b.scrollTop * 10) / 10} pin=${chatPinned(pane)} anc=${a ? a.idx + "/" + Math.round(a.off) : "-"} usr=${now - chatUserAt < 600 || chatPointer} ${changed.slice(0, 4).join(",")} ${imgs.slice(0, 3).join(",")}`);
  chatDiag.rows = chatDiag.rows.slice(-14);
  if (chatDiag.at.length >= 8 && now - chatDiag.sent > 10000) {
    chatDiag.sent = now;
    fetch("/api/zz-chat-scroll-diag?d=" + encodeURIComponent(`dpr=${devicePixelRatio} ua=${/Version\/[\d.]+ Safari|Chrome\/\d+/.exec(navigator.userAgent)?.[0] || "?"} n=${chatDiag.at.length} | ` + chatDiag.rows.join(" || ")), { headers: { "X-Focus": "1" } }).catch(() => {});
  }
}
