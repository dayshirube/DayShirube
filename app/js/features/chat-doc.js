/* Bridge — チャットの横に資料を出す（資料パネル）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= チャットの画面では、資料のビューアを右に「並べて」出す =================
// 資料のビューア（docs.js の openDoc。Markdown・図・HTML・PDF・コード）をそのまま使い、チャットの画面のときだけ
// 中央の窓ではなく右の列に置く（背景を暗くしない。チャットに書きながら読める）。AI が直したら読み直す。
// 「中央に出す」で一時的に大きく見られる。外側を押す・Esc で右の列に戻る（閉じない）。閉じて開き直すと右の列から。幅は左の端のドラッグで変える。
const CHD = { on: true, w: +localStorage.getItem("focus-chat-dock-w") || 0 };
const chatDockFits = () => matchMedia("(min-width: 861px)").matches && !document.documentElement.matches("[data-screen-columns], [data-column-frame]");
const chatDockWant = () => chatVisible() && CHD.on && chatDockFits() && !!drawer.querySelector(".mdoc");
const chatDockW = () => Math.round(Math.max(360, Math.min(innerWidth - 520, CHD.w || Math.min(innerWidth * 0.46, 860))));
// openDrawer・closeDrawer・切り替えのたびに呼ぶ。右に並べるか（.dock）と、背景を暗くするかを決める
function chatDockSync() {
  if (!drawer.classList.contains("open")) CHD.on = true;   // 新しく開くときは、いつも右の列から
  const dock = chatDockWant();
  drawer.classList.toggle("dock", dock);
  drawer.setAttribute("aria-modal", dock ? "false" : "true");
  if (dock) {
    const tb = $(".topbar"); document.documentElement.style.setProperty("--dock-top", Math.max(12, Math.round(tb ? tb.getBoundingClientRect().bottom + 12 : 12)) + "px");
    document.documentElement.style.setProperty("--dock-w", chatDockW() + "px");
  }
  if (drawer.classList.contains("open")) backdrop.classList.toggle("open", !dock);
  const button = drawer.querySelector("[data-doc-dock]");
  const restoreFocus = button && button === document.activeElement;
  if (button) button.outerHTML = chatDockBtn();
  if (typeof chatPanelSync === "function") chatPanelSync();   // 右の列のタブ（chat-panel.js）
  if (restoreFocus) drawer.querySelector("[data-doc-dock]")?.focus({ preventScroll: true });
}
// 資料のビューアの上の帯に出すボタン（チャットの画面のときだけ）
function chatDockBtn() {
  if (!chatVisible()) return "";
  const label = tr(CHD.on ? "中央に出す" : "横に並べる");
  const tip = tr(CHD.on ? "右に並べるのをやめて、画面の中央に大きく出す" : "チャットの右に並べて出す（書きながら読める）");
  const icon = CHD.on ? I.centerWindow : I.split;
  return `<button type="button" class="icon-btn sm" data-doc-dock aria-label="${label}" title="${tip}">${icon}</button>`;
}
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element) || !e.target.closest("[data-doc-dock]")) return;
  e.preventDefault(); e.stopPropagation();
  CHD.on = !CHD.on; chatDockSync();
});
// 中央に出しているとき（チャットの画面）: 外側を押す・Esc は、閉じずに右の列へ戻す
const chatDockCentered = () => drawer.classList.contains("open") && !CHD.on && !!drawer.querySelector(".mdoc") && chatVisible() && chatDockFits();
backdrop.addEventListener("click", (e) => { if (!chatDockCentered()) return; e.stopImmediatePropagation(); CHD.on = true; chatDockSync(); }, true);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !chatDockCentered() || document.querySelector("dialog[open]")) return;
  if (typeof docEditing === "function" && docEditing()) return;   // 編集中の Esc は今までどおり
  e.preventDefault(); e.stopImmediatePropagation(); CHD.on = true; chatDockSync();
}, true);
addEventListener("resize", () => {
  if (!drawer.classList.contains("open") || !drawer.classList.contains("doc") || !chatVisible()) return;
  chatDockSync();
  docSizeApply();
});
// 右に資料を出したまま、チャットの入力欄で Esc を押しても資料は閉じない（入力欄から外れるだけ）
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !drawer.classList.contains("dock") || !drawer.classList.contains("open") || !e.target.classList?.contains("chat-input")) return;
  e.preventDefault(); e.stopImmediatePropagation(); e.target.blur();
}, true);

function chatWebUrl(href) {
  if (!/^(https?:\/\/|\/\/)/i.test(href || "")) return null;
  try {
    const url = new URL(href, location.href);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function chatOpenWebWindow(url) {
  const width = chatDockW();
  const height = Math.max(320, innerHeight - 24);
  const left = Math.round(screenX + outerWidth - width - 12);
  const top = Math.round(screenY + Math.max(0, outerHeight - innerHeight));
  window.open(url.href, "_blank", `popup,noopener,noreferrer,width=${width},height=${height},left=${left},top=${top}`);
}

document.addEventListener("click", async (e) => {
  const windowLink = e.target.closest?.(".chat-web-doc [data-chat-web-window]");
  if (windowLink && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
    const url = chatWebUrl(windowLink.getAttribute("href"));
    if (url) { e.preventDefault(); chatOpenWebWindow(url); }
    return;
  }
  const button = e.target.closest?.(".chat-md .chat-source-open");
  if (!button || !chatVisible() || !chatDockFits()) return;
  const link = button.previousElementSibling;
  if (!link?.matches("a.chat-source[href]")) return;
  const url = chatWebUrl(link.getAttribute("href"));
  if (url) chatOpenWeb(url, link.textContent.trim(), button);
});
// Web のページを右の列に出す chatOpenWeb は chat-web.js

// 確定した編集を応答ごとにため、選んでいる会話の差分を右の列に出す。
CHD.follow = localStorage.getItem("focus-chat-follow") === "1";
const CHAT_FOLLOW_LIMIT = 50;
const chatFollowChanges = new WeakMap();
const chatFollowPanel = () => drawer.classList.contains("open") && drawer.querySelector(".chat-follow-panel");

function chatFollowEdits(run, events) {
  // 差分は会話が受け取ったイベントから表示する。本文を開くときは資料ビューアでアクセス範囲を確かめる。
  const edits = events.filter((e) => (e.k === "edit" || (e.k === "tool" && !e.pending)) && e.path);
  if (!edits.length) return;
  let changes = chatFollowChanges.get(run.msgs);
  if (changes?.job !== run.job) {
    changes = { job: run.job, msgs: run.msgs, edits: [], count: 0 };
    chatFollowChanges.set(run.msgs, changes);
  }
  changes.edits = changes.edits.concat(edits).slice(-CHAT_FOLLOW_LIMIT);
  changes.count += edits.length;
  if (run.msgs === CH.msgs && chatFollowShow(changes)) return;
  if (drawer.classList.contains("open") && edits.some((e) => e.path === DOCS.cur?.path)) docsCheck();
}

function chatFollowRow(edit, open) {
  const { path, name, hunks, add, del } = edit;
  const parts = path.split("/");
  const file = parts.pop(), parent = parts.slice(-2).join("/");
  const label = name === "Write" ? tr("作成") : name === "Delete" ? tr("削除") : tr("編集");
  const bodyLink = name !== "Delete" && CHAT_DOC_RE.test(path)
    ? `<button type="button" class="btn sm" data-doc="${esc(path)}">${tr("本文を開く")}</button>` : "";
  return `<details class="chat-follow-edit"${open ? " open" : ""}>
    <summary title="${esc(path)}"><span class="chat-follow-file"><b>${esc(file)}</b>${parent ? `<small>${esc(parent)}</small>` : ""}</span><span class="sub">${label}</span>${chatLnHtml(add, del)}</summary>
    <div class="chat-follow-change">${hunks?.length ? chatMiniDiff(hunks) : `<p class="sub">${tr("行ごとの差分はありません")}</p>`}${bodyLink}</div>
  </details>`;
}

// force: 右パネルのタブから開き直すとき（追いかけるがオフでも、ほかの資料を出していても出す）
function chatFollowShow(changes, force = false) {
  if (!changes || (!CHD.follow && !force) || !CHD.on || !chatVisible() || !chatDockFits()) return false;
  const open = drawer.classList.contains("open");
  if (open && (docEditing() || CODEV.editing || CODEV.busy || (!force && (!drawer.classList.contains("dock") || drawer.querySelector(".chat-web-doc"))))) return false;
  let panel = chatFollowPanel();
  if (!panel) {
    DOCS.cur = null;
    DOCS.stack = [];
    codeDispose();
    openDrawer(`<div class="mdoc chat-follow-panel"><div class="mdoc-bar">
      <strong class="mdoc-path">${tr("この応答での変更")}</strong>${chatDockBtn()}
      <button type="button" class="icon-btn sm mdoc-close" data-doc-close aria-label="${tr("閉じる")}" title="${tr("閉じる（Esc）")}">${I.x}</button>
    </div><div class="chat-follow-list"></div></div>`, open, { center: true, focus: false });
    panel = chatFollowPanel();
  }
  const list = panel.querySelector(".chat-follow-list");
  const count = panel.changes === changes ? panel.count : 0;
  if (count === changes.count) return true;
  if (!count) list.replaceChildren();
  const atTop = drawer.scrollTop < 32;
  if (atTop && list.firstElementChild) list.firstElementChild.open = false;
  const rows = changes.edits.slice(-(changes.count - count)).reverse();
  list.insertAdjacentHTML("afterbegin", rows.map((edit, i) => chatFollowRow(edit, i === 0)).join(""));
  while (list.childElementCount > CHAT_FOLLOW_LIMIT) list.lastElementChild.remove();
  if (atTop) drawer.scrollTop = 0;
  panel.changes = changes;
  panel.count = changes.count;
  chpNote({ kind: "follow", changes });
  return true;
}
function chatFollowBtn() {
  return `<button class="icon-btn sm chat-follow ${CHD.follow ? "on" : ""}" data-chat-follow aria-pressed="${CHD.follow}" aria-label="${tr("追いかける")}" data-tip="${CHD.follow ? tr("追いかける: オン|AI の変更を右の列に差分で表示します（押すとオフ）") : tr("追いかける: オフ|押すと、AI の変更を右の列に差分で表示します")}">${I.target}</button>`;
}
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element) || !e.target.closest("[data-chat-follow]")) return;
  e.preventDefault(); CHD.follow = !CHD.follow; localStorage.setItem("focus-chat-follow", CHD.follow ? "1" : "0");
  document.querySelectorAll("[data-chat-follow]").forEach((b) => (b.outerHTML = chatFollowBtn()));
  if (CHD.follow) chatFollowShow(chatFollowChanges.get(CH.msgs));
  toast(CHD.follow ? tr("AI の変更を右の列に差分で表示します") : tr("追いかけるのをやめました"));
});

// 左の端をドラッグで幅を変える（ダブルクリックで元の幅）
(() => {
  let drag = null;
  const onEdge = (e) => { if (!drawer.classList.contains("dock") || !drawer.classList.contains("open")) return false; const r = drawer.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom && Math.abs(e.clientX - r.left) <= 6; };
  document.addEventListener("pointermove", (e) => {
    if (drag) { CHD.w = Math.max(360, Math.min(innerWidth - 520, drag.w - (e.clientX - drag.x))); document.documentElement.style.setProperty("--dock-w", CHD.w + "px"); return; }
    if (drawer.classList.contains("dock")) document.documentElement.style.cursor = onEdge(e) ? "ew-resize" : "";
  }, true);
  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !onEdge(e)) return;
    e.preventDefault(); e.stopPropagation(); drag = { x: e.clientX, w: drawer.getBoundingClientRect().width }; drawer.classList.add("resizing");
  }, true);
  document.addEventListener("pointerup", () => { if (!drag) return; drag = null; drawer.classList.remove("resizing"); document.documentElement.style.cursor = ""; localStorage.setItem("focus-chat-dock-w", String(Math.round(CHD.w))); }, true);
  document.addEventListener("dblclick", (e) => { if (!onEdge(e)) return; e.preventDefault(); CHD.w = 0; localStorage.removeItem("focus-chat-dock-w"); chatDockSync(); }, true);
})();

// ================= 会話の上の「📄 資料」: 会話のフォルダの資料を選んで、右に出す =================
// 会話のフォルダ（作業フォルダ）の資料を新しい順に。作業中のタスクのリンクにある資料は先頭に
function chatDocCwd() {
  const ss = CH.cur && chatSess(CH.cur); if (ss) return ss.cwd;
  if (CH.cur) return "";
  if (CH.place) return CH.place;
  return CH.proj ? (chatFolders().find((f) => f.pid === CH.proj)?.path || "") : (D.root || "");
}
// メニューの中身。上に「場所（パンくず）」と「フォルダ／新しい順」の切り替えを固定し、下にフォルダ・ファイルを1行ずつ。
// CHD.dir = 開いているフォルダ（cwd からの相対）。CHD.view = "recent" で全体の新しい順
function chatDocMenu() {
  const cwd = chatDocCwd(); if (!cwd) return null;
  const base = cwd.replace(/\/$/, "") + "/";
  const all = DOCS.list.filter((d) => d.path.startsWith(base)).map((d) => ({ ...d, sub: d.path.slice(base.length) }));
  const t = CH.task && BY_ID[CH.task];
  const tl = t ? [...(t.links || []), ...(t.project?.links || [])].filter((x) => /^(file:|\/)/.test(x.url || "")).map((x) => ({ path: linuxPath(String(x.url).split("#")[0]), title: x.title })).filter((x) => CHAT_DOC_RE.test(x.path)) : [];
  if (!all.length && !tl.length) return null;
  if (CHD.dirCwd !== cwd) { CHD.dirCwd = cwd; CHD.dir = ""; }
  if (CHD.dir && !all.some((d) => d.sub.startsWith(CHD.dir + "/"))) CHD.dir = "";
  const recent = CHD.view === "recent", dir = CHD.dir || "", pre = dir ? dir + "/" : "";
  const row = (attrs, icon, name, side, sub) => `<button type="button" role="option" class="chat-pick-opt chat-doc-row" ${attrs}>${I[icon]}<span><b title="${esc(name)}">${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span><em>${esc(side || "")}</em></button>`;
  const file = (d, name, sub) => row(`data-chat-docpick="${esc(d.path)}"`, "file", name, d.mtime ? d.mtime.slice(5) : "", sub);
  const parts = dir ? dir.split("/") : [];
  const crumbs = recent ? `<span class="chat-doc-crumb">${esc(cwdShort(cwd))}</span>`
    : [`<button type="button" class="chat-doc-crumb" data-chat-docdir="">${esc(cwdShort(cwd))}</button>`,
      ...parts.map((p, i) => `<button type="button" class="chat-doc-crumb" data-chat-docdir="${esc(parts.slice(0, i + 1).join("/"))}">${esc(p)}</button>`)].join("<i>›</i>");
  const head = `<div class="chat-doc-head"><div class="chat-doc-path">${crumbs}</div>
    <div class="chat-doc-view"><button type="button" class="${recent ? "" : "on"}" data-chat-docview="tree">${tr("フォルダ")}</button><button type="button" class="${recent ? "on" : ""}" data-chat-docview="recent">${tr("新しい順")}</button></div></div>`;
  const links = tl.length ? `<div class="chat-pick-h">${tr("タスクのリンク")}</div>` + tl.map((x) => row(`data-chat-docpick="${esc(x.path)}"`, "file", x.title || x.path.split("/").pop(), "", cwdShort(x.path))).join("") : "";
  let body;
  if (recent) {
    body = all.sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 60).map((d) => { const i = d.sub.lastIndexOf("/"); return file(d, d.sub.slice(i + 1), i < 0 ? "" : d.sub.slice(0, i)); }).join("");
  } else {
    const folders = new Map(), files = [];
    for (const d of all) {
      if (!d.sub.startsWith(pre)) continue;
      const rest = d.sub.slice(pre.length), i = rest.indexOf("/");
      if (i < 0) { files.push(d); continue; }
      const k = rest.slice(0, i); folders.set(k, (folders.get(k) || 0) + 1);
    }
    body = (dir ? row(`data-chat-docdir="${esc(parts.slice(0, -1).join("/"))}"`, "left", tr("上のフォルダへ"), "") : "")
      + [...folders].sort((a, b) => a[0].localeCompare(b[0])).map(([n, c]) => row(`data-chat-docdir="${esc(pre + n)}"`, "folder", n, `${c}`)).join("")
      + files.sort((a, b) => (b.ts || 0) - (a.ts || 0)).map((d) => file(d, d.sub.slice(pre.length))).join("");
  }
  return head + links + (links ? `<div class="chat-pick-h">${recent ? tr("新しい順") : tr("フォルダの中")}</div>` : "") + body;
}
function chatDocPickHtml() {
  if (!SERVED) return "";
  if (!DOCS.list) { if (!DOCS.loading) loadDocs().then(() => { if (chatVisible()) render(false); }); return chatFollowBtn(); }
  const menu = chatDocMenu(); if (!menu) return chatFollowBtn();
  return chatFollowBtn() + pickHtml({ icon: "file", label: tr("資料"), bare: true, down: true, cls: "chat-docpick", tip: tr("資料|この会話のフォルダの資料を選ぶと、チャットの右に開きます（フォルダをたどる／新しい順）"), menu, groups: [] });
}
// フォルダ・表示の切り替えは、メニューを閉じずに中身だけ差し替える
document.addEventListener("click", (e) => {
  const o = e.target.closest?.("[data-chat-docdir],[data-chat-docview]"); if (!o) return;
  if (o.dataset.chatDocdir !== undefined) { CHD.dir = o.dataset.chatDocdir; CHD.view = "tree"; } else { CHD.view = o.dataset.chatDocview; CHD.dir = ""; }
  const menu = o.closest(".chat-pick-menu, .chp-folder"), html = chatDocMenu(); if (!menu || !html) return;
  menu.innerHTML = html; menu.scrollTop = 0; menu.querySelector(".chat-doc-row")?.focus();
});
document.addEventListener("click", (e) => {
  const o = e.target.closest?.("[data-chat-docpick]"); if (!o) return;
  const btn = o.closest(".chat-pick")?.querySelector("[data-chat-pick]"); chatPickClose(); openDoc(o.dataset.chatDocpick, { from: btn || o });
});

// ================= 「作った・直した資料」のカードの「差分」: その会話で直す前 → 今を、右の列に出す（ai-edits.js の openAiSession） =================
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-chat-diff]"); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const P = CH.panes[+(b.closest("[data-pane]")?.dataset.pane ?? CH.ap)] || CH.panes[CH.ap];
  const sid = P?.cur; if (!sid) { toast(tr("会話の準備ができてから見られます"), "warn"); return; }
  openAiSession(sid, b.dataset.chatDiff, b);
});

// ================= ツールの行の小さな差分（返事を読みながら、何を変えたかを追う） =================
// 増えた・減った行の数
const chatLnHtml = (a, d) => (a || d) ? `<span class="chat-ln">${a ? `<i class="add">+${a}</i>` : ""}${d ? `<i class="del">−${d}</i>` : ""}</span>` : "";
// 1回の編集の前後（old → new）を、行ごとに並べる。前後で同じ行は端の2行だけ残して詰める（Edit は直した所の前後だけなので、たいてい短い）
function chatMiniDiff(hunks) {
  const lines = (s) => s ? s.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n") : [];
  const one = (h) => {
    const o = lines(h.old), n = lines(h.new);
    let a = 0; while (a < o.length && a < n.length && o[a] === n[a]) a++;
    let b = 0; while (b < o.length - a && b < n.length - a && o[o.length - 1 - b] === n[n.length - 1 - b]) b++;
    const ctx = (ls) => ls.map((l) => `<div class="ctx">  ${esc(l)}</div>`).join("");
    const head = o.slice(Math.max(0, a - 2), a), tail = o.slice(o.length - b, o.length - b + 2);
    return (a > 2 ? `<div class="gap">…</div>` : "") + ctx(head)
      + o.slice(a, o.length - b).map((l) => `<div class="del">- ${esc(l)}</div>`).join("")
      + n.slice(a, n.length - b).map((l) => `<div class="add">+ ${esc(l)}</div>`).join("")
      + ctx(tail) + (b > 2 ? `<div class="gap">…</div>` : "");
  };
  return `<div class="chat-diff">${hunks.map(one).join(`<div class="sep"></div>`)}</div>`;
}
