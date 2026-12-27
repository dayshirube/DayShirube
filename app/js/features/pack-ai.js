/* Screen actions and workspace drafts. */
"use strict";

// 今の画面を持つパック（入れて使っているもの）
function packAiOf(r) {
  return (D.packs || []).find((p) => p.enabled && [...(p.routes || []), ...(p.screens || []).map((s) => s.route)].includes(r)) || null;
}

function screenAiTitle(r) {
  if (r === "settings") return tr("設定");
  if (r === "start") return tr("はじめに");
  const group = NAV_ALIAS[r];
  const sub = NAV_SUBS[group]?.find(([name]) => name === r)?.[1];
  const label = $(`#nav a[data-route="${group || r}"] span`)?.textContent.trim();
  return (label && sub && label !== tr(sub) ? `${label} · ${tr(sub)}` : label || (sub && tr(sub)))
    || $("#view h1")?.textContent.trim() || r;
}

function packAiDraft(p, screen) {
  return [tr("「{0}」パックについて（画面: {1}）。", { 0: packDisplayName(p), 1: screen }),
    p.skills?.length ? tr("パックのスキル（{0}）とルールを見てから答えてください。", { 0: p.skills.join("・") }) : ""].filter(Boolean).join("\n") + "\n";
}

function screenAiOpen(kind = "ask") {
  const r = $("#view").dataset.route;
  if (!r || r === "chat") return;
  const p = packAiOf(r), screen = screenAiTitle(r);
  if (kind === "community") { screenChat.fold(false); return packCommunity.start(p, "side"); }
  if (kind === "ask" && $("#screenChat")) return screenChat.open({ focus: true });
  // "change": the AI picks the safe way (own extension, value or code fork, skin) by the rules in rules/BRIDGE.md
  if (kind === "change") chatOpenDraft((p ? tr("「{0}」パック（画面: {1}）を自分用に変えたい。", { 0: packDisplayName(p), 1: screen })
    : tr("「{0}」の画面を自分用に変えたい。", { 0: screen })) + "\n");
  else chatOpenDraft(p ? packAiDraft(p, screen) : tr("「{0}」の画面について。", { 0: screen }) + "\n");
}

// Menus of the compact chat header: more actions, and the conversations started on this screen.
let screenAiMenuBy = "[data-screen-options]";
const screenAiMenuOwner = () => $(screenAiMenuBy) || $("#packAiBtn");
function screenAiMenuClose(focus = false) {
  const m = $("#packAiMenu"); if (!m) return;
  m.remove();
  const b = screenAiMenuOwner();
  b?.setAttribute("aria-expanded", "false");
  if (focus) b?.focus();
}

function screenAiMenu() {
  const m = screenAiMenuNew("[data-screen-options]");
  if (!m) return;
  m.innerHTML = `<button type="button" role="menuitem" data-screen-ai="ask">${I.chat}<span>${tr("この画面について聞く")}</span></button>
    <button type="button" role="menuitem" data-screen-ai="change">${I.edit}<span>${tr("この画面を自分用に変える")}</span></button>
    ${packCommunity.eligible(packAiOf($("#view").dataset.route)) ? `<button type="button" role="menuitem" data-screen-ai="community">${I.users}<span>${tr("この画面の相談")}</span></button>` : ""}`;
  const action = PACK_CHAT.get($("#view").dataset.route)?.action;
  if (action) {
    const item = document.createElement("button");
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.innerHTML = `${I.plus}<span>${esc(tr(action.label))}</span>`;
    item.onclick = () => { screenAiMenuClose(true); action.run(); };
    m.prepend(item);
  }
  screenAiMenuShow(m);
}

/** Returns null when the button closes the menu it had opened. */
function screenAiMenuNew(by) {
  const open = $("#packAiMenu") && screenAiMenuBy === by;
  screenAiMenuClose();
  if (open) return null;
  screenAiMenuBy = by;
  const m = document.createElement("div");
  m.id = "packAiMenu"; m.className = "pack-ai-menu"; m.setAttribute("role", "menu");
  m.setAttribute("aria-label", screenAiMenuOwner().getAttribute("aria-label") || "");
  return m;
}
function screenAiMenuShow(m) {
  const b = screenAiMenuOwner(), r = b.getBoundingClientRect(), above = r.top - 16, below = innerHeight - r.bottom - 16;
  document.body.append(m);
  m.style.right = `${Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, innerWidth - r.right))}px`;
  if (m.offsetHeight > above && below > above) Object.assign(m.style, { top: `${r.bottom + 8}px`, maxHeight: `${below}px` });
  else Object.assign(m.style, { bottom: `${Math.max(8, innerHeight - r.top + 8)}px`, maxHeight: `${above}px` });
  b.setAttribute("aria-expanded", "true");
  m.querySelector("button").focus();
}

document.addEventListener("click", (e) => {
  const item = e.target instanceof Element && e.target.closest("[data-screen-ai]");
  if (item) { screenAiMenuClose(); screenAiOpen(item.dataset.screenAi); return; }
  if ($("#packAiMenu") && !(e.target instanceof Element && e.target.closest("#packAiMenu, #packAiBtn, [data-screen-options], [data-screen-history]"))) screenAiMenuClose();
});
document.addEventListener("keydown", (e) => {
  const m = $("#packAiMenu"); if (!m) return;
  if (e.key === "Escape") { e.preventDefault(); screenAiMenuClose(true); return; }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = [...m.querySelectorAll("[role=menuitem]")], i = items.indexOf(document.activeElement);
  e.preventDefault();
  items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
});

// Keep workspace requests next to the screen that launched them.
async function chatOpenDraft(draft, options = {}) {
  if (options.open !== false && draft && screenChat.canRequest(options)) {
    return screenChat.open({ request: { ...options, text: draft } });
  }
  const pane = await chatCreateDraft(draft, options);
  if (pane && options.open !== false) await chatShowDraft(pane);
  return pane;
}

// A new conversation keeps the old pane's text and attachments separate.
async function chatCreateDraft(draft, { images = [], files = [], valid = () => true, proj = "", place, task = null, title, into } = {}) {
  if (!SERVED) { toast(tr("チャットは serve 経由（http://localhost:8765）で使えます"), "err"); return false; }
  if (!await chatPanelCanSwitch() || !valid()) return false;
  if (images.length && !chatAgent(chatNewAgentId()).images) throw Error(tr("チャットで画像を送れるAIを選んでください"));
  const busy = p => chatRuns().some(r => r.msgs === p.msgs) || !!chatSess(p.cur)?.running;
  let i = CH.panes.indexOf(into);   // the pane to reuse, when the caller names one
  if (i < 0) i = CH.panes.findIndex(p => !p.cur && !p.msgs.length && !p.draft && !p.imgs.length && !p.files.length && !busy(p));
  if (i < 0 && CH.panes.length < CHAT_MAX_PANES) i = CH.panes.length;
  // A finished conversation can be replaced after saving its draft.
  const canReplace = p => p.cur && !busy(p);
  if (i < 0) i = canReplace(CH.panes[CH.ap]) ? CH.ap : CH.panes.findIndex(canReplace);
  if (i < 0) {
    toast(tr("チャットの窓を1つ空けてから、もう一度お試しください"), "warn");
    return false;
  }
  if (CH.panes[i]) chatStash(CH.panes[i]);
  const pane = chatPane({ ...(place === undefined ? {} : { place }), proj: proj || "", task: task || null, title, agent: CH.agent, draft, imgs: images, files, draftSlot: "screen:" + aiRequestId() });
  CH.panes[i] = pane;
  CH.ap = i;
  chatStash(pane);
  chatSavePanes();
  return pane;
}

async function chatShowDraft(pane) {
  if (!CH.panes.includes(pane) || pane.cur) return;
  await chatActivate(CH.panes.indexOf(pane));
  if (CH.panes[CH.ap] !== pane) return;
  if (route() === "chat") render(false);
  else location.hash = "#/chat";
  await new Promise(resolve => requestAnimationFrame(resolve));
  const ta = chatTa(CH.panes.indexOf(pane));
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); chatGrow(ta); }
}

let screenAiRoute = "";
function screenAiPaint() {
  const b = screenAiButton, view = $("#view");
  const anchor = $("[data-screen-ai-anchor]", view);
  if (anchor && b.parentElement !== anchor) anchor.append(b);
  if (!anchor && b.previousElementSibling !== view) view.after(b);
  screenChat.paint();
  const r = view.dataset.route;
  if (r !== screenAiRoute) { screenAiRoute = r; screenAiMenuClose(); }   // quiet repaints keep the menu open
  b.hidden = !SERVED || !r || r === "chat" || r === "bots";   // screens that are a chat already: the button would sit on their send button
  if (!b.hidden) {
    const label = tr("「{0}」について AI と話す", { 0: packAiOf(r) ? packDisplayName(packAiOf(r)) : screenAiTitle(r) });
    b.title = label;
    b.setAttribute("aria-label", label);
  }
}

const screenAiButton = (() => {
  const b = document.createElement("button");
  b.type = "button"; b.id = "packAiBtn"; b.className = "pack-ai-fab"; b.hidden = true;
  b.setAttribute("aria-controls", "screenChat"); b.setAttribute("aria-expanded", "false");
  b.innerHTML = aiOrb(true);
  b.addEventListener("click", () => screenChat.open());
  $("#view").after(b);
  Bridge.on("render", screenAiPaint);
  return b;
})();
