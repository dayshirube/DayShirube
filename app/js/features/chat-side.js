/* Bridge — チャットの左の会話一覧をたたむ
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// 左の会話一覧（新しい会話・開き方の切り替え・一覧・使用量）を細い帯にたためる。たたむとチャットが横に広がる。ブラウザに覚える
// In a narrow window the list would stack above the chat and push it down, so it starts folded there (not remembered).
const CHSIDE = { off: localStorage.getItem("focus-chat-side") === "0", columnOff: true, narrowOff: true };
const CHAT_NARROW = matchMedia("(max-width: 860px)");
const chatInColumns = () => document.documentElement.matches("[data-screen-columns], [data-column-frame]");
const chatSideOff = () => chatInColumns() ? CHSIDE.columnOff : CHAT_NARROW.matches ? CHSIDE.narrowOff : CHSIDE.off;
CHAT_NARROW.addEventListener("change", () => { CHSIDE.narrowOff = true; if (route() === "chat") render(false); });
// たたんだときの細い帯: 開く・新しい会話・応答中／新着の数
function chatSideRail() {
  const nRun = chatRuns().length, nNew = CH.unread.size;
  return `<aside class="panel memo-list chat-side rail reveal" style="--i:1"><button class="icon-btn" data-chat-side title="${tr("会話の一覧を開く")}">${I.right}</button><button class="icon-btn" data-chat-new title="${tr("新しい会話")}">${I.plus}</button>${packSlot("chat.sidebar", true)}${nRun ? `<span class="memo-src chat-run" title="${tr("応答中の会話")}">${nRun}</span>` : ""}${nNew ? `<span class="memo-src chat-new" title="${tr("見ていない間に返事が届いた会話")}">${nNew}</span>` : ""}</aside>`;
}
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element) || !e.target.closest("[data-chat-side]")) return;
  e.preventDefault();
  if (chatInColumns()) CHSIDE.columnOff = !CHSIDE.columnOff;
  else if (CHAT_NARROW.matches) CHSIDE.narrowOff = !CHSIDE.narrowOff;
  else {
    CHSIDE.off = !CHSIDE.off;
    localStorage.setItem("focus-chat-side", CHSIDE.off ? "0" : "1");
  }
  render(false);
});

// Narrow window: opening a conversation from the list folds the list again, so the chat gets the room.
document.addEventListener("click", (e) => {
  if (CHAT_NARROW.matches && !chatInColumns() && e.target instanceof Element && e.target.closest(".chat-side-list [data-chat-open]")) CHSIDE.narrowOff = true;
}, true);

// 会話タイトルや選択肢の説明の隠れている分だけ流す。行に入り直すたびに幅を測る。
function chatMeasureSlidingText(e) {
  const row = e.target.closest?.(".chat-side-list [data-chat-open], .chat-pick-opt");
  if (!row || row.contains(e.relatedTarget) || e.pointerType === "touch") return;
  const clip = row.querySelector(".chat-list-title");
  if (!clip) return;
  const text = clip.firstElementChild;
  const overflow = text.scrollWidth - clip.clientWidth;
  clip.classList.toggle("overflows", overflow > 0);
  if (overflow <= 0) return;
  text.style.setProperty("--chat-title-offset", `${-overflow}px`);
  text.style.setProperty("--chat-title-duration", `${Math.max(650, overflow * 16)}ms`);
}
document.addEventListener("pointerover", chatMeasureSlidingText);
document.addEventListener("focusin", chatMeasureSlidingText);

// Replacing a pressed row before pointerup prevents the browser from clicking that row.
let chatSidePointer = null;
let chatSidePendingPaint = null;
function chatSideDeferPaint(paint, full = false) {
  if (chatSidePointer === null) {
    if (full) chatSidePendingPaint = null;
    return false;
  }
  if (full || !chatSidePendingPaint) chatSidePendingPaint = paint;
  return true;
}
document.addEventListener("pointerdown", (e) => {
  if (e.isPrimary && e.button === 0 && e.target.closest?.(".chat-side-list :is([data-chat-open], [data-chat-running-only])")) {
    chatSidePointer = e.pointerId;
  }
}, true);
function chatSideReleasePointer(e) {
  if (chatSidePointer === null || (e.type !== "blur" && e.pointerId !== chatSidePointer)) return;
  chatSidePointer = null;
  // Give the native click a chance to switch chats before flushing the pending paint.
  setTimeout(() => {
    if (chatSidePointer !== null) return;
    const paint = chatSidePendingPaint;
    chatSidePendingPaint = null;
    if (route() === "chat") paint?.();
  }, 0);
}
document.addEventListener("pointerup", chatSideReleasePointer, true);
document.addEventListener("pointercancel", chatSideReleasePointer, true);
window.addEventListener("blur", chatSideReleasePointer);

// チャットの高さ: 上の帯（検索など）の下から画面の下まで。帯の高さは窓の幅で変わるので測る
function chatTopSync() { const tb = $(".topbar"); if (tb) document.documentElement.style.setProperty("--chat-top", Math.round(tb.getBoundingClientRect().height + 32) + "px"); }
addEventListener("resize", chatTopSync); addEventListener("load", chatTopSync); setTimeout(chatTopSync, 0);
