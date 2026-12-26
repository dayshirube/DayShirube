/* DayShirube — follow-up work offered under a reply (PC and phone)
 * The AI ends a reply with ```offers, one "- request | what will change" per line (tools/parts/16_chat.py, CHAT_CHOICES).
 * Pressing a request only shows what will change. "Go ahead" sends it as the next message through the same buttons as
 * ```choices: data-chat-choice on the PC, .m-choice with data-hint on the phone. */
"use strict";

const CHAT_OFFERS_MAX = 3;
function chatOffersParse(text) {
  return text.split("\n").map((line) => line.trim().match(/^(?:[-*・]|\d+[.)])\s*([^|｜]+?)\s*[|｜]\s*(.+)$/))
    .filter(Boolean).slice(0, CHAT_OFFERS_MAX).map((m) => ({ label: m[1], effect: m[2] }));
}
function chatOffersDom(root, complete, phone = false) {
  for (const code of root.querySelectorAll("pre > code.language-offers")) {
    const offers = chatOffersParse(code.textContent);
    if (!complete || !offers.length) { if (!complete) code.parentElement.remove(); continue; }
    const box = document.createElement("div");
    box.className = "chat-offers";
    box.innerHTML = `<p class="chat-offers-ask">${esc(tr("続きをやっておきますか？"))}</p>
      <div class="chat-offers-opts">${offers.map((o, i) => `<button type="button" class="btn sm chat-offer" data-chat-offer="${i}" aria-expanded="false">${esc(o.label)}</button>`).join("")}</div>
      ${offers.map((o, i) => {
        const message = esc(tr("「{0}」をお願いします。{1}", { 0: o.label, 1: o.effect }));
        return `<div class="chat-offer-check" data-chat-offer-check="${i}" hidden><p>${esc(o.effect)}</p><div class="chat-offers-opts">
          <button type="button" ${phone ? `class="m-choice" data-hint="${message}"` : `class="btn sm primary chat-choice" data-chat-choice="${message}"`}>${esc(tr("お願いする"))}</button>
          <button type="button" class="btn sm" data-chat-offer-close>${esc(tr("やめる"))}</button></div></div>`;
      }).join("")}`;
    code.parentElement.replaceWith(box);
  }
}
document.addEventListener("click", (e) => {
  const button = e.target.closest?.("[data-chat-offer], [data-chat-offer-close]"); if (!button) return;
  const box = button.closest(".chat-offers"), key = button.dataset.chatOffer;
  const open = key != null && button.getAttribute("aria-expanded") !== "true";
  const last = box.querySelector('[data-chat-offer][aria-expanded="true"]');
  for (const b of box.querySelectorAll("[data-chat-offer]")) b.setAttribute("aria-expanded", String(open && b === button));
  for (const c of box.querySelectorAll("[data-chat-offer-check]")) c.hidden = !(open && c.dataset.chatOfferCheck === key);
  if (key == null) last?.focus();
});
