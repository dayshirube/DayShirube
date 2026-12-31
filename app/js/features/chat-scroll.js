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
// Only allow for fractional scroll positions. Even a short scroll up means the reader left the bottom.
const chatAtBottom = b => b.scrollHeight - b.scrollTop - b.clientHeight < 2;

const chatPinned = (pane) => CHAT_PIN[pane] !== false;
function chatPinBottom(pane) { CHAT_PIN[pane] = true; delete CHAT_ANCHOR[pane]; }

function chatScrollToMessage(log, message) {
  const pane = log.dataset.pane;
  log.scrollTop += message.getBoundingClientRect().top - log.getBoundingClientRect().top - 12;
  CHAT_PIN[pane] = chatAtBottom(log);
  if (chatPinned(pane)) delete CHAT_ANCHOR[pane]; else chatAnchorSave(log);
}

function chatAnchorSave(b) {
  const top = b.getBoundingClientRect().top, kids = b.children;
  for (let k = 0; k < kids.length; k++) {
    const r = kids[k].getBoundingClientRect();
    if (r.bottom > top) { CHAT_ANCHOR[b.dataset.pane] = { idx: k, node: kids[k], off: r.top - top }; return; }
  }
}

// Folding a finished reply's progress (chat-progress.js) moves many rows into one, so the row being read cannot be found by
// its place. Remember the message at the top of the view, and open the fold again when that message went into it.
function chatReadingMessage(b) {
  if (chatPinned(b.dataset.pane)) return null;
  const top = b.getBoundingClientRect().top;
  for (const el of b.querySelectorAll("[data-ct-msg]")) {
    if (el.closest("details:not([open])")) continue;   // Chrome still gives a hidden row a position
    const r = el.getBoundingClientRect();
    if (r.bottom > top) return { id: el.dataset.ctMsg, off: r.top - top };
  }
  return null;
}
function chatKeepReading(b, reading) {
  const el = b.querySelector(`[data-ct-msg="${reading.id}"]`);
  if (!el) return;
  const fold = el.closest(".chat-progress");
  if (fold) fold.open = true;
  b.scrollTop += el.getBoundingClientRect().top - b.getBoundingClientRect().top - reading.off;
  chatAnchorSave(b);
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
  if (!chatPointer && Date.now() - chatUserAt > 600) return;
  const pane = b.dataset.pane, near = chatAtBottom(b);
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
