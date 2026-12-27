/* Bridge — チャットの右パネル（タブ）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 右の列（chat-doc.js の資料パネル）にタブを付ける =================
// 会話の上の帯の［右パネル］で開く・閉じる。新しいタブは「開く」画面（検索・URL・フォルダ・変更・新しい順）。
// タブと開閉状態は会話ごとに、このページを開いている間だけ覚える。
const chatPanelKey = () => CH.cur || CH.msgs;
const chatPanels = new Map();

// Only the desktop chat needs visual tabs. Defer these scripts until its
// first log is drawn, in locale-before-renderer order.
let visualLoading;
function chpLoadVisual() {
  if (visualLoading) return visualLoading;
  if (typeof chatVisual !== "undefined" && typeof chatVisualLibrary !== "undefined") return;
  const sources = [];
  if (typeof chatVisual === "undefined") sources.push("js/locales/chat-visual.js");
  if (typeof chatVisualLibrary === "undefined") sources.push("js/features/chat-visual-library.js");
  if (typeof chatVisual === "undefined") sources.push("js/features/chat-visual.js");
  // Retry missing scripts on the next visit without reinstalling the observer.
  visualLoading = Promise.all(sources.map(src => new Promise(done => {
    const script = document.createElement("script");
    script.async = false;
    script.src = src;
    script.onload = script.onerror = () => done();
    document.head.append(script);
  }))).finally(() => { visualLoading = null; });
  return visualLoading;
}
let CHP = { tabs: [], cur: "", q: "", open: false };
let chpOwner = chatPanelKey();
let chpDrawerPanel = null;
let chpVisit = 0;
function chatPanelOpening() {
  if (!chatVisible()) return () => true;
  const visit = chpVisit;
  return () => visit === chpVisit && chatVisible();
}
let chpEditingCheck = null;
function chatPanelCanSwitch() {
  if (!drawer.classList.contains("open") || !drawer.classList.contains("doc")) return true;
  if (CODEV.busy || DOCED.busy) return false;
  if (!codeDirty() && !(docEditing() && DOCED.dirty)) return true;
  if (!chpEditingCheck) chpEditingCheck = docEditLeaveOk().finally(() => { chpEditingCheck = null; });
  return chpEditingCheck;
}
function chatPanelSwitch() {
  const key = chatPanelKey();
  if (key === chpOwner) return;
  const open = chpDrawerPanel === CHP && drawer.classList.contains("open");
  if (open) {
    CHP.open = true;
    chpHide();
  }
  Object.assign(CHP, { dir: CHD.dir, dirCwd: CHD.dirCwd, view: CHD.view });
  if (CHP.tabs.length) chatPanels.set(chpOwner, CHP);
  chpOwner = key;
  CHP = chatPanels.get(key) || { tabs: [], cur: "", q: "", open: false };
  Object.assign(CHD, { dir: CHP.dir || "", dirCwd: CHP.dirCwd, view: CHP.view });
  const visit = ++chpVisit;
  const tab = CHP.tabs.find((t) => chpKey(t) === CHP.cur);
  if (CHP.open && tab && chatVisible()) queueMicrotask(() => {
    if (visit === chpVisit && !drawer.classList.contains("open")) chpOpen(tab, null, true);
  });
}
function chpHide() {
  docEditEnd();
  codeDispose();
  DOCS.cur = null;
  hideDrawer(false);
  $("#drawerBody").replaceChildren();
  chatDockSync();
}
function chatPanelClosed() {
  if (chpDrawerPanel) chpDrawerPanel.open = false;
}
function chatPanelStarted(msgs, sid) {
  const panel = chpOwner === msgs ? CHP : chatPanels.get(msgs);
  if (panel) chatPanels.set(sid, panel);
  chatPanels.delete(msgs);
  if (chpOwner === msgs) chpOwner = sid;
}
const CHP_MAX = 8;
/** The right panel of a conversation, also one that is not on screen (key: its id, or its messages while it is new). */
function chpPanelOf(key = chpOwner, make = true) {
  if (key === chpOwner) return CHP;
  if (!chatPanels.has(key) && make) chatPanels.set(key, { tabs: [], cur: "", q: "", open: false });
  return chatPanels.get(key);
}
const chpKey = (t) => t.kind + ":" + (t.kind === "web" && t.id ? t.id : t.path || t.url || t.sid || t.id || "");
const chpBase = (p) => String(p || "").split("/").filter(Boolean).pop() || p;
function chpLabel(t) {
  if (t.kind === "home") return tr("新しいタブ");
  if (t.kind === "folder") return tr("フォルダ");
  if (t.kind === "changes") return tr("変更");
  if (t.kind === "follow") return tr("この応答の変更");
  if (t.kind === "weblib") return tr("ブックマークと履歴");
  if (t.kind === "visuals") return tr("保存した表示");
  if (t.kind === "visual") return t.title;
  if (t.kind === "pictures") return tr("画像の比較");
  if (t.kind === "watch") return tr("AI の画面");
  if (t.kind === "term") return t.title || tr("ターミナル");
  if (t.kind === "screen") return chpScreen(t.id)?.title || t.title || t.id;
  if (t.kind === "web") { if (t.title) return t.title; try { return new URL(t.url).host; } catch { return "Web"; } }
  return chpBase(t.path);
}
const CHP_ICON = { home: "plus", folder: "folder", changes: "swap", follow: "swap", web: "globe", doc: "file", term: "term", screen: "split", weblib: "star", watch: "eye", pictures: "image", visual: "split", visuals: "archive" };
// サイドバーの項目（今日・カレンダーなど）を1つずつ。週／月のような中の切り替えは、開いた画面の上で選ぶ。
// id はサイドバーの項目。開くのはその中で最後に見た画面（サイドバーと同じ）。会話の画面そのものは入れない
function chpScreens() {
  return columnScreens().filter((screen) => screen.group !== "chat")
    .map((screen) => ({ id: screen.group, title: screen.title, icon: screen.icon, route: () => columnScreenTarget(screen) }));
}
const chpScreen = (id) => chpScreens().find((x) => x.id === id);

// 今、右の列に出ているもの
function chpDetect(m) {
  if (m.dataset.chp === "web") return { kind: "web", id: m.dataset.wid, url: m.dataset.url, title: m.dataset.title };
  if (m.dataset.chp === "term") return { kind: "term", id: m.dataset.term, title: m.dataset.title };
  if (m.dataset.chp === "visual") return CHP.tabs.find(t => t.kind === "visual" && t.id === m.dataset.visualId);
  if (m.dataset.chp === "screen") return { kind: "screen", id: m.dataset.route, title: m.dataset.title };
  if (m.dataset.chp) return { kind: m.dataset.chp };
  if (m.classList.contains("chat-follow-panel")) return { kind: "follow" };
  if (m.classList.contains("chat-web-doc")) { const u = m.querySelector(".mdoc-path")?.title; return u ? { kind: "web", url: u } : null; }
  if (m.querySelector(".aied-h")) return String(CODEV.path || "").startsWith("ai:") ? { kind: "changes", sid: CODEV.path.slice(3) } : null;
  const p = m.querySelector(".mdoc-bar [data-doc-path]")?.dataset.docPath;
  return p ? { kind: "doc", path: p } : null;
}
// タブに入れる。今のタブが「新しいタブ」なら、そこを置き換える（ブラウザと同じ）
function chpNote(t, CHP = chpPanelOf()) {
  const k = chpKey(t);
  const had = CHP.tabs.find((x) => chpKey(x) === k);
  if (had) { Object.assign(had, t); CHP.cur = k; return; }   // 同じタブの中で移った（Web の行き先・題など）
  const i = CHP.tabs.findIndex((x) => chpKey(x) === CHP.cur);
  if (i >= 0 && CHP.tabs[i].kind === "home" && t.kind !== "home") CHP.tabs[i] = t;
  else CHP.tabs.splice(i < 0 || t.kind === "home" ? CHP.tabs.length : i + 1, 0, t);   // 新しいタブは最後に、開いたものは今のタブの隣に
  while (CHP.tabs.length > CHP_MAX) CHP.tabs.splice(CHP.tabs.findIndex((x) => chpKey(x) !== k), 1);
  CHP.cur = k;
}
function chpStrip() {
  return `<div class="chp-tabs" role="tablist" aria-label="${tr("右パネルのタブ")}">${CHP.tabs.map((t) => {
    const k = chpKey(t), on = k === CHP.cur, name = chpLabel(t);
    return `<div class="chp-tab${on ? " on" : ""}" title="${esc(t.path || t.url || name)}"><button type="button" role="tab" aria-selected="${on}" data-chp-tab="${esc(k)}">${(t.kind === "screen" && chpScreen(t.id)?.icon) || I[CHP_ICON[t.kind]] || I.file}<span>${esc(name)}</span></button>${xBtn(`data-chp-close="${esc(k)}"`, tr("{0} を閉じる", { 0: name }), "chp-x")}</div>`;
  }).join("")}${iconBtn(I.plus, tr("新しいタブ"), "data-chp-new", { cls: "sm chp-add" })}</div>`;
}
// chat-doc.js の chatDockSync から呼ばれる（右の列に何かを出すたび）
function chatPanelSync() {
  const m = $("#drawerBody > .mdoc");
  const dock = !!m && drawer.classList.contains("dock");
  const old = m?.querySelector(":scope > .chp-tabs"), x = old?.scrollLeft || 0; old?.remove();
  drawer.classList.toggle("chp", dock);
  const t = m && chatVisible() && chpDetect(m);
  chpDrawerPanel = t ? CHP : null;
  if (t) chpNote(t);
  if (!dock) { chpBtnSync(); return; }
  m.insertAdjacentHTML("afterbegin", chpStrip());
  // タブが多くて横にはみ出すとき: 前の位置を保ち、今のタブが見えるように
  const strip = m.firstElementChild, on = strip.querySelector(".chp-tab.on"); strip.scrollLeft = x;
  if (on && (on.offsetLeft < strip.scrollLeft || on.offsetLeft + on.offsetWidth > strip.scrollLeft + strip.clientWidth)) strip.scrollLeft = on.offsetLeft - 12;
  chpBtnSync();
}

// ---- 開く ----
const chpSid = () => (CH.cur && chatSess(CH.cur) ? CH.cur : "");
function chpShell(kind, title, body, attrs = "") {
  return `<div class="mdoc chp-view" data-chp="${kind}" ${attrs}><div class="mdoc-bar"><strong class="mdoc-path chp-title">${esc(title)}</strong>
    ${closeBtn('data-doc-close', { cls: "sm mdoc-close", escKey: true })}</div>${body}</div>`;
}
function chpShow(html, from) {
  DOCS.cur = null; DOCS.stack = [];
  if (typeof codeDispose === "function") codeDispose();
  CHD.on = true;
  openDrawer(html, drawer.classList.contains("open") && drawer.classList.contains("dock"), { center: true, from, focus: false });
}
function chpHomeHtml() {
  const sid = chpSid(), cwd = chatDocCwd();
  const card = (attrs, icon, name, note, off) => `<button type="button" class="chp-card" ${attrs} ${off ? "disabled" : ""}>${I[icon]}<b>${esc(name)}</b><small>${esc(note)}</small></button>`;
  return chpShell("home", tr("新しいタブ"), `<div class="chp-home">
    <label class="chp-search">${I.globe}<input type="search" data-chp-q value="${esc(CHP.q)}" placeholder="${tr("ファイル・Web を検索するか、URL を入力")}" aria-label="${tr("ファイル・Web を検索するか、URL を入力")}" enterkeyhint="go" autocomplete="off"></label>
    <div class="chp-hits">${chpHits()}</div>
    <div class="chp-terms"></div>
    <div class="chp-h">${tr("開く")}</div>
    <div class="chp-cards">
      ${card("data-chat-split", "chat", tr("会話を追加"), tr("もう1つ会話を並べます（最大{0}つ）", { 0: CHAT_MAX_PANES }), CH.panes.length >= CHAT_MAX_PANES)}
      ${card("data-screen-columns-open", "split", tr("画面を並べる"), tr("サイドバーの画面を2列・3列に表示"), false)}
      ${card('data-chp-open="visuals"', "archive", tr("保存した表示"), tr("表や試算をもう一度開く"))}
      ${card(`data-chp-open="folder"`, "folder", tr("フォルダ"), cwd ? chpBase(cwd) : tr("会話のフォルダがありません"), !cwd)}
      ${card(`data-chp-open="recent"`, "clock", tr("新しい順"), tr("最近変わった資料"), !cwd)}
      ${card(`data-chp-open="changes"`, "swap", tr("変更"), sid ? tr("この会話で AI が直したファイル") : tr("会話を始めると見られます"), !sid)}
      ${card(`data-chp-open="watch"`, "eye", tr("AI の画面"), tr("AI が見ているアプリやブラウザー"), !chatWatch.any(CH.msgs))}
      ${card(`data-chp-open="term"`, "term", tr("ターミナル"), cwd ? tr("{0} で開く", { 0: chpBase(cwd) }) : tr("会話のフォルダがありません"), !cwd)}
    </div>${typeof webLibHomeHtml === "function" ? webLibHomeHtml() : ""}${chpScreenCards()}</div>`);
}
// 2つ目のアプリ: サイドバーの画面を右のタブで開く（「画面を並べる」と同じ仕組みの iframe）
function chpScreenCards() {
  const list = chpScreens(); if (!list.length) return "";
  return `<div class="chp-h">${tr("画面")}</div><div class="chp-screens">${list.map((x) =>
    `<button type="button" class="chp-scr" data-chp-screen="${esc(x.id)}" title="${esc(x.title)}">${x.icon || I.split}<span>${esc(x.title)}</span></button>`).join("")}</div>`;
}
function chpScreenHtml(s) {
  return chpShell("screen", s.title, `<iframe class="chp-screen-frame" title="${esc(s.title)}"></iframe>`, `data-route="${esc(s.id)}" data-title="${esc(s.title)}"`);
}
// 検索: 会話のフォルダの資料を名前で。URL らしければ「開く」を先頭に
function chpUrl(q) {
  q = q.trim(); if (!q || /\s/.test(q)) return null;
  if (!/^https?:\/\//i.test(q)) { if (!/^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$)/.test(q)) return null; q = "https://" + q; }
  return chatWebUrl(q);
}
function chpHits() {
  const q = CHP.q.trim(); if (!q) return "";
  const url = chpUrl(q);
  const web = url ? `<button type="button" class="chat-pick-opt chat-doc-row" data-chp-web="${esc(url.href)}">${I.globe}<span><b>${esc(url.href)}</b><small>${tr("右に開く（埋め込めないサイトは本文だけ）")}</small></span></button>` : "";
  const cwd = chatDocCwd(), base = cwd.replace(/\/$/, "") + "/", ql = q.toLowerCase();
  const hits = cwd ? (DOCS.list || []).filter((d) => d.path.startsWith(base) && d.path.slice(base.length).toLowerCase().includes(ql)).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 30) : [];
  const rows = hits.map((d) => { const sub = d.path.slice(base.length), i = sub.lastIndexOf("/"); return `<button type="button" class="chat-pick-opt chat-doc-row" data-chat-docpick="${esc(d.path)}">${I.file}<span><b>${esc(sub.slice(i + 1))}</b>${i > 0 ? `<small>${esc(sub.slice(0, i))}</small>` : ""}</span><em>${esc(d.mtime ? d.mtime.slice(5) : "")}</em></button>`; }).join("");
  const find = url ? "" : `<button type="button" class="chat-pick-opt chat-doc-row" data-chp-search="${esc(q)}">${I.globe}<span><b>${tr("「{0}」を Web で検索", { 0: esc(q) })}</b><small>${tr("右のタブに結果を出します")}</small></span></button>`
    + `<button type="button" class="chat-pick-opt chat-doc-row" data-chp-ask="${esc(q)}">${I.spark}<span><b>${tr("AI に調べてもらう")}</b><small>${tr("チャットの入力欄に頼み方を入れます（送るのは自分で）")}</small></span></button>`;
  return web + rows + (typeof webLibHits === "function" ? webLibHits(q) : "") + find;
}
function chpFolderHtml(view) {
  CHD.view = view === "recent" ? "recent" : "tree";
  const menu = chatDocMenu();
  return chpShell("folder", tr("フォルダ"), menu ? `<div class="chp-folder">${menu}</div>` : `<p class="sub chp-none">${tr("この会話のフォルダには、開ける資料がありません")}</p>`);
}
async function chpOpen(t, from, restoring = false) {
  if (!chatVisible() || (!chatDockFits() && t.kind !== "doc")) return;
  const visit = chpVisit;
  if (t.kind !== "changes" && String(CODEV.path || "").startsWith("ai:")) CODEV.path = null;   // 読み込み中の「変更」が、後から開いたタブを上書きしないように
  if (t.kind === "home" || t.kind === "folder") {
    if (!DOCS.list) await loadDocs();
    if (visit !== chpVisit || !chatVisible()) return;
    chpShow(t.kind === "home" ? chpHomeHtml() : chpFolderHtml(t.view || (restoring && CHP.view)), from);
    if (t.kind === "home") { if (!restoring) drawer.querySelector("[data-chp-q]")?.focus(); termFillHome(); }
    return;
  }
  if (t.kind === "changes") { const sid = t.sid || chpSid(); if (sid) openAiSession(sid, null, from); return; }
  if (t.kind === "follow") { if (!chatFollowShow(t.changes || chatFollowChanges.get(CH.msgs), true)) chpOpen({ kind: "changes" }, from); return; }
  if (t.kind === "web") { const W = t.id && WEBS.get(t.id); if (W?.info) { webRender(t.id, W.mode || "page", from); return; } const u = chatWebUrl(t.url); if (u) chatOpenWeb(u, "", from, t.id); return; }
  if (t.kind === "weblib") { webLibShow(from); return; }
  if (t.kind === "visuals") {
    await chpLoadVisual();
    if (visit !== chpVisit || !chatVisible()) return;
    if (typeof chatVisualLibrary === "undefined" || typeof chatVisual === "undefined")
      return toast(tr("保存した表示を扱えませんでした。もう一度お試しください"), "err");
    return chatVisualLibrary.show(from);
  }
  if (t.kind === "visual") { chatVisual.show(t, from); return; }
  if (t.kind === "pictures") { chatPictures.show(t, from); return; }
  if (t.kind === "watch") { chatWatch.show(from); return; }
  if (t.kind === "term") { if (t.id) termShow(t.id, from); else termNew(chatDocCwd(), from); return; }
  if (t.kind === "screen") {
    const s = chpScreen(t.id); if (!s) return;
    chpShow(chpScreenHtml(s), from);
    const f = drawer.querySelector(".chp-screen-frame"); if (f) columnNavigate(f, s.route());
    return;
  }
  if (t.kind === "doc") openDoc(t.path, { from, focus: !restoring });
}

// ---- 会話の上の帯のボタン ----
function chatPanelBtn() {
  if (!SERVED) return "";
  const on = drawer.classList.contains("open") && drawer.classList.contains("dock");
  return `${iconBtn(I.panel, tr("右パネル"), `data-chat-panel aria-pressed="${on}"`, { cls: `sm chp-toggle${on ? " on" : ""}`, tip: tr("右パネル|会話を追加したり、資料や Web を横に開いたりできます") })}`;
}
function chpBtnSync() {
  const on = drawer.classList.contains("open") && drawer.classList.contains("dock");
  $$("[data-chat-panel]").forEach((b) => { b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
}
new MutationObserver(chpBtnSync).observe(drawer, { attributes: true, attributeFilter: ["class"] });

document.addEventListener("click", (e) => {
  const el = e.target instanceof Element && e.target; if (!el) return;
  let b;
  if ((b = el.closest("[data-chat-panel]"))) {
    e.preventDefault();
    if (drawer.classList.contains("open") && drawer.classList.contains("dock")) { closeDrawer(); return; }
    chpOpen(CHP.tabs.find((x) => chpKey(x) === CHP.cur) || { kind: "home" }, b); return;
  }
  if (!drawer.contains(el)) return;
  if ((b = el.closest("[data-chp-tab]"))) { e.preventDefault(); const t = CHP.tabs.find((x) => chpKey(x) === b.dataset.chpTab); if (t && chpKey(t) !== CHP.cur) chpOpen(t, b); return; }
  if ((b = el.closest("[data-chp-new]"))) { e.preventDefault(); CHP.q = ""; const home = CHP.tabs.find((x) => x.kind === "home"); if (home) CHP.cur = "home:"; chpOpen({ kind: "home" }, b); return; }
  if ((b = el.closest("[data-chp-close]"))) {
    e.preventDefault(); e.stopPropagation();
    const k = b.dataset.chpClose, i = CHP.tabs.findIndex((x) => chpKey(x) === k); if (i < 0) return;
    const gone = CHP.tabs.splice(i, 1)[0];
    if (gone.kind === "term") termClose(gone.id);
    if (k !== CHP.cur) { b.closest(".chp-tab")?.remove(); return; }
    const next = CHP.tabs[Math.min(i, CHP.tabs.length - 1)];
    CHP.cur = next ? chpKey(next) : "";
    if (next) chpOpen(next, b); else closeDrawer();
    return;
  }
  if ((b = el.closest("[data-chp-open]"))) { e.preventDefault(); const v = b.dataset.chpOpen; chpOpen(v === "recent" ? { kind: "folder", view: "recent" } : { kind: v }, b); return; }
  if ((b = el.closest("[data-chp-screen]"))) { e.preventDefault(); chpOpen({ kind: "screen", id: b.dataset.chpScreen }, b); return; }
  if ((b = el.closest("[data-chp-search]"))) { e.preventDefault(); webSearch(b.dataset.chpSearch, "", b); return; }
  if ((b = el.closest("[data-chp-ask]"))) { e.preventDefault(); webAskAi(b.dataset.chpAsk); return; }
  if ((b = el.closest("[data-chp-web]"))) { e.preventDefault(); const u = chatWebUrl(b.dataset.chpWeb); if (u) chatOpenWeb(u, u.host, b); }
});
document.addEventListener("input", (e) => {
  const q = e.target.closest?.("[data-chp-q]"); if (!q) return;
  CHP.q = q.value; const box = drawer.querySelector(".chp-hits"); if (box) box.innerHTML = chpHits();
});
document.addEventListener("keydown", (e) => {
  const q = e.target.closest?.("[data-chp-q]"); if (!q || e.key !== "Enter" || e.isComposing) return;
  e.preventDefault(); drawer.querySelector(".chp-hits [data-chp-web], .chp-hits [data-chat-docpick], .chp-hits [data-chp-search]")?.click();
});
