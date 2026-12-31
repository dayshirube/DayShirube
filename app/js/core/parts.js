/* Bridge — 部品（タスクカード・バッジなど）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 部品 =================
const initials = (name) => esc(String(name).replace(/[（(].*$/, "").trim().slice(0, 1) || "?");
const hue = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 360, 7);
const avatar = (n, cls = "") => { const x = personOf(n); return `<span class="avatar ${cls}" style="--h:${hue(pkey(n))}" title="${esc(n)}${x?.role ? " — " + esc(x.role) : ""}" data-person="${esc(pkey(n))}">${initials(n)}</span>`; };
const linkType = (u) => {
  u = u || "";
  if (u.startsWith("onenote:") || /\.one\b|sourcedoc=|onenote/i.test(u)) return ["note", "OneNote"];
  if (/teams\.microsoft/.test(u)) return ["chat", "Teams"];
  if (/atlassian|confluence/.test(u)) return ["file", "Confluence"];
  if (u.startsWith("file:")) return /\.(xlsx?|csv)$/i.test(u) ? ["sheet", "Excel"] : /\.[a-z0-9]{2,5}$/i.test(decodeURI(u)) ? ["file", tr("ファイル")] : ["folder", tr("フォルダ")];
  return ["globe", "Web"];
};
// コピー用のパス。WSL なら Windows のエクスプローラーに貼れる \\wsl.localhost\<名前>\…、Mac などは /Users/… のまま
const wslDistro = () => (typeof D !== "undefined" && D?.wsl_distro) || null;
const fileUrl = (p) => wslDistro() ? `file://wsl.localhost/${wslDistro()}${p}` : `file://${p}`;   // サーバーのパス → file:// の URL
const safeDecode = (u) => { try { return decodeURI(u); } catch { return String(u); } };
const winPath = (u) => {
  const s = safeDecode(u);
  if (s.startsWith("file:///")) return s.slice(7);   // file:///Users/… → /Users/…（Mac・WSL 以外）
  return s.replace(/^file:\/\//, "\\\\").replace(/\//g, "\\");   // file://wsl.localhost/… や共有フォルダ → \\…
};
// file://wsl.localhost/<名前>/home/... や file:///Users/... → サーバーのパス（資料ビューアに渡す）
const linuxPath = (u) => safeDecode(String(u)).replace(/^file:\/\/(wsl\.localhost\/[^/]+)?/, "").replace(/^(?!\/)/, "/");
const isMdUrl = (u) => SERVED && /^file:/.test(u || "") && /\.(md|markdown)$/i.test(decodeURI(u).split("#")[0]);
const linkChip = (l) => {
  const [ic, kind] = linkType(l.url);
  if (isMdUrl(l.url)) {
    const copy = `<button class="copy" data-copy="${esc(winPath(l.url))}" title="${tr("パスをコピー")}">${I.copy}</button>`;
    return `<span class="link-wrap"><a class="link" href="${esc(l.url)}" data-doc="${esc(linuxPath(l.url))}" title="${tr("アプリ内で開く（Markdown）: {0}", { 0: esc(l.url) })}">${I.file}<span>${esc(l.title || "Markdown")}</span></a>${copy}</span>`;
  }
  const copy = l.url?.startsWith("file:") ? `<button class="copy" data-copy="${esc(winPath(l.url))}" title="${tr("パスをコピー")}">${I.copy}</button>` : "";
  return `<span class="link-wrap"><a class="link" href="${esc(l.url)}" target="_blank" rel="noopener" title="${esc(kind)}: ${esc(l.url)}">${I[ic]}<span>${esc(l.title || kind)}</span></a>${copy}</span>`;
};
function projectLinkChips(project) {
  return project.links.map((link, index) => {
    if (!SERVED || !link.work_folder) return linkChip(link);
    const path = esc(link.work_folder), title = esc(link.title || link.work_folder);
    const copyPath = wslDistro() ? winPath(fileUrl(link.work_folder)) : link.work_folder;
    const folder = (D.folders || []).find(f => f.project === project.id && f.path === link.work_folder);
    const label = tr("{0} で新しい会話", { 0: folder ? folderLabel(folder) : project.name });
    return `<span class="link-wrap">
      <button type="button" class="link" data-launch-link="${esc(project.id)}" data-idx="${index}" data-work-folder="${path}" data-title="${title}" title="${path}">${I.folder}<span>${title}</span></button>
      ${iconBtn(I.chat, label, `data-project-chat="${esc(project.id)}" data-work-folder="${path}"`)}
      <button type="button" class="copy" data-copy="${esc(copyPath)}" title="${tr("パスをコピー")}">${I.copy}</button>
    </span>`;
  }).join("");
}
const projTag = (p) => `<span class="proj" style="--pc:${p.color}"><span class="dot"></span>${esc(p.name)}</span>`;
const statusBadge = (t) => t.status && t.status !== "todo" ? `<span class="badge st-${t.status}">${t.status === "doing" ? I.play : t.status === "waiting" ? I.pause : t.status === "done" ? I.check : ""}${tr(STATUS[t.status] || t.status)}</span>` : `<span class="badge">${tr("未着手")}</span>`;
const copyBtn = (text, msg, label = "") => `<button class="copy ${label ? "copy-lbl" : ""}" data-copy="${esc(text)}" data-copy-msg="${esc(msg)}" title="${esc(msg.replace(/しました$/, "する"))}">${I.copy}${label ? `<span>${esc(label)}</span>` : ""}</button>`;
// Segmented control (pick one of a few). items: [value, label HTML, extra attributes?]. The click handler reads `attr`.
// `cycle` lets the x key step through it (seg-keys.js). When the screen is not redrawn, move the selection with segSelect().
const segBar = (attr, items, cur, { label = "", cls = "", attrs = "", cycle = false } = {}) =>
  `<div class="seg${cls && ` ${cls}`}" role="group"${label && ` aria-label="${esc(label)}"`}${cycle ? ` data-seg-keys="cycle" title="${esc(tr("x キーで切り替え"))}"` : ""}${attrs && ` ${attrs}`}>${items.map(([value, html, extra = ""]) =>
    `<button type="button" class="${value === cur ? "on" : ""}" aria-pressed="${value === cur}" ${attr}="${esc(value)}"${extra && ` ${extra}`}>${html}</button>`).join("")}</div>`;
const segSelect = (root, attr, cur) => root.querySelectorAll(`[${attr}]`).forEach((button) => {
  const on = button.getAttribute(attr) === String(cur);
  button.classList.toggle("on", on); button.setAttribute("aria-pressed", String(on));
});
// Close (x) button: use this for every x that closes, hides or folds something. `escKey` adds the Esc hint;
// `submit` closes the surrounding <form method="dialog">. `label` replaces "閉じる"; `tip` shows a data-tip balloon instead of the title.
const closeBtn = (attrs = "", { cls = "sm", escKey = false, submit = false, label = "閉じる", tip = "" } = {}) =>
  `<button type="${submit ? "submit" : "button"}" class="icon-btn${cls && ` ${cls}`}"${attrs && ` ${attrs}`} aria-label="${esc(tr(label))}" ${tip ? `data-tip="${esc(tr(tip))}"` : `title="${esc(tr(escKey && label === "閉じる" ? "閉じる（Esc）" : label))}"`}>${I.x}</button>`;
// Icon-only button for an action whose icon says enough (edit, copy, back, save an image…). The label is read out and shown
// as the tooltip; `tip` adds a longer explanation ("name|explanation" shows both, in a data-tip balloon). With `href` it is a link: a new tab, or the same one for "#/…".
const iconBtn = (icon, label, attrs = "", { cls = "sm", tip = "", href = "" } = {}) => {
  const common = `class="icon-btn${cls && ` ${cls}`}"${attrs && ` ${attrs}`} aria-label="${esc(label)}" ${tip.includes("|") ? "data-tip" : "title"}="${esc(tip || label)}"`;
  return href ? `<a ${common} href="${esc(href)}"${href[0] === "#" ? "" : ' target="_blank" rel="noopener noreferrer"'}>${icon}</a>` : `<button type="button" ${common}>${icon}</button>`;
};
// "…" menu for actions that are used now and then, so a row keeps only its main buttons. `items` are ordinary button strings
// (`menuItem`, or a `.btn` made elsewhere); "" is skipped, and "-" draws a line when something stands on both sides of it.
const menuItem = (icon, label, attrs = "", cls = "") => `<button type="button" class="btn sm${cls && ` ${cls}`}" ${attrs}>${icon}<span>${esc(label)}</span></button>`;
const moreMenu = (id, items, { label = tr("その他の操作"), cls = "sm" } = {}) => {
  const rows = items.filter(Boolean).filter((x, i, all) => x !== "-" || (i > 0 && i < all.length - 1 && all[i - 1] !== "-"));
  if (!rows.length) return "";
  return `${iconBtn(I.ellipsis, label, `popovertarget="${esc(id)}" aria-haspopup="true"`, { cls: `more-btn-open ${cls}`.trim() })}
    <div class="more-menu" id="${esc(id)}" popover role="group" aria-label="${esc(label)}">${rows.map((x) => x === "-" ? "<hr>" : x).join("")}</div>`;
};
const openMoreMenu = () => document.querySelector(".more-menu:popover-open");
// The popover is in the top layer, so it is placed by hand: under the button, or above it when there is no room.
document.addEventListener("click", (e) => {
  const opener = e.target.closest?.("[popovertarget]"), menu = opener && document.getElementById(opener.getAttribute("popovertarget"));
  if (menu?.classList.contains("more-menu")) {
    const r = opener.getBoundingClientRect(), high = 16 + 38 * menu.querySelectorAll("button, a").length;
    const below = r.bottom + 4 + high < innerHeight || r.top < high;
    Object.assign(menu.style, {
      right: `${Math.max(8, document.documentElement.clientWidth - r.right)}px`,
      top: below ? `${r.bottom + 4}px` : "auto", bottom: below ? "auto" : `${innerHeight - r.top + 4}px`,
    });
    return;
  }
  // Close first: focus goes back to the "…" button, and a dialog the item opens returns it there when it closes.
  if (e.target.closest?.(".more-menu button, .more-menu a")) openMoreMenu()?.hidePopover();
}, true);
document.addEventListener("keydown", (e) => {
  const menu = openMoreMenu();
  if (!menu || !["Escape", "ArrowDown", "ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Escape") { menu.hidePopover(); document.querySelector(`[popovertarget="${CSS.escape(menu.id)}"]`)?.focus({ preventScroll: true }); return; }
  const all = [...menu.querySelectorAll("button:not([disabled]), a")], at = all.indexOf(document.activeElement), step = e.key === "ArrowDown" ? 1 : -1;
  all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length]?.focus();
}, true);
document.addEventListener("scroll", (e) => { const m = openMoreMenu(); if (m && !m.contains(e.target)) m.hidePopover(); }, true);
// Small x inside a chip, tab or input (remove this item / clear the field). Standalone x buttons use closeBtn(attrs, { label }).
const xBtn = (attrs = "", label = "外す", cls = "") =>
  `<button type="button" class="ds-x${cls && ` ${cls}`}"${attrs && ` ${attrs}`} aria-label="${esc(label)}" title="${esc(label)}">${I.x}</button>`;
// Bar for a share of something. tone: "warn" (watch out), "crit" (at the limit) or "good"; color: a category color instead of the accent.
// marks: positions in % for marker lines, each a number or [position, "soft"]. Without a title the number next to the bar is what gets read out.
const barLine = (pct, { tone = "", color = "", marks = [], slim = false, cls = "", title = "" } = {}) => {
  const at = (value) => Math.max(0, Math.min(100, +value || 0));
  return `<span class="ds-track${slim ? " slim" : ""}${cls && ` ${cls}`}"${title ? ` title="${esc(title)}"` : ' aria-hidden="true"'}><i${tone && ` class="${tone}"`} style="width:${at(pct)}%${color && `;--bar:${esc(color)}`}"></i>${marks.map((mark) => {
    const [value, kind = ""] = [mark].flat();
    return `<em${kind && ` class="${kind}"`} style="left:${at(value)}%"></em>`; }).join("")}</span>`;
};
// お知らせの1行（kind: info・warn・ok）。action は右端に置くボタンなどの HTML
const notice = (kind, body, action = "") => `<div class="notice ${kind}" role="status">${{ ok: I.check, info: I.clock }[kind] || I.alert}<span>${body}</span>${action}</div>`;
// 確認番号（スマホの登録・PC をアカウントにつなぐ）。4桁ずつ区切って大きく出し、横のボタンで番号だけ（区切りなし）をコピーする
const pairCode = (code, label = "") => `<div class="pair-code">${label ? `<small>${label}</small>` : ""}<span class="pair-code-row"><code dir="ltr">${esc(String(code).slice(0, 4))} ${esc(String(code).slice(4))}</code>${copyBtn(String(code), tr("番号をコピーしました"))}</span></div>`;
// Finished work that was never registered as a task (tasks.py achieve)
const unplannedBadge = (t) => t.unplanned === true ? `<span class="badge" title="${tr("タスクに登録せずにやった仕事")}">${tr("登録なし")}</span>` : "";
const dueBadge = (t) => { const d = dueInfo(t); return d ? `<span class="badge ${d.cls}">${I[d.icon]}${esc(d.label)}</span>` : ""; };

const tick = (t) => EDIT ? `<button class="tick ${t.status === "done" ? "on" : ""}" data-tick="${esc(t.id)}" aria-label="${t.status === "done" ? tr("未完了に戻す") : tr("完了にする")}" title="${t.status === "done" ? tr("未完了に戻す") : tr("完了にする")}">${I.check}</button>` : "";
const vtName = (t) => `view-transition-name:t-${String(t.id).replace(/[^\w-]/g, "_")}`;
// 親子の表示
const crumb = (t) => t.parentT ? `<button class="t-crumb" data-open-task="${esc(t.parentT.id)}" title="${tr("親タスクを開く")}">${I.corner}<span class="task-id">${esc(t.parentT.id)}</span><span>${esc(t.parentT.title)}</span></button>` : "";
const kidsDone = (t) => t.kids.filter((k) => k.status === "done").length;
const kidsBar = (t) => t.kids.length ? `${barLine((kidsDone(t) / t.kids.length) * 100, { cls: "t-kids-bar", color: "var(--pc, var(--accent))", title: tr("子タスク {0}/{1} 完了", { 0: kidsDone(t), 1: t.kids.length }) })}<span class="t-kids-count">${tr("子")} ${kidsDone(t)}/${t.kids.length} ${tr("完了")}</span>` : "";
const kidRow = (k) => `<button class="t-kid st-${k.status}" data-open-task="${esc(k.id)}"><span class="t-kid-dot"></span><span class="task-id">${esc(k.id)}</span><span class="t-kid-title">${esc(k.title)}</span><small>${tr(STATUS[k.status] || "")}</small></button>`;
const kidsList = (t) => t.kids.length ? `<div class="t-kids">${[...t.kids].sort((a, b) => (a.status === "done") - (b.status === "done") || String(a.id).localeCompare(String(b.id), undefined, { numeric: true })).map(kidRow).join("")}</div>` : "";
function taskCard(t, i = 0, opts = {}) {
  const people = (t.people || []).slice(0, 4).map((n) => avatar(n)).join("");
  const nLinks = (t.links || []).length;
  const weekDrag = opts.weekDrag && isActive(t) && !["paused", "dropped"].includes(t.project.status) ? " week-task-source" : "";
  const draggable = weekDrag ? ' draggable="true"' : "";
  const stale = isStale(t) ? `<span title="${tr("{0}営業日以上 触っていない", { 0: staleDays() })}">${I.zz}${tr("放置気味")}</span>` : "";
  if (opts.compact) {
    // rank: mark priority and status (used where all cards share one category color)
    const rank = opts.rank && isActive(t);
    const marks = rank ? `${t.priority === "high" ? `<span class="badge pri-high">${tr("優先度 高")}</span>` : ""}${t.status !== "todo" ? statusBadge(t) : ""}` : "";
    return `<article class="task compact reveal ${t.status === "done" ? "done" : ""}${opts.board ? " b-card" : ""}${rank ? ` ranked pri-${PRI[t.priority] ? t.priority : "mid"}` : ""}${weekDrag}"${draggable} style="--pc:${t.project.color};--i:${i};${opts.board ? vtName(t) : ""}" data-task="${esc(t.id)}" data-status="${esc(t.status)}">
      <div class="task-top">${t.parentT ? `<span class="task-id" title="${esc(t.parentT.title)}">${esc(t.parentT.id)} ›</span>` : ""}<span class="task-id">${esc(t.id)}</span>${marks}${opts.board && t.status === "done" ? "" : dueBadge(t)}${unplannedBadge(t)}</div>
      <div class="task-title">${tick(t)}<span>${esc(t.title)}</span></div></article>`;
  }
  return `<article class="task reveal ${t.status === "done" ? "done" : ""} ${opts.board ? "b-card" : ""}${weekDrag}"${draggable} style="--pc:${t.project.color};--i:${i};${opts.board ? vtName(t) : ""}" data-task="${esc(t.id)}" data-status="${esc(t.status)}">
    <div class="task-top">${projTag(t.project)}<span class="task-id">${esc(t.id)}</span>${opts.board && EDIT ? `<span class="grip" aria-hidden="true">${I.grip}</span>` : ""}</div>
    ${opts.inGroup && !opts.skipParent ? "" : crumb(t)}
    <div class="task-title">${tick(t)}<span>${esc(t.title)}</span></div>
    ${t.kids.length ? `<div class="t-kids-head">${kidsBar(t)}</div>${opts.inGroup || opts.board ? "" : kidsList(t)}` : ""}
    <div class="task-top">${opts.board ? "" : statusBadge(t)}${dueBadge(t)}${opts.board ? ageBadge(t) : ""}${unplannedBadge(t)}${t.priority === "high" ? `<span class="badge">${tr("優先度 高")}</span>` : ""}${t.inbox ? `<span class="badge st-waiting" title="${tr("クイック追加したまま。期限・次の一手を決める")}">${tr("未整理")}</span>` : ""}${waitBadge(t)}${packSlot("task.badges", t)}</div>
    ${t.assignee ? `<div class="task-next">${I.users}<span>${tr("担当")} · ${esc(t.assignee)}</span></div>` : ""}
    ${t.next_action ? `<div class="task-next">${I.arrow}<span>${esc(t.next_action)}</span></div>` : ""}
    ${t.status === "waiting" && t.waiting_for ? `<div class="task-next">${I.pause}<span>${esc(t.waiting_for)}</span></div>` : ""}
    ${(people || nLinks || stale || t.estimate_h) ? `<div class="task-meta">${people ? `<span class="avatars">${people}</span>` : ""}${t.estimate_h ? `<span>${I.clock}${t.estimate_h}h</span>` : ""}${nLinks ? `<span>${I.link}${nLinks}</span>` : ""}${stale}</div>` : ""}
  </article>`;
}
// 親と子が同じ一覧にいるときは、子を親の下にまとめる
function taskList(ts, opts = {}) {
  if (!ts.length) return `<div class="ds-empty-line">${opts.empty || tr("なし")}</div>`;
  const off = opts.offset || 0; const inList = new Set(ts.map((t) => t.id)); let n = 0;
  // 一覧の中でいちばん近い祖先（途中の親が一覧にいなくても、その上の祖先の下にまとめる）
  const nearestIn = (t) => { for (let a = t.parentT; a; a = a.parentT) if (inList.has(a.id)) return a; return null; };
  const node = (t, nested) => { // 孫以下も同じ形でまとめる
    const kids = opts.compact ? [] : ts.filter((k) => nearestIn(k) === t);
    const o = nested ? { ...opts, inGroup: true, skipParent: nested !== true } : opts;
    if (!kids.length) return taskCard(t, off + n++, o);
    return `<div class="t-group" style="--pc:${t.project.color}">${taskCard(t, off + n++, { ...opts, inGroup: true })}
      <div class="t-group-kids">${kids.map((k) => node(k, k.parentT === t ? true : "skip")).join("")}</div></div>`;
  };
  // 祖先が一覧にいるタスクは、その祖先の下に出す
  const html = ts.filter((t) => opts.compact || !nearestIn(t)).map((t) => node(t, false)).join("");
  return `<div class="stack">${html}</div>`;
}

// 長期・バックグラウンドの1行表示（目の端に入る程度の強さ）
function bgRow(t) {
  const m = nextMs(t);
  const touched = t.touchedD ? bizDays(t.touchedD, TODAY) : null;
  const bits = [
    t.dueD ? tr("あと{0}営業日", { 0: bizDays(TODAY, t.dueD) }) : tr("期限なし"),
    m ? tr("次: {0} {1}", { 0: md_(m.d), 1: esc(m.title) }) : "",
    touched == null ? tr("触った記録なし") : touched === 0 ? tr("今日触った") : tr("触って{0}日", { 0: touched }),
  ].filter(Boolean);
  return `<button class="bg-row ${isStale(t) ? "is-stale" : ""}" style="--pc:${t.project.color}" data-task="${esc(t.id)}" title="${esc(t.resume_note || t.next_action || "")}">
    <span class="dot"></span><span class="task-id">${esc(t.id)}</span><span class="bg-title">${esc(t.title)}</span>
    <span class="bg-meta">${bits.join(" ／ ")}</span></button>`;
}
