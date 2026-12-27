/* DayShirube — folds the AI, model, depth, speed and permission pickers under the message box into one button.
 * Someone without any conversation yet starts folded; everyone else keeps the pickers open until they fold them.
 * An unrestricted permission stays visible while folded (chat-offers.css). */
"use strict";

const CHAT_TUNE_KEY = "focus-chat-tune";
function chatTuneOpen() {
  let saved = null; try { saved = localStorage.getItem(CHAT_TUNE_KEY); } catch {}
  if (saved == null && Array.isArray(CH.list) && !CH.list.length && !CH.reading && !CH.stale && !CH.cur) {
    saved = "0"; try { localStorage.setItem(CHAT_TUNE_KEY, saved); } catch {}
  }
  return saved !== "0";
}
function chatTuneHtml(ag) {
  const open = chatTuneOpen(), risky = ["allow-all", "unrestricted"].includes(chatMode(ag, CH.mode));
  const label = open ? tr("AI の設定をたたむ") : tr("AI の設定を開く");
  return `<button type="button" class="chat-tune${risky ? " risky" : ""}" data-chat-tune aria-expanded="${open}" aria-label="${esc(label)}" data-tip="${esc(label)}|${esc(tr("使う AI・賢さ・速さ・確認の仕方を選べます。そのままでも使えます"))}">${I.sliders}</button>`;
}
document.addEventListener("click", (e) => {
  if (!e.target.closest?.("[data-chat-tune]")) return;
  const open = !chatTuneOpen();
  try { localStorage.setItem(CHAT_TUNE_KEY, open ? "1" : "0"); } catch {}
  for (const b of document.querySelectorAll("[data-chat-tune]")) {
    b.setAttribute("aria-expanded", String(open));
    const label = open ? tr("AI の設定をたたむ") : tr("AI の設定を開く");
    b.setAttribute("aria-label", label); b.dataset.tip = label;
  }
});
