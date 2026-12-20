/* A short spoken and written summary of the open conversation, made only on request. */
import "../locales/chat-recap.js";
import { readLater } from "./chat-speech.js";

// One strip per conversation. The element survives re-renders, so playback does too.
const strips = new Map();
const runOf = p => chatRuns().find(r => r.msgs === p.msgs);
const version = p => p.msgs.filter(m => m.role === "user").length + (runOf(p) ? ":live" : "");

function remove(sid) {
  strips.get(sid)?.box.remove();
  strips.delete(sid);
}

function speak(strip) {
  const { box } = strip;
  readLater(box.querySelector("[data-ct-recap-speak]"), strip.text, () => box.isConnected);
}

function open(p) {
  const sid = p.cur;
  const box = document.createElement("div");
  box.className = "ct-recap";
  box.innerHTML = `<p role="status"><b>${esc(tr("これまでの内容"))}</b> <span>${esc(tr("これまでの内容をまとめています…"))}</span></p>
    <button type="button" class="ds-btn icon ghost ct-act" data-ct-recap-speak data-idle="${esc(tr("まとめを読み上げる"))}"></button>
    <button type="button" class="ds-btn icon ghost ct-act" data-ct-recap-close aria-label="${esc(tr("まとめを閉じる"))}" data-tip="${esc(tr("まとめを閉じる"))}">${I.x}</button>`;
  const request = api("/api/chat", { action: "recap", turns: chatRecapTurns(p.msgs, chatTools.textOf), live: !!runOf(p), language: uiLocale(), agent: chatSess(sid)?.agent || "claude" });
  const strip = { box, version: version(p), text: request.then(r => {
    if (!r.text) throw Error("Empty summary");
    return r.text;
  }) };
  strips.set(sid, strip);
  mount();
  speak(strip);
  strip.text.then(text => { box.querySelector("span").textContent = text; }, () => {
    if (strips.get(sid) !== strip) return;
    remove(sid);
    paint();
    toast(tr("まとめを作れませんでした。もう一度お試しください"), "err");
  });
}

function paint() {
  for (const b of document.querySelectorAll("[data-ct-recap]")) {
    const p = CH.panes[b.closest(".chat-main")?.dataset.pane];
    b.hidden = !p?.msgs.some(chatTools.reply);
    b.setAttribute("aria-expanded", String(strips.has(p?.cur)));
  }
}

export function mount() {
  CH.panes.forEach((p, i) => {
    const strip = strips.get(p.cur);
    if (!strip || chatHistoryLoading(p) || !p.msgs.length) return;
    // A newer question makes the summary out of date. A finished run does not.
    if (parseInt(strip.version) !== parseInt(version(p))) return remove(p.cur);
    const slot = document.querySelector(`.chat-main[data-pane="${i}"] .ct-recap-slot`);
    if (slot && strip.box.parentNode !== slot) slot.replaceChildren(strip.box);
  });
  paint();
}

document.addEventListener("click", e => {
  const b = e.target.closest("[data-ct-recap],[data-ct-recap-speak],[data-ct-recap-close]");
  const p = b && CH.panes[b.closest(".chat-main")?.dataset.pane];
  if (!p?.cur) return;
  const strip = strips.get(p.cur);
  if (b.hasAttribute("data-ct-recap-speak")) return strip && speak(strip);
  if (!strip) return chatHistoryLoading(p) ? undefined : open(p);
  const main = b.closest(".chat-main");   // the close button leaves with the strip
  remove(p.cur);
  paint();
  main.querySelector("[data-ct-recap]")?.focus({ preventScroll: true });
});
