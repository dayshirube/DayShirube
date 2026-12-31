/* DayShirube — パック（職種や仕事ごとの機能のまとまり）を入れる・外す
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 定義は本体の packs/<id>/pack.yaml、状態はワークスペースの data/packs.yaml（tools/packs.py・docs/packs.md）。 */
"use strict";

// パックの画面を足す（packs/<id>/*.js の最後で呼ぶ。/packs.js は router.js の後・boot.js の前に読む）
// icon: 画面固有の SVG の中身。省略した場合は pack.yaml の icon を使う。
// group: 置く目的（plan・work・record・info）。after も group も無ければ「拡張」の見出しの下（AI の後）。key: 画面を開く文字キー（空いていれば）
const PACK_KEYS = {};
// Optional composer hint, menu action and description of the current place for each built-in pack view (docs/packs.md).
const PACK_CHAT = new Map();
const packIconPath = (d) => d ? `<path d="${esc(d)}"/>` : "";
function packView({ route, title, render, after, icon, group, key, chat }) {
  VIEWS[route] = render;
  if (key) PACK_KEYS[route] = key;
  if (chat) PACK_CHAT.set(route, chat);
  else PACK_CHAT.delete(route);
  if (NAV_ALIAS[route] && NAV_ALIAS[route] !== route) return;   // 本体の項目の切り替えの中に並ぶ画面（使い方の中の「パックを作る」など）は、サイドバーに出さない
  if ($(`#nav a[data-route="${route}"]`)) return;
  const a = document.createElement("a");
  a.href = `#/${route}`; a.dataset.route = route;
  const glyph = icon || packIconPath((D.packs || []).find(p => p.official && p.routes?.includes(route))?.icon);
  a.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${glyph || '<rect x="4" y="4" width="16" height="16" rx="4"/>'}</svg><span>${esc(tr(title))}</span>`;
  a.querySelector("span").dataset.packDefaultLabel = title;
  const at = after && $(`#nav a[data-route="${after}"]`);
  if (at) { at.after(a); return; }
  const head = $(`#nav .nav-group[data-group="${group || "packs"}"]`) || $(`#nav .nav-group[data-group="packs"]`);
  let end = head; while (end.nextElementSibling && !end.nextElementSibling.classList.contains("nav-group")) end = end.nextElementSibling;
  end.after(a);
}

// ---------- 本体の外のパックの画面（枠の中）。本体の画面・API には触れず、窓口（PACK_BROKER）だけを通す ----------
// sandbox="allow-scripts"（allow-same-origin なし）なので、枠の中は本体と別のオリジンになる。通信はサーバーの CSP で止める（tools/packs.py の frame_file）
function packFrame({ pack, route, title, file, after, group, key, icon }) {
  packView({ route, title, after, group, key, icon: packIconPath(icon), render: () => `${packSubHead(route)}<div class="pk-frame-wrap"><iframe class="pk-frame" name="dayshirube-lang=${uiLanguage}" data-pack-frame="${esc(pack)}" data-pack-route="${esc(route)}" sandbox="allow-scripts" allow="clipboard-write"
    src="/pack-frame/${encodeURIComponent(pack)}/${file.split("/").map(encodeURIComponent).join("/")}" title="${esc(tr(title))}" referrerpolicy="no-referrer"></iframe></div>` });
}

// 本体の外のパックが今日の画面に出す小さな欄（pack.yaml の cards）。枠の中で動き、窓口は画面と同じ
// The last height each card asked for. The Today screen is redrawn often, so starting from it avoids jumps.
const packSlotHeights = (() => { try { return JSON.parse(localStorage.getItem("pk-slot-heights")) || {}; } catch { return {}; } })();
// A card with nothing to show asks for height 0. It leaves the layout (.is-empty) but keeps running, so it can come back.
function packSlotFrame({ pack, slot, file, title, height }) {
  const key = `${pack}/${slot}/${file}`;
  packSlotAdd(slot, () => `<section class="panel pk-slot-card${packSlotHeights[key] === 0 ? " is-empty" : ""}" data-slot-key="${esc(key)}"><iframe class="pk-slot-frame" name="dayshirube-lang=${uiLanguage}" data-pack-frame="${esc(pack)}" data-pack-route="" sandbox="allow-scripts"
    src="/pack-frame/${encodeURIComponent(pack)}/${file.split("/").map(encodeURIComponent).join("/")}" title="${esc(tr(title))}" style="height:${packSlotHeights[key] || +height || 160}px" referrerpolicy="no-referrer"></iframe></section>`);
}

// 切り替えの中の画面なら、枠の上に切り替え（使い方 ／ パックを作る など）を出す
const packSubHead = (route) => { const seg = NAV_ALIAS[route] && NAV_ALIAS[route] !== route ? subSeg(route) : ""; return seg ? `<div class="pk-sub-head">${seg}</div>` : ""; };

const packPerm = (id, perm) => !!(D.packs || []).find((p) => p.id === id && p.enabled && (p.permissions || []).includes(perm));
const packTaskLite = (t) => ({ id: t.id, title: t.title, status: t.status, priority: t.priority || "", due: t.due || null,
  next_action: t.next_action || "", project: { id: t.project.id, name: t.project.name } });
function packTasks(args) {
  if (args?.projectIds === undefined) return TASKS.map(packTaskLite);
  if (!Array.isArray(args.projectIds)) throw new Error(tr("大枠を一覧で指定してください"));
  const ids = new Set(args.projectIds);
  return TASKS.filter(t => ids.has(t.project.id)).map(t => ({
    ...packTaskLite(t), assignee: t.assignee || "", start: t.start || null, parent: t.parent || null,
    ...(args.caseNotes === true ? {
      requirements: t.requirements || [], waitingFor: t.waiting_for || "",
      resumeNote: t.resume_note || "",
      milestones: (t.milestones || []).map(m => ({ title: m.title, date: m.date || null, done: !!m.done })),
      references: (t.links || []).flatMap(link => {
        const url = typeof link === "string" ? link : link?.url || link?.path;
        if (!url) return [];
        const target = url.startsWith("file:") ? linuxPath(url) : url;
        if (!/^https?:\/\//i.test(target) && !(/^(?:\/|[a-z]:[\\/])/i.test(target) && /\.\w+$/.test(target))) return [];
        return [{ target, label: link.title || target.split(/[\\/]/).pop() || target }];
      }),
      latestWork: (t.log || []).findLast(entry => entry?.note?.startsWith("[作業]")) || null,
    } : {}),
    ...(args.history === true ? {
      completedDates: [...new Set((t.log || []).filter(entry => entry?.date &&
        /^(?:\[[^\]]+\]\s*)?(?:未着手|進行中|待ち|中止)\s*→\s*完了(?:$|\s|（)/.test(entry.note || "")).map(entry => entry.date))],
      waitingSince: t.status === "waiting" ? t.waiting_since || null : null,
    } : {}),
  }));
}
async function packChatDraft(args, id, frame) {
  const text = args?.text;
  if (typeof text !== "string" || !text.trim() || text.length > 4000) throw new Error(tr("下書きは1〜4000文字で指定してください"));
  if (document.querySelector("dialog[open]")) return false;
  if (args.choosePhotos === true) return packChatPhotoDraft(text, id, frame);
  // Beside the pack's own screen the whole text is in view and nothing is sent, so a press is enough and no dialog is needed.
  if (args.beside === true && document.activeElement === frame && navigator.userActivation.isActive && packAiOf(route())?.id === id
    && $("#view").contains(frame) && !frame.classList.contains("pk-slot-frame") && await screenChat.open({ draft: text })) return true;
  const valid = () => frame.isConnected && (D.packs || []).some(p => p.id === id && p.enabled);
  const allowed = await askOk(tr("「{0}」の依頼文を新しいチャットの下書きに入れますか？", { 0: id }) + "\n" + text,
    { ok: tr("下書きに追加"), danger: false });
  if (!allowed || !valid()) return false;
  if ($("#view").contains(frame) && !frame.classList.contains("pk-slot-frame") && screenChat.canRequest()) {
    return !!await chatOpenDraft(text, { valid });
  }
  const pane = await chatOpenDraft(text, { open: false, valid });
  if (!pane) return false;
  toast(tr("依頼文を下書きに追加しました"), "ok", { label: tr("チャットを開く"), run: () => chatShowDraft(pane) });
  return true;
}

// 利用者が本体のファイル選択欄で選んだ画像を、新しい会話の下書きに添える。
async function packChatPhotoDraft(text, id, frame) {
  const dlg = document.createElement("dialog");
  dlg.className = "ask ask-ok";
  dlg.innerHTML = `<form method="dialog"><h3>${esc(tr("写真を新しいチャットの下書きに添える"))}</h3>
    <p class="ask-hint">${esc(id)} · ${esc(text)}</p>
    <label>${tr("写真を選ぶ")}<input class="input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple required></label>
    ${askActions(tr("写真を添えてチャットを開く"))}</form>`;
  document.body.appendChild(dlg);
  const closed = new Promise(resolve => dlg.addEventListener("close", resolve, {once: true}));
  dlg.showModal();
  await closed;
  const files = [...dlg.querySelector("input").files];
  const accepted = dlg.returnValue === "ok";
  dlg.remove();
  const valid = () => frame.isConnected && (D.packs || []).some(p => p.id === id && p.enabled);
  if (!accepted || !files.length || !valid()) return false;
  if (files.length > CHAT_IMG_MAX) throw Error(tr("画像は1回に {0} 枚までです", {0: CHAT_IMG_MAX}));
  const photos = [];
  for (const file of files) photos.push(await chatImgPrep(file));
  return !!await chatOpenDraft(text, { images: photos, valid });
}

// 参照先は本体の画面で開く。パックに資料やチャットの中身は返さない。
async function packOpenReference(args, id, frame) {
  const target = args?.target;
  if (document.activeElement !== frame || !navigator.userActivation.isActive) throw Error(tr("資料リンクを押してください"));
  if (typeof target !== "string" || target.length > 4096) throw Error(tr("リンク先を確認してください"));
  if (/^chat:[\w-]+$/.test(target)) {
    await openBotRequestChat(target.slice(5)); return true;
  }
  if (/^https?:\/\//i.test(target)) {
    const url = chatWebUrl(target);
    if (!url) throw Error(tr("URLを確認してください"));
    // Show the address before leaving: a pack could put what it has read into the URL. The button does the opening.
    openDrawer(`<div class="mdoc pk-weblink"><div class="mdoc-bar"><h2>${esc(url.host)}</h2>
      ${closeBtn('data-doc-close', { cls: "sm mdoc-close" })}</div>
      <p class="sub">${esc(url.href)}</p>
      <a class="btn primary" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${I.link}${tr("ブラウザで開く")}</a></div>`, false, { focus: false });
    const open = drawer.querySelector(".pk-weblink a");
    open.focus({ preventScroll: true });
    open.addEventListener("click", () => setTimeout(() => { if (open.isConnected) closeDrawer(); }));   // after the link has opened
    return true;
  }
  if (!/^(?:\/(?!\/)|[a-z]:[\\/])/i.test(target)) throw Error(tr("資料の絶対パスを指定してください"));
  await openDoc(target); return true;
}

// 窓口: 名前 → [要る権限（null は誰でも）, 処理(引数, パックの id)]
const PACK_BROKER = {
  "tasks.list": ["tasks", packTasks],
  "projects.list": ["tasks", (a) => PROJECTS.map((p) => ({ id: p.id, name: p.name, color: p.color,
    ...(a?.cases === true ? { goal: p.goal || "", due: p.due || null, wiki: !!PACK_BROKER["ui.openProjectWiki"] } : {}) }))],
  "ui.openTask": ["tasks", (a) => {
    if (!BY_ID[a?.id]) return false;
    if (a.detail === "issue" && typeof openPm === "function") openPm(a.id);
    else openTask(a.id);
    return true;
  }],
  "chat.draft": [null, packChatDraft],
  "osvWatch.available": ["osv-watch", (_args, id) => id === "security-watch" && SERVED && packPerm(id, "network") && packPerm(id, "records") &&
    (D.packs || []).some(p => p.id === id && Array.isArray(p.network) && p.network.some(origin => origin === "https://api.osv.dev"))],
  "ui.openReference": [null, packOpenReference],
  "ui.showReport": [null, packShowReport],
  "ui.toast": [null, (a) => { toast(String(a?.text || "").slice(0, 200)); return true; }],
  "ui.style": [null, (_args, _id, frame) => ({ ...packFrameStyle(), "--chat-room": screenChat.covered(frame) })],
  // 欄（cards）の高さを中身に合わせる
  "ui.resize": [null, (a, id, frame) => {
    if (!frame.classList.contains("pk-slot-frame")) return false;
    const card = frame.closest(".pk-slot-card"), key = card?.dataset.slotKey;
    const height = a?.height === 0 ? 0 : Math.min(480, Math.max(60, Math.round(+a?.height || 0)));
    card?.classList.toggle("is-empty", !height);
    if (height) frame.style.height = `${height}px`;
    if (key && packSlotHeights[key] !== height) {
      packSlotHeights[key] = height;
      try { localStorage.setItem("pk-slot-heights", JSON.stringify(packSlotHeights)); } catch {}
    }
    return true;
  }],
  // 同じパックの画面を開く（欄から本体の画面へ）
  "ui.openScreen": [null, (a, id) => {
    const route = String(a?.route || "");
    const pack = (D.packs || []).find((p) => p.id === id);
    if (!(pack?.screens || []).some((s) => s.route === route)) throw new Error(tr("このパックの画面ではありません"));
    location.hash = `#/${route}`;
    return true;
  }],
  ...packStoreBroker(),
};
listenPackBroker("iframe[data-pack-frame]", id => (D.packs || []).find(pack => pack.id === id), PACK_BROKER);

// 切り替えの中の画面（ボードの中の Jira など）を足す。NAV_SUBS に場所だけ書いておき、画面はパックが入れる
// { route, render, shown?: 出すか（例: 使っているときだけ）, badge?: 切り替えに出す数 }
const SUB_PACK = {};
function packSub({ route, render, shown, badge }) { VIEWS[route] = render; SUB_PACK[route] = { shown, badge }; }
const subShown = (r) => !!VIEWS[r] && (!SUB_PACK[r]?.shown || SUB_PACK[r].shown());
const subBadges = () => Object.fromEntries(Object.entries(SUB_PACK).filter(([, x]) => x.badge).map(([r, x]) => [r, x.badge()]));

// 本体の画面の、パックが欄を差し込める場所。packSlotAdd(場所, 関数) で足し、本体は packSlot(場所, …引数) で並べる
// 場所: today.side（今日の画面の右の列。フォーカスの上）・today.tasks（同じ列の「未整理」の下）・today.personal（自分時間の今日の、数字の行の下）・today.personal.side（自分時間の右の列）・task.badges（タスクの札の印）・
//       task.detail（タスクの詳細の欄）・settings.integrations（設定の「連携」）・data（データを読み込んだとき。HTML は返さない）
const PACK_SLOTS = {};
function packSlotAdd(name, fn) { (PACK_SLOTS[name] ||= []).push(fn); }
if (typeof peopleToday === "function") packSlotAdd("today.side", peopleToday);
function packSlotList(name, ...args) {
  return (PACK_SLOTS[name] || []).map((fn) => { try { return fn(...args) || ""; } catch (ex) { console.error(ex); return ""; } });
}
function packSlot(name, ...args) { return packSlotList(name, ...args).join(""); }

// 外したパックの画面（サイドバー・画面の上の切り替えから外す。URL では開ける）
function packOffRoutes() {
  const items = D.packs || [];
  const active = new Set(items.filter(p => p.enabled && !p.error).flatMap(p => p.routes || []));
  return new Set(items.filter(p => !p.enabled && !p.error).flatMap(p => p.routes || []).filter(route => !active.has(route)));
}

const PACK_PERM = { records: "記録をグループ・件名ごとに保存する", tasks: "タスクと大枠を読む", network: "インターネットに接続する（pack.yaml の network に書いた宛先だけ）" };

const PACK_MANAGE_URL = "#/packs?tab=installed";
const PACK_CREATE_URL = "#/packs?tab=create";
const packTab = () => new URLSearchParams(location.hash.split("?")[1]).get("tab") || "";
const packManageOpen = () => packTab() === "installed";
const packCreateOpen = () => packTab() === "create";   // 作る人向け（派生・版の履歴・配布）

function packAssetsChanged(packs) {
  const active = items => new Set(items.filter(p => p.enabled &&
    (["bots", "pc", "memo", "people"].includes(p.id) || p.code_fork || p.scripts?.length || p.styles?.length || p.screens?.length))
    .map(p => JSON.stringify([p.id, p.official])));
  const before = active(D.packs || []), after = active(packs);
  return before.size !== after.size || [...before].some(id => !after.has(id));
}

function packReloadKey() {
  return "pack-reload:" + (window.frameElement?.dataset.columnIndex || (window === window.top ? "main" : "panel"));
}

function packAddedToast(id) {
  const pack = D.packs.find(p => p.id === id && p.enabled && !p.error);
  if (!pack) return;
  const href = packOpenHref(pack);
  toast(tr("「{0}」を追加しました", { 0: packDisplayName(pack) }), "ok", href ? {
    label: tr("開く"), lead: "", run: () => { location.hash = href; },
  } : null);
  $("#toast").classList.add("pk-added");
  toastPlace();
}

function packReload(addedId) {
  if (route() === "packs") {
    const hash = location.hash || "#/packs";
    if (!location.hash) history.replaceState(history.state, "", hash);
    try {
      sessionStorage.setItem(packReloadKey(), JSON.stringify({
        hash, pageY: window.scrollY, viewY: $("#view").scrollTop, addedId,
      }));
    } catch {}
  }
  location.reload();
}

function packRestoreScroll() {
  try {
    const key = packReloadKey(), saved = JSON.parse(sessionStorage.getItem(key));
    sessionStorage.removeItem(key);
    if (!saved) return;
    if ((!location.hash || location.hash === "#/packs") &&
      performance.getEntriesByType("navigation")[0]?.type === "reload") {
      history.replaceState(history.state, "", saved.hash);
    }
    if (route() !== "packs" || saved.hash !== location.hash) return;
    const restore = () => requestAnimationFrame(() => {
      if (location.hash !== saved.hash) return;
      window.scrollTo(0, saved.pageY);
      $("#view").scrollTop = saved.viewY;
      if (saved.addedId) packAddedToast(saved.addedId);
    });
    if (document.readyState === "complete") restore();
    else addEventListener("load", restore, { once: true });
  } catch {}
}

function packIcon(id, path) {
  const icons = {
    "focus-timer": I.clock, hello: I.chat, extensions: I.spark,
  };
  const icon = path ? `<svg viewBox="0 0 24 24">${packIconPath(path)}</svg>` : (Object.hasOwn(icons, id) ? icons[id] : I.folder);
  return `<span class="pk-icon" data-pk-icon="${esc(id)}" aria-hidden="true">${icon}</span>`;
}

const DAYSHIRUBE_AUTHOR_ICON = "brand/bridge-180.png";

function developerAvatar(name, icon) {
  const image = icon === DAYSHIRUBE_AUTHOR_ICON ||
    (typeof icon === "string" && icon.length <= 262144 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(icon));
  if (image) return `<button type="button" class="developer-avatar" data-img-zoom aria-label="${esc(tr("画像を拡大"))}" title="${esc(tr("画像を拡大"))}"><img alt="${esc(name || tr("アイコン画像"))}" src="${esc(icon)}"></button>`;
  return `<span class="developer-avatar" aria-hidden="true">${esc(Array.from(name || "◇")[0])}</span>`;
}

// The official name: author_id "dayshirube" (older catalogs wrote only author "DayShirube"). The catalog's CI lets only maintainers use it
const isOfficialAuthor = item => item.author_id === "dayshirube" || (!item.author_id && item.author === "DayShirube");

// どこから来たパックか: 公式（本体の標準・公式の置き場の DayShirube 作）／公式カタログ（ほかの人が公式の置き場に出した）／置き場の名前／手元
function packOrigin(item, kind) {
  if (kind === "ext") return { label: "自分の改造", cls: "" };
  if (kind !== "catalog" && item.official) return { label: "公式", cls: "official" };
  const fromOfficial = kind === "catalog"
    ? PACK_CAT.data?.catalogs?.some((c) => c.verified && c.url === item.catalog_url)
    : /^dayshirube\/packs\//.test(item.source || "");
  if (fromOfficial) return isOfficialAuthor(item) ? { label: "公式", cls: "official" } : { label: "公式カタログ", cls: "" };
  if (kind === "catalog") return { label: item.catalog || "カタログ", cls: "", raw: true };
  return { label: "手元", cls: "" };
}

// 作者（押すと開発者ページ。features/developer-page.js）と出どころを、どのカードにも1行で出す。作者が無ければ「作者の記載なし」
function packDeveloper(item, kind = "pack") {
  const origin = packOrigin(item, kind);
  const badge = `<span class="pk-origin ${origin.cls}">${esc(origin.raw ? origin.label : tr(origin.label))}</span>`;
  if (kind === "ext") return `<div class="pk-developer">${badge}</div>`;
  const officialAuthor = isOfficialAuthor(item) && origin.cls === "official";
  const icon = officialAuthor ? DAYSHIRUBE_AUTHOR_ICON :
    (typeof developerSelf === "function" && developerSelf(item.author_id, item.author)?.author_icon) || item.author_icon;
  const who = item.author
    ? `${developerAvatar(item.author, icon)}<button type="button" class="pk-dev-name" data-pk-dev="${esc(item.author_id || "")}"
    data-pk-dev-name="${esc(item.author)}" title="${esc(tr("開発者ページを開く"))}">${esc(item.author)}</button>`
    : `<span class="pk-dev-none">${tr("作者の記載なし")}</span>`;
  return `<div class="pk-developer">${who}${badge}</div>`;
}

const packDisplayName = item => item.custom_values?.name !== undefined && item.custom_values.name !== item.name
  ? item.custom_values.name : item.official ? tr(item.name) : item.name;
const packDisplayDescription = item => item.custom_values?.description !== undefined && item.custom_values.description !== item.description
  ? item.custom_values.description : item.official ? tr(item.description || "") : item.description;

function packValue(id, key, fallback) {
  return (D.packs || []).find(p => p.id === id && p.official)?.custom_values?.[key] ?? fallback;
}

function packText(id, key, fallback) {
  const p = (D.packs || []).find(p => p.id === id && p.official);
  const value = p?.custom_values?.[key] ?? p?.customize?.[key]?.default;
  return value === undefined || value === p?.customize?.[key]?.default ? tr(value ?? fallback) : value;
}

function packNavTitle(route, fallback) {
  const p = (D.packs || []).find(item => item.official && item.custom_values?.name && item.routes?.includes(route));
  return p && p.custom_values.name !== p.name && (p.routes.length === 1 || tr(p.name) === fallback)
    ? p.custom_values.name : fallback;
}

// カードを押すと、そのパックの説明（README.md と中身の表）を資料のように開く。kind: pack / catalog / ext
function packCard({ item, icon, controls, kind = "pack", meta = "", manageStatus = "" }) {
  const catalog = kind === "catalog" ? ` data-pk-catalog="${esc(item.catalog_url || "")}"` : "";
  const developer = item.hideDeveloper ? "" : packDeveloper(item, kind);
  return `<article class="pk-card" data-pk-doc="${esc(item.id)}" data-pk-kind="${kind}"${catalog}>
    <div class="pk-card-head">${packIcon(icon, item.icon)}
      <div>
        <h3><button type="button" class="pk-title" data-pk-doc-open>${esc(packDisplayName(item))}</button></h3>
        ${meta ? `<p class="pk-meta">${meta}</p>` : ""}
      </div>
    </div>
    ${packDisplayDescription(item) ? `<p class="pk-description">${esc(packDisplayDescription(item))}</p>` : ""}
    ${item.error ? `<p class="pk-err">${esc(item.error)}</p>` : ""}
    ${developer || controls || manageStatus ? `<div class="pk-card-bottom">
      ${manageStatus ? `<div class="pk-manage-status">${developer}${manageStatus}</div>` : developer}
      ${controls ? `<div class="pk-card-foot">${controls}</div>` : ""}
    </div>` : ""}
  </article>`;
}

function packSection(title, cards, { titleControls = "", panel = "", lead = "", empty = "" } = {}) {
  return `<section class="pk-section">
    <header class="pk-section-head">
      <div class="pk-section-title"><h2>${esc(tr(title))}</h2>${titleControls}</div>
    </header>
    ${panel}
    ${lead ? `<p class="pk-section-lead">${esc(tr(lead))}</p>` : ""}
    ${cards.length ? `<div class="pk-list">${cards.join("")}</div>` : empty}
  </section>`;
}

// A pack its catalog withdrew (tools/pack_revoke.py): stop = turned off for good, warn = a note to read once
const PACK_REVOKE_REASON = { "data-exfiltration": "データを外へ送っていた", "malicious-instruction": "AI に危ない指示をしていた",
  "inappropriate": "不適切な内容があった", "license": "権利に問題があった", "author-request": "作者が取り下げた" };
function packRevokedNote(item) {
  const r = item.revoked;
  if (!r || (r.action === "warn" && r.kept)) return "";
  const why = esc(r.note || (PACK_REVOKE_REASON[r.reason] ? tr(PACK_REVOKE_REASON[r.reason]) : ""));   // the catalog's own words first
  return `<div class="pk-revoked ${r.action === "stop" ? "stop" : "warn"}" role="note">
    <p><b>${tr(r.action === "stop" ? "置き場が取り下げたので止めました" : "置き場から問題が知らされています")}</b>${why ? `<span>${why}</span>` : ""}</p>
    ${r.action === "stop" ? `<p class="pk-revoked-do">${tr("使い続けることはできません。「…」から外してください。")}</p>`
      : `<button type="button" class="pk-action" data-pk-revoke-keep="${esc(item.id)}">${tr("確かめたうえで使い続ける")}</button>`}
  </div>`;
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-pk-revoke-keep]"); if (!b) return;
  b.disabled = true;
  try { await api("/api/packs", { action: "revoke-keep", id: b.dataset.pkRevokeKeep }); location.reload(); }
  catch (err) { b.disabled = false; toast(err.message); }
});

function packToggle(item, extension) {
  const disabled = !SERVED || (item.error && !item.enabled) || (item.revoked?.action === "stop" && !item.enabled);
  const feature = item.kind === "feature";
  const checked = feature ? item.direct : item.enabled;
  const accessName = esc(tr("{0} を使う", { 0: packDisplayName(item) }));
  return `<label class="pk-toggle">
    <input type="checkbox" class="ne-sw" ${extension ? "data-pack-ext" : "data-pack"}="${esc(item.id)}"
      ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} aria-label="${accessName}">
    <span>${tr(checked ? "利用中" : extension || item.owned ? "停止中" : "オフ")}</span>
  </label>`;
}

// 公式のパック・機能を持ったまま止める／再開するスイッチ（tools/packs.py の set_paused）
function packPauseToggle(p) {
  const disabled = !SERVED || (p.error && !p.enabled);
  return `<label class="pk-toggle">
    <input type="checkbox" class="ne-sw" data-pack-pause="${esc(p.id)}" ${p.enabled ? "checked" : ""} ${disabled ? "disabled" : ""}
      aria-label="${esc(tr("{0} を使う", { 0: packDisplayName(p) }))}">
    <span>${tr(p.enabled ? "利用中" : "停止中")}</span>
  </label>`;
}

document.addEventListener("change", async (e) => {
  const sw = e.target.closest?.("[data-pack-pause]"); if (!sw) return;
  const p = (D.packs || []).find((x) => x.id === sw.dataset.packPause && x.official); if (!p) return;
  const on = sw.checked;
  sw.disabled = true;
  try {
    const res = await api("/api/packs", { action: "pause", id: p.id, paused: !on });
    if (packAssetsChanged(res.packs)) { packReload(); return; }
    D.packs = res.packs; applyNav(); render(false);
    toast(tr(on ? "「{0}」を再開しました" : "「{0}」を止めました", { 0: packDisplayName(p) }));
  } catch (ex) {
    sw.checked = !on; sw.disabled = false;
    toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
  }
});

// パックの説明に並ぶ中の機能の操作。マイパックでは個別に追加したかのスイッチ、見つけるでは追加か開く
function packFeatureControls(item, manage) {
  return manage && item.direct ? packToggle(item, false) : officialPackAction(item);
}

// ---------- ストアの並べ方（パック・セット・カテゴリ） ----------
// Words on screen: everything you add is a "pack"; a pack that only bundles others is a "set" (pack.yaml: kind feature / features)
const PACK_CATEGORIES = [["work", "仕事"], ["life", "暮らし"], ["learn", "学び"]];
let packCategory = "all";
const packIsSet = p => p.kind === "pack" && !!p.features?.length && !p.routes?.length && !p.screens?.length;   // 画面を持たず、ほかのパックを集めたもの
const packFeatureItems = p => (p.features || []).map(id => (D.packs || []).find(x => x.id === id && x.official)).filter(Boolean);
// Built-in packs list their screens in routes, workspace packs in screens
const packOpenHref = p => {
  const route = p.routes?.[0] || p.screens?.[0]?.route;
  return route ? `#/${typeof navTarget === "function" && NAV_SUBS?.[route] ? navTarget(route) : encodeURIComponent(route)}` : "";
};
const packCategoryName = c => tr((PACK_CATEGORIES.find(([id]) => id === c) || [, "そのほか"])[1]);
// このパックが入っているセットの名前
const packParents = p => (p.included_by || []).map(id => {
  const parent = (D.packs || []).find(x => x.id === id);
  return parent ? packDisplayName(parent) : id;
});

// 一覧の1行（アイコン・名前・ひとこと・右に操作）。押すと詳細が開く
function packRow({ item, controls = "", meta = "", kind = "pack", menu = "", shot = false, line = false }) {
  const description = packDisplayDescription(item);
  return `<article class="pk-card pk-row${shot ? " has-shot" : ""}${line ? " pk-line" : ""}" data-pk-doc="${esc(item.id)}" data-pk-kind="${kind}" data-pk-category="${esc(item.category || "")}">
    ${shot ? packShotHtml(item) : ""}${packIcon(item.id, item.icon)}
    <div class="pk-row-text">
      <h3><button type="button" class="pk-title" data-pk-doc-open>${esc(packDisplayName(item))}</button></h3>
      ${description ? `<p class="pk-description">${esc(description)}</p>` : ""}
      ${meta ? `<p class="pk-meta">${meta}</p>` : ""}
      ${item.error ? `<p class="pk-err">${esc(item.error)}</p>` : ""}
      ${packRevokedNote(item)}
    </div>
    ${controls || menu ? `<div class="pk-card-foot">${controls}${menu}</div>` : ""}
  </article>`;
}

// セットのカード。中のパックをアイコンで見せる
function packSetCard(item, controls) {
  const parts = packFeatureItems(item);
  return `<article class="pk-card pk-set has-shot" data-pk-doc="${esc(item.id)}" data-pk-kind="pack" data-pk-category="${esc(item.category || "")}">
    ${packShotHtml(item, { limit: 3 })}
    <div class="pk-set-head">${packIcon(item.id, item.icon)}
      <div><p class="pk-set-label">${tr("{0}つのパックのセット", { 0: parts.length })}</p>
        <h3><button type="button" class="pk-title" data-pk-doc-open>${esc(packDisplayName(item))}</button></h3></div>
    </div>
    ${packDisplayDescription(item) ? `<p class="pk-description">${esc(packDisplayDescription(item))}</p>` : ""}
    <ul class="pk-set-parts">${parts.map(f => `<li>${packIcon(f.id, f.icon)}<span>${esc(packDisplayName(f))}</span></li>`).join("")}</ul>
    <div class="pk-card-foot">${controls}</div>
  </article>`;
}

function packManageMenu(p, creator = false) {
  const { guide } = packWelcomeActions(p);
  const update = SERVED && !p.official && p.source
    ? `<button type="button" class="pk-action" data-pkcat-update="${esc(p.id)}">${I.refresh}${tr("更新を確認")}</button>` : "";
  const uninstall = SERVED && !creator && p.owned && (p.kind !== "feature" || p.direct)
    ? `<button type="button" class="pk-action pk-uninstall" data-pack-uninstall="${esc(p.id)}">${I.trash}${tr("外す")}</button>` : "";
  const fork = SERVED && creator && p.kind === "skin" && p.theme && !p.error
    ? `<button type="button" class="pk-action" data-look-fork="${esc(p.id)}">${I.plus}${tr("これをもとに作る")}</button>` : "";
  const detach = SERVED && creator && p.kind === "skin" && p.based_on && !p.error && !p.source_catalog
    && p.based_on.mode === "values" ? `<button type="button" class="pk-action" data-look-detach="${esc(p.id)}">${tr("元から切り離す")}</button>` : "";
  const share = SERVED && creator && !p.error && !p.source_catalog && p.based_on?.mode === "values"
    && (p.based_on.source === "official" || p.based_on.catalog?.startsWith("https://"))
    ? `<button type="button" class="pk-action" data-pkcat-publish="${esc(p.id)}">${tr("配布候補を作る")}</button>` : "";
  const remix = packRemixAction(p) + packRemixUpdateActions(p);   // copy into your own pack (pack-remix.js)
  const codeFork = SERVED && creator ? packCodeForkActions(p) : "";
  const values = SERVED && !p.error && creator ? packCustomizeActions(p) : "";
  const keep = SERVED && !creator && (p.kind === "feature" || !p.official) && !p.direct && p.included_by?.length
    ? `<button type="button" class="pk-action" data-pack-install="${esc(p.id)}">${I.plus}${tr("単独でも使う")}</button>` : "";
  const start = creator ? "" : (guide || "").replace(" primary", "");
  const exp = typeof packBundleAction === "function" ? packBundleAction(p) : "";   // ファイルに書き出す（pack-bundle.js）
  const propose = creator && typeof packProposeAction === "function" ? packProposeAction(p) : "";   // みんなに公開を申請（pack-propose.js）
  const flag = !creator && typeof packFlagAction === "function" ? packFlagAction(p) : "";   // report to the official catalog (pack-flag.js)
  return keep || start || remix || update || fork || detach || share || codeFork || values || propose || exp || flag || uninstall ? `<details class="pk-manage-menu">
    <summary aria-label="${esc(tr("「{0}」のその他の操作", {0: packDisplayName(p)}))}" data-tip="${esc(tr("その他の操作"))}">${I.ellipsis}</summary>
    <div class="pk-manage-options">${keep}${start}${remix}${update}${fork}${values}${detach}${share}${codeFork}${propose}${exp}${flag}${uninstall}</div>
  </details>` : "";
}

// 使っているものの1行。状態は1行の小さな文字に、操作は右にまとめる
function packBasedOnText(base) {
  const name = lookEdParentName(base);
  return base.mode === "remix" && base.author ? tr("「{0}」（{1}）をもとに", { 0: name, 1: base.author }) : tr("「{0}」をもとに", { 0: name });
}

function packManageCard(p, creator = false, shot = false, line = false) {
  const base = p.based_on;
  const baseVersion = ["code", "remix"].includes(base?.mode) ? base.version : base?.current;
  const parents = packParents(p);
  const included = (p.kind === "feature" || !p.official) && !p.direct && parents.length;
  const status = base
    ? `<button type="button" class="pk-title" data-pk-base="${esc(base.id)}">${esc(packBasedOnText(base))}${baseVersion ? ` (v${esc(baseVersion)})` : ""}</button>${["code", "remix"].includes(base.mode) && base.updated ? ` · ${esc(tr("元の更新あり"))}` : ""}`
    : included ? esc(tr("「{0}」に含まれる", { 0: parents.join("・") })) : "";
  const open = p.enabled && !p.error && packOpenHref(p) ? `<a class="pk-action pk-get" href="${packOpenHref(p)}">${tr("開く")}</a>` : "";
  // スイッチで持ったまま止める・再開する（外すのは「…」）。公式のパック・機能（パックに含まれる機能も）は止める印（paused）、
  // 派生と切り替える間・着せ替え・手元のパックは入れる・外すのスイッチ
  const switching = !p.official || p.kind === "skin" || !!p.replaced_by;
  const toggle = switching && !(included && p.official) ? packToggle(p, false) : packPauseToggle(p);
  if (creator) return packRow({ item: p, meta: status, controls: switching && !included ? toggle : "", menu: packManageMenu(p, true), shot });
  const meta = [status, packAddons(p), packSwitchNote(p)].filter(Boolean).join(" · ");   // own add-ons; a standard version (pack-switch.js)
  return packRow({ item: p, meta, controls: packSwitchButton(p) + open + toggle, menu: packManageMenu(p), shot, line });
}

// An extension that adds to packs (extension.yaml extends): which ones, and whether it waits for one turned off
function packExtMeta(item) {
  const approval = globalThis.extApprovalMeta?.(item.id);   // the code waits, or runs unasked for an hour (extension-review.js)
  if (approval) return approval;
  if (!item.extends?.length) return "";
  const names = (list) => list.map((n) => `「${n.name}」`).join("");
  return item.parent_off?.length && item.own_enabled
    ? esc(tr("{0}を止めているので動きません", { 0: names(item.parent_off) }))
    : esc(tr("{0}への追加", { 0: names(item.extends) }));
}

// The switch shows the extension's own setting; while its pack is off it stays on and waits
function packExtToggle(item) {
  return packToggle(item.parent_off?.length ? { ...item, enabled: item.own_enabled } : item, true);
}

// An own extension wears the icon of the pack it adds to
const packExtIcon = (item) => (D.packs || []).find((p) => p.id === item.extends?.[0]?.id) || { id: "extensions" };

// One line per own extension: icon, name, a one-line description (all of it opens on click)
function packExtRow(item, { ask = "", menu = "" } = {}) {
  const icon = packExtIcon(item), meta = packExtMeta(item), description = item.description || "";
  return `<article class="pk-card pk-row pk-line pk-ext" data-pk-doc="${esc(item.id)}" data-pk-kind="ext">
    ${packIcon(icon.id, icon.icon)}
    <div class="pk-row-text">
      <h3><button type="button" class="pk-title" data-pk-doc-open>${esc(packDisplayName(item))}</button></h3>
      ${meta ? `<p class="pk-meta">${meta}</p>` : ""}
      ${description ? `<p class="pk-description">${esc(description)}</p>` : ""}
      ${item.error ? `<p class="pk-err">${esc(item.error)}</p>` : ""}
    </div>
    <div class="pk-card-foot">${ask}${packExtToggle(item)}${menu}</div>
  </article>`;
}

function packExtSection(title, rows, lead) {
  return rows.length ? `<section class="pk-section">
    <header class="pk-section-head"><div class="pk-section-title"><h2>${esc(tr(title))}</h2></div></header>
    <p class="pk-section-lead">${esc(tr(lead))}</p>
    <div class="pk-line-list">${rows.join("")}</div>
  </section>` : "";
}

// Own add-ons of a pack, shown on the pack's card
function packAddons(p) {
  const xs = (D.pack_extensions || []).filter((x) => x.extends?.some((n) => n.id === p.id));
  return xs.length ? esc(tr("自分の追加: {0}", { 0: xs.map((x) => x.name || x.id).join("・") })) : "";
}

// My packs: sets, packs in use, paused ones (one line each), skins, own extensions, then what the plan brings
function packManage(official, local) {
  const exts = (D.pack_extensions || []).map((item) => packExtRow(item));
  const sets = official.filter(p => packIsSet(p) && p.owned);
  const apps = [...official.filter(p => p.kind !== "skin" && !packIsSet(p) && (p.owned || p.direct || p.included_by?.length)),
    ...local.filter(p => p.kind !== "skin")];
  const inUse = p => p.enabled, paused = [...sets, ...apps].filter(p => !p.enabled);
  const skins = [...official, ...local].filter(p => p.kind === "skin" && p.owned);
  const rows = list => `<div class="pk-rows is-grid">${list.map(p => packManageCard(p, false, true)).join("")}</div>`;   // map の添字を creator に渡さない。写真つきのカード
  const section = (title, list, lead = "") => list.length ? `<section class="pk-section"><header class="pk-section-head"><div class="pk-section-title"><h2>${esc(tr(title))}</h2></div></header>
    ${lead ? `<p class="pk-section-lead">${esc(tr(lead))}</p>` : ""}${rows(list)}</section>` : "";
  const empty = !sets.length && !apps.length && !skins.length
    ? `<p class="sub">${tr("まだパックを入れていません。")} <a href="#/packs">${tr("見つける")}</a></p>` : "";
  return empty + (empty ? "" : packManageStartHtml(sets, apps, skins))   // 使っているものの数（pack-showcase.js）
    + section("セット", sets.filter(inUse), "まとめて追加したパックです。外すと、1つずつ追加していない中のパックも外れます。")
    + section("パック", apps.filter(inUse))
    + (paused.length ? `<section class="pk-section" data-pk-paused><header class="pk-section-head"><div class="pk-section-title"><h2>${tr("停止中")}</h2></div></header>
      <div class="pk-line-list">${paused.map(p => packManageCard(p, false, false, true)).join("")}</div></section>` : "")
    + section("着せ替え", skins, "選ぶのは設定の「見た目」です。")
    + packExtSection("自分の改造", exts, "自分で足した改造です。本体と同じ権限で動きます。")
    + planShelfHtml();   // what the DayShirube plan brings (pack-plan.js)
}

// 作る: 自分のパック・派生の管理、公式パックの作り変え、版の履歴と派生、配布候補（使う人の画面には出さない）
function packCreate(official, local) {
  const make = packCreateStartHtml(official);   // AI と作る入口（pack-showcase.js）
  const mine = local.filter(p => p.kind !== "skin" || p.based_on || !p.official);
  const rows = list => `<div class="pk-rows is-grid">${list.map(p => packManageCard(p, true, true)).join("")}</div>`;
  const section = (title, list, lead) => list.length ? `<section class="pk-section"><header class="pk-section-head"><div class="pk-section-title"><h2>${esc(tr(title))}</h2></div></header>
    <p class="pk-section-lead">${esc(tr(lead))}</p>${rows(list)}</section>` : "";
  const bases = official.filter(p => p.owned && !p.error && (p.kind === "skin" || p.customize || p.forkable || p.remixable));
  // Own extensions: changes to the core screens made for yourself (workspace extensions/). Switch off here when one misbehaves
  const exts = (D.pack_extensions || []).map((item) => {
    const failed = typeof EXT_LOADED !== "undefined" && EXT_LOADED.find((x) => x.id === item.id && x.enabled && x.error)?.error;   // errors seen in this page
    const menu = `<details class="pk-manage-menu">
      <summary aria-label="${esc(tr("「{0}」のその他の操作", { 0: item.name || item.id }))}" data-tip="${esc(tr("その他の操作"))}">${I.ellipsis}</summary>
      <div class="pk-manage-options"><button type="button" class="pk-action" data-ext-ask="${esc(item.id)}" data-ext-share="1">${I.file}${tr("パックにして人に渡す")}</button></div></details>`;
    const ask = `<button type="button" class="pk-action pk-ext-ask" data-ext-ask="${esc(item.id)}" aria-label="${esc(tr("AI と直す"))}">${I.spark}<span>${tr("AI と直す")}</span></button>`;
    return packExtRow(failed ? { ...item, error: failed } : item, { ask, menu });
  });
  return make
    + section("自分のパックと派生", mine, "「…」から更新の取り込み・配布候補づくり・元から切り離すができます。名前を押すと版の履歴と派生が見られます。")
    + packExtSection("自分の改造", exts, "本体の画面に足した、自分だけの改造です。うまく動かないときはスイッチで止めます。")
    + section("作り変えられる公式パック", bases, "「…」から、表示や初期値だけ変える「値の派生」か、コードごと作り変える「コード派生」を作れます。");
}

document.addEventListener("click", (e) => {
  const ask = e.target.closest?.("[data-ext-ask]"); if (!ask) return;
  const item = (D.pack_extensions || []).find((x) => x.id === ask.dataset.extAsk); if (!item) return;
  const text = ask.dataset.extShare ? "自分の改造「{0}」（extensions/{1}）を、人に渡せるパックにしたい。" : "自分の改造「{0}」（extensions/{1}）を直したい。";
  chatOpenDraft(tr(text, { 0: item.name || item.id, 1: item.id }) + "\n");
});

document.addEventListener("click", async (e) => {
  const start = e.target.closest?.("[data-pk-create-chat]"); if (!start) return;
  const idea = start.dataset.pkCreateChat;   // 例のボタンなら「家計簿」など
  await chatOpenDraft(idea ? tr("{0}のパックを作りたい", { 0: idea }) : tr("〇〇のパックを作りたい"));
});

// 自分で置いた拡張は本体と同じ権限で動く。
document.addEventListener("change", async (e) => {
  const sw = e.target.closest?.("[data-pack-ext]"); if (!sw) return;
  const id = sw.dataset.packExt, on = sw.checked;
  sw.disabled = true;
  try {
    const res = await api("/api/packs", { id, enabled: on, kind: "extension" });
    D.pack_extensions = res.pack_extensions; render(false);
    toast(on ? tr("入れました。画面は開き直すと反映されます") : tr("外しました。画面は開き直すと反映されます"));
  } catch (ex) {
    sw.checked = !on; sw.disabled = false;
    toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
  }
});

// 見つける画面の右の操作: 入っていなければ「追加」、入っていれば「開く」
function officialPackAction(item) {
  const disabled = !SERVED || item.error ? "disabled" : "";
  if (!item.enabled) {
    const label = item.owned ? "再開" : packIsSet(item) ? "まとめて追加" : "追加";
    return `<button type="button" class="pk-action pk-get primary" data-pack-install="${esc(item.id)}" ${disabled}>${item.owned ? I.play : I.plus}${tr(label)}</button>`;
  }
  const href = packOpenHref(item);
  return href ? `<a class="pk-action pk-get" href="${href}">${tr("開く")}</a>` : `<span class="pk-status on">${tr("利用中")}</span>`;
}

// ピックアップ: まだ持っていないセット → まだ持っていないパック → カレンダー
function packFeatured(official) {
  const shown = official.filter(p => p.kind !== "skin" && !p.error);
  return shown.find(p => packIsSet(p) && packIsNew(p)) || shown.find(p => p.kind === "pack" && packIsNew(p))
    || shown.find(p => p.id === "calendar") || shown[0];
}

function packDiscover(official) {
  const featured = packFeatured(official);
  const shown = official.filter(p => p.kind !== "skin");
  const picks = packShowPicks(shown, featured);   // おすすめ枠・注目は pack-showcase.js
  const hero = packCarouselHtml(picks.slides);
  const sets = shown.filter(p => packIsSet(p)).map(p => packSetCard(p, officialPackAction(p)));
  const apps = shown.filter(p => !packIsSet(p));
  const row = item => {
    const parents = item.kind === "feature" ? packParents({ ...item, included_by: shown.filter(s => s.features?.includes(item.id)).map(s => s.id) }) : [];
    const inside = packFeatureItems(item).map(f => packDisplayName(f));
    const meta = parents.length ? tr("「{0}」にも入っています", { 0: parents.join("・") })
      : inside.length ? tr("{0}つき", { 0: inside.join("・") }) : "";
    return packRow({ item, controls: officialPackAction(item), meta: esc(meta), shot: true });
  };
  const cats = [...PACK_CATEGORIES.map(([id]) => id), ""].filter(c => apps.some(p => (p.category || "") === c));
  const appSections = cats.map((c) => `<section class="pk-section" data-pk-category-section="${esc(c)}">
    <header class="pk-section-head"><div class="pk-section-title"><h2>${esc(packCategoryName(c))}</h2></div>${packShelfNav()}</header>
    <div class="pk-rows is-grid">${apps.filter(p => (p.category || "") === c).map(row).join("")}</div>
  </section>`).join("");
  const local = (D.pack_shelf || []).map((item) => packCard({
    item, icon: item.id, controls: `<button type="button" class="pk-action primary" data-pack-restore="${esc(item.id)}" ${!SERVED || item.error ? "disabled" : ""}>${tr("入れる")}</button>`,
  }));
  const chips = `<div class="pk-chips" role="group" aria-label="${esc(tr("種類で絞る"))}">
    ${[["all", "すべて"], ...PACK_CATEGORIES].map(([id, label]) => `<button type="button" data-pk-category-chip="${id}" aria-pressed="${packCategory === id}">${esc(tr(label))}</button>`).join("")}
  </div>`;
  const look = `<a class="pk-look-link" href="#/settings?tab=look">${I.eye}<span>${tr("着せ替えは設定の「見た目」で選べます")}</span>${I.right}</a>`;
  const fresh = typeof packNewSection === "function" ? packNewSection() : "";   // 新着パック（pack-new.js）
  return hero + fresh + chips + packTilesHtml(picks.tiles)
    + (sets.length ? `<section class="pk-section" data-pk-category-section="sets"><header class="pk-section-head"><div class="pk-section-title"><h2>${tr("セット")}</h2></div></header>
      <p class="pk-section-lead">${tr("よく一緒に使うパックのセットです。まとめても、1つずつでも追加できます。")}</p>
      <div class="pk-sets">${sets.join("")}</div></section>` : "")
    + appSections
    + (local.length ? packSection("アンインストールした自作のパック", local, { lead: "入れる前に中身を確かめます。" }) : "")
    + packCatalogSection() + look;
}

// 種類で絞る（すべて・仕事・暮らし・学び）。パック（セット）は中の機能の種類にかかわらず、選んだ種類のものだけ
document.addEventListener("click", (e) => {
  const chip = e.target.closest?.("[data-pk-category-chip]"); if (!chip) return;
  packCategory = chip.dataset.pkCategoryChip;
  const root = chip.closest(".pk-wrap");
  root.querySelectorAll("[data-pk-category-chip]").forEach(b => b.setAttribute("aria-pressed", String(b === chip)));
  filterPackCards(root);
});

// ---------- パックの説明（カードを押すと開く資料） ----------
function packDocItem(kind, id, catalogUrl) {
  if (kind === "ext") return (D.pack_extensions || []).find((x) => x.id === id);
  if (kind === "catalog") {
    const p = (PACK_CAT.data?.packs || []).find((x) => x.id === id && (!catalogUrl || x.catalog_url === catalogUrl));
    const guide = D.pack_catalog_guides?.[id];
    if (guide?.readme && p && !p.readme && guide.sha256 === p.sha256 &&
        PACK_CAT.data.catalogs?.some((c) => c.verified && c.url === p.catalog_url)) {
      return { ...p, readme: guide.readme };
    }
    return p;
  }
  return (D.packs || []).find((x) => x.id === id) || (D.pack_shelf || []).find((x) => x.id === id);
}

// 作る人向けの中身の表（説明の一番下の「詳しい情報」に入れる）
function packDocSpecMarkdown(p, kind) {
  const cell = (v) => mdtEscapeCell(v, " ");
  const screens = p.screens?.length ? p.screens.map((x) => x.title || x.route) : (p.routes || []);
  const rows = [
    [tr("画面"), screens.join("・")],
    [tr("スキル"), (p.skills || []).join("・")],
    [tr("権限"), kind === "ext" ? "" : (p.permissions || []).map((x) => tr(PACK_PERM[x] || x)).join("・") || (p.official ? "" : tr("なし"))],
    [tr("動くもの"), (p.runs || []).join("・")],
    [tr("出どころ"), !p.official && p.source],
  ].filter(([, v]) => v);
  return `| ${tr("項目")} | ${tr("中身")} |\n|---|---|\n` + rows.map(([k, v]) => `| ${cell(k)} | ${cell(v)} |`).join("\n");
}

// README の本文。先頭の見出しは題と重なるので省く。写真のギャラリーに出した画像も本文から外す
function packDocMarkdown(p, galleryRels = []) {
  const body = (p.readme || "").replace(/^#\s+[^\n]*\n+/, "");
  if (!galleryRels.length) return body;
  return body.replace(PACK_SHOT_RE, (m, _alt, src) => (galleryRels.includes(src) ? "" : m));
}

// 本文の最初の段落が、題の下の一言と同じ話なら省く（同じ文を2回読ませない）
function packDocDropLead(body, lead) {
  const norm = (t) => String(t || "").replace(/[\s。、．，,.・「」『』（）()！!？?]/g, "");
  const first = body.firstElementChild;
  if (first?.tagName !== "P") return;
  const a = norm(first.textContent), b = norm(lead);
  if (!a || !b) return;
  if (a === b || (a.length > 12 && b.includes(a)) || (b.length > 12 && a.includes(b))) first.remove();
}

const packDocSrc = (id, rel) => `/pack-doc/${encodeURIComponent(id)}/${rel.split("/").map(encodeURIComponent).join("/")}`;

// 話すとこうなる（pack.yaml の talk）: チャットでの一言 → AI がすること → 変わった画面
function packDocTalkHtml(p, talk) {
  if (!talk.length) return "";
  return `<section class="pk-talk" aria-label="${esc(tr("話すとこうなる"))}">
    <h2 class="pk-talk-h">${I.chat}${tr("話すとこうなる")}</h2>
    <ol class="pk-talk-list">${talk.map((t) => `<li class="pk-talk-item${t.shot ? " has-shot" : ""}">
      <div class="pk-talk-chat">
        <p class="pk-talk-say"><span class="pk-talk-who">${tr("あなた")}</span>${esc(t.say)}</p>
        <p class="pk-talk-then"><span class="pk-talk-who">${I.spark}AI</span>${esc(t.then)}</p>
      </div>
      ${t.shot ? `<figure class="pk-talk-shot"><img src="${esc(packDocSrc(p.id, t.shot))}" alt="" loading="lazy" decoding="async"></figure>` : ""}
    </li>`).join("")}</ol>
  </section>`;
}

// みんなのパックと同じ ID のパックが手元にあるとき: 何が起きているかと、追加する方法
function packDocConflictHtml(p) {
  const mine = (D.packs || []).find((x) => x.id === p.id);
  const name = mine ? packDisplayName(mine) : p.id;
  return `<p class="pk-doc-conflict">${I.alert}<span>${esc(tr("手元の「{0}」と同じ ID（{1}）のため、このままでは追加できません。こちらを使うときは、マイパックの「…」→「外す」で手元のものを外してから追加してください。", { 0: name, 1: p.id }))}
    <a href="${PACK_MANAGE_URL}">${tr("マイパックを開く")}${I.right}</a></span></p>`;
}

// 写真の無いパック: 色の面の右に大きいアイコンの絵、下に「入っているもの」をガラスの札で並べる
function packDocPlainHtml(p, kind, icon) {
  const screens = p.screens?.length ? p.screens.map((x) => x.title || x.route) : (p.routes || []);
  const feats = packIsSet(p) ? (p.features || []).map((id) => packDisplayName(D.packs.find((x) => x.id === id) || { name: id })) : [];
  const tile = (icon, label, value) => `<li>${icon}<div><span>${esc(label)}</span><b>${esc(value)}</b></div></li>`;
  const tiles = [
    feats.length ? tile(I.checks, tr("入っているパック"), feats.join("・")) : "",
    screens.length ? tile(I.panel, tr("増える画面"), screens.join("・")) : "",
    (p.skills || []).length ? tile(I.chat, tr("AI に頼める手順"), tr("{0}つ", { 0: p.skills.length })) : "",
    kind !== "ext" && !p.enabled && !p.id_in_use && SERVED && D.profile?.preferences?.pack_welcome !== false
      ? tile(I.spark, tr("入れたあと"), tr("初めて開くと AI が使い始めを案内")) : "",
  ].filter(Boolean);
  return {
    art: `<div class="pk-doc-art" aria-hidden="true"><i></i><i></i>${packIcon(icon.id, icon.icon)}</div>`,
    tiles: tiles.length ? `<ul class="pk-doc-tiles">${tiles.join("")}</ul>` : "",
  };
}

// 画面写真のギャラリー（README の画像を順に。セットは中の機能の写真）。色の面に浮かせて横にめくる
function packDocGalleryHtml(shots) {
  if (!shots.length) return "";
  return `<div class="pk-doc-gallery${shots.length === 1 ? " is-one" : ""}" role="group" aria-label="${esc(tr("画面の写真"))}" tabindex="0">${shots.map((s) =>
    `<figure class="pk-doc-shot">${packShotImg(s)}</figure>`).join("")}</div>`;
}

function openPackDoc(card, parentButton = null, from = null) {
  const kind = parentButton ? "pack" : card.dataset.pkKind;
  const p = packDocItem(kind, parentButton?.dataset.pkBase || card.dataset.pkDoc, card.dataset.pkCatalog); if (!p) return;
  const creator = packCreateOpen() || !!card.closest(".pk-tree, .pk-lineage-panel");   // 版の履歴・派生は作る人向け
  if (creator && typeof packLineageStart === "function") packLineageStart(p, kind, card.dataset.pkCatalog);
  const lineage = creator && typeof packLineageParts === "function" ? packLineageParts(p, kind) : null;   // 版の履歴・派生（pack-lineage.js）
  const featureCards = kind === "pack" && p.official ? (p.features || [])
    .map(id => D.packs.find(item => item.id === id && item.official && item.kind === "feature"))
    .filter(Boolean)
    .map(item => packRow({ item, controls: packFeatureControls(item, packManageOpen()) })) : [];
  const talk = kind === "ext" || kind === "catalog" ? [] : (p.talk || []);
  const talkSrcs = talk.filter((t) => t.shot).map((t) => packDocSrc(p.id, t.shot));
  const shots = kind === "ext" ? [] : packShotsFor(p, 8).filter((x) => !/\.svg$/i.test(x.src) && !talkSrcs.includes(x.src)).slice(0, 4);   // 図（SVG）は本文に、話すと…の写真はその欄に
  const ownRels = [...(p.readme || "").matchAll(PACK_SHOT_RE)].map((m) => m[2]).filter((r) => !/^(https?:|data:|\/)/i.test(r) && !r.includes("..") && !/\.svg$/i.test(r))
    .filter((r) => talkSrcs.includes(packDocSrc(p.id, r)) || shots.some((x) => x.src === packDocSrc(p.id, r)));
  const md = (t) => DOMPurify.sanitize(marked.parse(t, { gfm: true }), { ADD_ATTR: ["target"] })
    .replace(/<a href="(https?:[^"]+)"/g, '<a data-read-page target="_blank" rel="noopener" href="$1"');
  const readme = packDocMarkdown(p, ownRels).trim() || (p.readme ? "" : (p.description || ""));
  const html = readme ? md(readme) : "";
  const spec = md(packDocSpecMarkdown(p, kind));
  const foot = parentButton ? null : card.querySelector(".pk-card-foot, .pk-tree-act");
  const facts = [
    [tr("種類"), tr(kind === "ext" ? "自分の改造" : p.kind === "skin" ? "着せ替え" : p.kind === "customization" ? "派生" : kind === "catalog" ? "パック" : packIsSet(p) ? "セット" : "パック")],
    kind === "catalog" && p.catalog ? [tr("配布元"), p.catalog] : null,
    p.category ? [tr("分類"), packCategoryName(p.category)] : null,
    p.version ? [tr("版"), "v" + p.version] : null,
    packIsSet(p) ? [tr("入っているパック"), String((p.features || []).length)] : (p.routes?.length || p.screens?.length) ? [tr("画面"), String((p.screens?.length || p.routes.length))] : null,
    (p.skills || []).length ? [tr("AI の手順"), String(p.skills.length)] : null,
  ].filter(Boolean);
  const parents = kind === "pack" && p.official && p.kind === "feature"
    ? (D.packs || []).filter(x => x.official && x.features?.includes(p.id)) : [];
  const parentCards = parents.map(item => packRow({ item, controls: officialPackAction(item) }));
  const label = [p.category ? packCategoryName(p.category) : "", packIsSet(p) ? tr("{0}つのパックのセット", { 0: featureCards.length }) : ""].filter(Boolean).join(" · ");
  const icon = kind === "ext" ? packExtIcon(p) : p;
  const plain = shots.length ? null : packDocPlainHtml(p, kind, icon);
  openDrawer(`<header class="pk-doc-band${shots.length ? " has-gallery" : " is-plain"}">
      ${plain ? plain.art : ""}
      <div class="pk-doc-hero">${packIcon(icon.id, icon.icon)}
        <div class="pk-doc-hero-text">${label ? `<p class="pk-doc-label">${esc(label)}</p>` : ""}<h2 class="d-title">${esc(packDisplayName(p))}</h2>
          ${packDisplayDescription(p) ? `<p class="pk-doc-lead">${esc(packDisplayDescription(p))}</p>` : ""}
          <div class="pk-doc-byline">${packDeveloper(p, kind)}${lineage ? lineage.badge : ""}</div>
          ${foot ? `<div class="pk-card-foot pk-doc-actions" data-pk-catalog="${esc(card.dataset.pkCatalog || "")}">${foot.innerHTML}</div>` : ""}
          ${kind === "catalog" && p.id_in_use ? packDocConflictHtml(p) : ""}
          ${kind === "pack" && packCommunity.eligible(p) ? `<div class="pc-links">
            ${packCommunity.entry(p, packCreateOpen() ? "author" : "board")}${packCommunity.entry(p, "tips")}</div>` : ""}
        </div></div>
      ${plain ? plain.tiles : packDocGalleryHtml(shots)}
    </header>
    ${p.error ? `<p class="pk-err">${esc(p.error)}</p>` : ""}
    ${lineage ? lineage.bar : ""}
    <div ${lineage ? lineage.docAttrs : ""}>
      ${packDocTalkHtml(p, talk)}
      ${featureCards.length ? `<section class="pk-section"><header class="pk-section-head"><div class="pk-section-title"><h2>${tr("入っているパック")}</h2></div></header><div class="pk-rows">${featureCards.join("")}</div></section>` : ""}
      ${parentCards.length ? `<section class="pk-section"><header class="pk-section-head"><div class="pk-section-title"><h2>${tr("このパックが入っているもの")}</h2></div></header><div class="pk-rows">${parentCards.join("")}</div></section>` : ""}
      ${html ? `<div class="d-sec md-body pk-doc">${html}</div>` : ""}
      <details class="pk-doc-more">
        <summary><b>${tr("詳しい情報")}</b><span>${esc(facts.map(([k, v]) => `${k} ${v}`).join(" · "))}</span></summary>
        ${facts.length ? `<dl class="pk-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
        <div class="md-body pk-doc pk-doc-spec">${spec}</div>
      </details>
    </div>
    ${lineage ? lineage.panels : ""}`, false, { center: true, from: from || parentButton || card });
  const band = $("#drawerBody .pk-doc-band");
  const tone = band && getComputedStyle(band.querySelector(".pk-icon")).getPropertyValue("--pk-icon-fill").trim();
  if (tone) for (const el of [band, $("#drawerBody .pk-talk")]) el?.style.setProperty("--pk-tone", tone);
  packDocLeadClamp(band?.querySelector(".pk-doc-lead"));
  const body = $("#drawerBody .pk-doc:not(.pk-doc-spec)");
  if (body) packDocDropLead(body, packDisplayDescription(p));
  if (kind !== "catalog" && kind !== "ext" && body) packDocMedia(body, p.id);
}

// スマホでは説明を3行で切り（pack-store.css）、切れたときだけ「続きを読む」で全文を出す
function packDocLeadClamp(lead) {
  if (!lead) return;
  requestAnimationFrame(() => {
    if (!lead.isConnected || lead.scrollHeight <= lead.clientHeight + 2) return;
    const more = document.createElement("button");
    more.type = "button"; more.className = "pk-doc-lead-more"; more.textContent = tr("続きを読む");
    more.addEventListener("click", () => { lead.classList.add("is-open"); more.remove(); });
    lead.after(more);
  });
}

// 説明の中の画像・図。README からの相対パスを /pack-doc/<id>/ で読む（tools/packs.py の doc_file）
//   ![説明](shot.png)・![](図.svg) → 画像 / ![図](構成.drawio) → draw.io の図 / ![表](demo.html "480") → 枠の中の HTML（高さは title）/ ```mermaid → 図
async function packDocMedia(body, id) {
  if (!body) return;
  const url = (rel) => `/pack-doc/${encodeURIComponent(id)}/${rel.split("/").map(encodeURIComponent).join("/")}`;
  const jobs = [];
  body.querySelectorAll("img[src]").forEach((im) => {
    const src = im.getAttribute("src");
    if (/^(https?:|data:|\/)/i.test(src) || src.includes("..")) return;
    const rel = src.split("#")[0], title = im.getAttribute("alt") || rel.split("/").pop(), h = parseInt(im.getAttribute("title") || "", 10);
    let box = null;
    if (/\.html?$/i.test(rel)) {
      box = document.createElement("div"); box.className = "md-embed is-html";
      box.innerHTML = `<iframe class="md-embed-frame" sandbox="allow-scripts" referrerpolicy="no-referrer" loading="lazy" src="${esc(url(rel))}" title="${esc(title)}" style="height:${h > 80 ? h : 420}px"></iframe>`;
    } else if (/\.drawio$/i.test(rel)) {
      box = document.createElement("div"); box.className = "md-embed is-drawio";
      const view = document.createElement("div"); view.className = "md-embed-dw"; view.innerHTML = `<div class="sub">${tr("図を描いています…")}</div>`;
      if (h > 80) view.style.minHeight = h + "px";
      box.appendChild(view);
      jobs.push(async () => {
        try {
          const xml = await (await fetch(url(rel))).text();
          const GV = await loadDrawioViewer(); if (!view.isConnected) return;
          const el = document.createElement("div"); el.className = "mxgraph";
          el.dataset.mxgraph = JSON.stringify({ xml, toolbar: "pages zoom", "toolbar-position": "inline", nav: true, resize: true, center: true, "dark-mode": "auto" });
          view.replaceChildren(el); GV.createViewerForElement(el);
        } catch (e) { view.innerHTML = `<div class="sub">${tr("図を描けませんでした: {error}", { error: esc(e?.message || String(e)) })}</div>`; }
      });
    } else { im.src = url(rel); im.loading = "lazy"; im.classList.add("pk-doc-img"); return; }
    const par = im.parentElement;
    if (par?.tagName === "P" && par.childNodes.length === 1) par.replaceWith(box); else im.replaceWith(box);
  });
  jobs.forEach((run) => run());
  const mm = [...body.querySelectorAll("pre > code.language-mermaid")];
  if (!mm.length || typeof loadMermaid !== "function") return;
  try {
    const m = await loadMermaid();
    const dark = (document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
    const cfg = { startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default", fontFamily: getComputedStyle(document.body).fontFamily, htmlLabels: true, flowchart: { htmlLabels: true, padding: 12 } };
    DOCS.mmCfg ||= cfg; m.initialize(cfg);
    const nodes = mm.map((c) => { const d = document.createElement("div"); d.className = "mermaid"; d.dataset.src = c.textContent; d.textContent = c.textContent; c.parentElement.replaceWith(d); return d; });
    await mermaidDraw(m, nodes);
  } catch { mm.forEach((c) => c.parentElement?.classList.add("mermaid-err")); }
}

document.addEventListener("click", (e) => {
  const menu = e.target.closest?.(".pk-manage-menu");
  for (const open of $$(".pk-manage-menu[open]")) {
    if (open !== menu) open.open = false;
    else if (e.target.closest(".pk-manage-options button:not(:disabled)")) {
      open.querySelector("summary").focus();
      open.open = false;
    }
  }
}, true);

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.isComposing || $("dialog[open]")) return;
  const menu = $(".pk-manage-menu[open]");
  if (!menu) return;
  if (menu.contains(document.activeElement)) menu.querySelector("summary").focus();
  menu.open = false;
  e.preventDefault();
  e.stopPropagation();
}, true);

document.addEventListener("click", (e) => {
  const card = e.target.closest?.("[data-pk-doc]"); if (!card) return;
  const parent = e.target.closest("[data-pk-base]");
  if (!parent && e.target.closest("button:not([data-pk-doc-open]),a,input,label,form,.pk-manage-menu")) return;
  e.preventDefault();
  openPackDoc(card, parent);
});

document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-look-detach]"); if (!button) return;
  const p = (D.packs || []).find((x) => x.id === button.dataset.lookDetach); if (!p?.based_on) return;
  if (!(await askOk(tr("今の見た目を保存して「{0}」から切り離しますか？", { 0: lookEdParentName(p.based_on) }),
    { ok: tr("元から切り離す") }))) return;
  button.disabled = true;
  try {
    const res = await api("/api/theme", { action: "detach", id: p.id });
    if (button.closest("#drawer")) closeDrawer();
    D.packs = res.packs; render(false);
    toast(tr("元から切り離しました"), "ok");
  } catch (ex) {
    button.disabled = false;
    toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
  }
});

// アンインストールした自作のパックを戻して入れる（tools/packs.py の restore）
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-pack-restore]"); if (!b) return;
  const p = (D.pack_shelf || []).find((x) => x.id === b.dataset.packRestore); if (!p || !(await packConfirm(p))) return;
  b.disabled = true;
  try { await api("/api/packs", { action: "restore", id: p.id, confirm: true }); location.reload(); }
  catch (ex) { b.disabled = false; toast(tr("保存できませんでした: {error}", { error: ex.message }), "err"); }
});

// マイパックから除く（tools/packs.py の uninstall）。記録（data/pack-store）は残す
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-pack-uninstall]"); if (!b) return;
  const p = (D.packs || []).find((x) => x.id === b.dataset.packUninstall && x.owned); if (!p) return;
  const how = p.official ? "「見つける」からいつでも追加し直せます。"
    : p.source ? "パックのファイルを消します。置き場から入れ直せます。" : "パックのファイルは packs/_uninstalled/ に移し、「見つける」から戻せます。";
  if (!(await askOk(tr("「{0}」を外しますか？", { 0: packDisplayName(p) }) + "\n" + tr(how) + tr("記録は残ります。"),
    { ok: tr("外す"), danger: true }))) return;
  if (b.closest("#drawer")) closeDrawer();
  b.disabled = true;
  try {
    const res = await api("/api/packs", { action: "uninstall", id: p.id });
    if (packAssetsChanged(res.packs)) { packReload(); return; }
    D.packs = res.packs; D.pack_shelf = res.pack_shelf;
    applyNav(); render(false);
    toast(tr("「{0}」を外しました", { 0: packDisplayName(p) }));
  } catch (ex) { b.disabled = false; toast(tr("保存できませんでした: {error}", { error: ex.message }), "err"); }
});

let packSearchQuery = "";

function filterPackCards(root) {
  const results = root.querySelector(".pk-discovery");
  if (!results) return;
  const normalize = text => text.normalize("NFKC").toLocaleLowerCase(uiLocale());
  const terms = normalize(packSearchQuery).trim().split(/\s+/).filter(Boolean);
  let count = 0;
  const filtering = terms.length > 0 || packCategory !== "all";
  for (const box of results.querySelectorAll(".pk-curated")) box.hidden = filtering;
  results.classList.toggle("is-filtering", filtering);   // 絞り込みの間は、種類ごとの棚を一覧（格子）に   // おすすめ枠・注目・棚は絞り込みの間は隠す
  for (const card of results.querySelectorAll("[data-pk-doc]")) {
    if (card.closest(".pk-curated")) continue;
    const text = normalize(Array.from(card.querySelectorAll(".pk-title, .pk-description, .pk-dev-name"), el => el.textContent).join(" "));
    const category = packCategory === "all" || card.dataset.pkCategory === packCategory;
    card.hidden = !category || !terms.every(term => text.includes(term)) || (card.classList.contains("pk-feature") && packCategory !== "all");
    if (!card.hidden) count++;
  }
  for (const section of results.querySelectorAll(".pk-section:not(.pk-curated)")) {
    section.hidden = (terms.length > 0 || packCategory !== "all") && !section.querySelector(".pk-card:not([hidden]), .pk-catalog-feedback");
  }
  root.querySelector("[data-pk-search-clear]").hidden = !packSearchQuery;
  const status = root.querySelector(".pk-search-status");
  if (!terms.length) status.textContent = "";
  else if (SERVED && (!PACK_CAT.loaded || PACK_CAT.pending) && !count) status.textContent = tr("読み込み中…");
  else status.textContent = count ? tr("{0}件", { 0: count }) : tr("一致するパックが見つかりません。");
}

function packsAfter({ el, quiet }) {
  if (!quiet && !packManageOpen() && !packCreateOpen()) packCatalogLoad();
  filterPackCards(el);
  if (packManageOpen()) planShelfReveal(el);
}

document.addEventListener("input", (e) => {
  if (e.target.id !== "packSearch") return;
  packSearchQuery = e.target.value;
  filterPackCards(e.target.closest(".pk-wrap"));
});

document.addEventListener("click", (e) => {
  const clear = e.target.closest?.("[data-pk-search-clear]");
  if (!clear) return;
  const search = $("#packSearch");
  search.value = "";
  search.focus();
  packSearchQuery = "";
  filterPackCards(clear.closest(".pk-wrap"));
});

function viewPacks() {
  const packs = D.packs || [];
  const official = packs.filter((p) => p.official);
  const manage = packManageOpen(), create = packCreateOpen();
  return `<div class="pk-wrap">
    <header class="pk-toolbar">
      <nav class="pk-tabs" aria-label="${tr("パックの表示")}">
        <a href="#/packs"${manage || create ? "" : ' aria-current="page"'}>${tr("見つける")}</a>
        <a href="${PACK_MANAGE_URL}"${manage ? ' aria-current="page"' : ""}>${tr("マイパック")}</a>
        <a href="${PACK_CREATE_URL}"${create ? ' aria-current="page"' : ""}>${tr("作る")}</a>
      </nav>
      ${packCommunity.entry(null,create?"author":"board")}
      ${manage || create ? "" : `<div class="pk-search" role="search">
        <label for="packSearch">${I.search}<span class="pk-sr-only">${tr("パックを検索")}</span></label>
        <input type="search" id="packSearch" value="${esc(packSearchQuery)}" placeholder="${tr("パックを検索")}" autocomplete="off">
        ${xBtn("data-pk-search-clear hidden", tr("検索をクリア"))}
      </div>`}
    </header>
    ${create ? packCreate(official, packs.filter((p) => !p.official)) : manage ? packManage(official, packs.filter((p) => !p.official)) : `
      <p class="pk-search-status" role="status"></p>
      <div class="pk-discovery">${packDiscover(official)}</div>`}
  </div>`;
}

// 本体の外のパックを入れる前の確認（権限と、PC で動くもの）
// ai_text（「【skills/x/SKILL.md】\n本文」のつながり）を、ファイルごとの {path, name, description, body} に分ける
function packAiDocs(text) {
  return String(text || "").split(/^【(.+?)】\n/m).slice(1).reduce((out, x, i, a) => {
    if (i % 2) return out;
    let body = (a[i + 1] || "").trim(), name = "", description = "";
    const fm = body.match(/^---\n([\s\S]*?)\n---\n?/);
    if (fm) {
      name = (fm[1].match(/^name:\s*(.+)$/m) || [])[1] || "";
      description = (fm[1].match(/^description:\s*(.+)$/m) || [])[1] || "";
      body = body.slice(fm[0].length).trim();
    }
    body = body.replace(/^#\s+[^\n]*\n+/, "");   // 先頭の大見出しは名前と重なるので省く
    out.push({ path: x, name: name || x, description, body });
    return out;
  }, []);
}

// 本体の外のパックを入れる前の確認。権限・動くものを並べ、AI への指示は資料として読める形で出す
// The full AI instructions and the lines pack_lint marks (docs/pack-safety.md ①). Falls back to the short text in D.packs.
async function packAiReview(packs) {
  const got = await Promise.all(packs.map((x) => api("/api/packs", { action: "ai-review", id: x.id }).catch(() => null)));
  return {
    text: packs.map((x, i) => got[i]?.text ?? x.ai_text ?? "").filter(Boolean).join("\n"),
    findings: got.flatMap((r, i) => (r?.findings || []).map((f) => ({ ...f, pack: packs[i].name }))),
  };
}

function packAiFindings(findings) {
  if (!findings.length) return "";
  const danger = findings.some((f) => f.level === "error");
  const rows = findings.map((f) => `<li class="pk-cf-flag ${f.level === "error" ? "err" : "warn"}">
    <b>${tr(f.level === "error" ? "危ない" : "注意")}</b><span>${esc(tr(f.what))}</span><code>${esc(f.file)}:${f.line}</code>
    ${f.text ? `<q>${esc(f.text)}</q>` : ""}</li>`).join("");
  return `<div class="pk-cf-flags${danger ? " danger" : ""}" role="${danger ? "alert" : "note"}">
    <p>${tr(danger ? "秘密を読ませる・外へ送らせる・承認を外させるような指示が見つかりました。下の行を読んでから決めてください。"
      : "念のため確かめてほしい行があります。")}</p><ul>${rows}</ul>
    ${danger ? `<label class="pk-cf-ack"><input type="checkbox" data-pk-ack> ${tr("危ない所を読み、それでも入れる")}</label>` : ""}</div>`;
}

async function packConfirm(p) {
  // Features that come along are approved together: their permissions, programs and AI instructions are listed too.
  const parts = p.linked_features || [];
  const all = (key) => [...new Set([p, ...parts].flatMap((x) => x[key] || []))];
  const review = p.official ? { text: "", findings: [] } : await packAiReview([p, ...parts]);
  const aiText = review.text;
  const li = (xs) => xs.length ? `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : `<p class="pk-cf-none">${tr("なし")}</p>`;
  const docs = packAiDocs(aiText).map((d, i) => `<details class="pk-cf-doc"${i ? "" : " open"}>
    <summary><b>${esc(d.path.startsWith("skills/") ? tr("スキル") + " · " + d.name : tr("ルール"))}</b>${d.description ? `<span>${esc(d.description)}</span>` : ""}</summary>
    <div class="md-body">${DOMPurify.sanitize(marked.parse(d.body, { gfm: true }))}</div></details>`).join("");
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask pk-confirm";
    dlg.innerHTML = `<form method="dialog">
      <div class="pk-cf-head">${packIcon(p.id, p.icon)}<div><h3>${esc(tr("{0} を入れますか？", { 0: p.name }))}</h3>
        <p class="pk-cf-lead">${tr(p.code_fork ? "この PC で作ったコード派生です。本体と同じ権限で動きます。元のパックと切り替えて使います。" : "本体の外のパックです。画面は枠の中で動き、本体の画面・秘密・ファイルには触れません。")}</p></div></div>
      ${p.source ? `<p class="pk-cf-src">${tr("出どころ")} · <code>${esc(p.source)}</code></p>` : ""}
      ${parts.length ? `<p class="pk-cf-src">${tr("一緒に使うパック")} · ${parts.map((x) => esc(x.name)).join("・")}</p>` : ""}
      <div class="pk-cf-grid">
        <section><h4>${tr("申告している権限")}</h4>${li(all("permissions").map((x) => tr(PACK_PERM[x] || x)))}</section>
        <section><h4>${tr("動くもの")}</h4>${li(all("runs"))}</section>
      </div>
      ${docs || review.findings.length ? `<section><h4>${tr("AI への指示")}</h4><p class="pk-cf-note">${tr("入れると AI が読みます。外に送らせるなど、おかしな頼みが無いか確かめてください。")}</p>${packAiFindings(review.findings)}${docs}</section>` : ""}
      ${askActions(tr("入れる"))}
    </form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener("close", () => { const v = dlg.returnValue === "ok"; dlg.remove(); resolve(v); });
    const ack = dlg.querySelector("[data-pk-ack]"), ok = dlg.querySelector("button[value=ok]");
    if (ack && ok) { ok.disabled = true; ack.addEventListener("change", () => { ok.disabled = !ack.checked; }); }
    dlg.showModal(); dlg.querySelector("button[value=cancel]").focus();
  });
}

document.addEventListener("change", async (e) => {
  const sw = e.target.closest?.("[data-pack]"); if (!sw) return;
  const id = sw.dataset.pack, on = sw.checked, p = (D.packs || []).find((x) => x.id === id);
  let confirm = false;
  if (on && p && !p.official) {
    confirm = await packConfirm(p);
    if (!confirm) { sw.checked = false; return; }
  }
  await savePackToggle(p, on, confirm, sw);
});

document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-pack-install]");
  if (!button) return;
  const p = D.packs.find((item) => item.id === button.dataset.packInstall);
  if (!p) return;
  if (!p.official) {   // a workspace feature used through a parent: choosing it directly is confirmed like any other
    if (!p.direct) packConfirm(p).then((ok) => { if (ok) savePackToggle(p, true, true, button); });
  } else if (!(p.kind === "feature" ? p.direct : p.enabled)) savePackToggle(p, true, false, button);
});

async function savePackToggle(p, on, confirm, control) {
  if (control.closest?.("#drawer")) closeDrawer();
  const keepStore = !location.hash && route() === "packs";
  control.disabled = true;
  try {
    const res = await api("/api/packs", { id: p.id, enabled: on, confirm });
    if (keepStore) history.replaceState(history.state, "", "#/packs");
    // Carry the install result across the reload needed for new scripts and styles.
    const addedId = on && control.hasAttribute("data-pack-install") && !(p.official && p.owned) ? p.id : null;
    if (packAssetsChanged(res.packs)) {
      packReload(addedId);
      return;
    }
    D.packs = res.packs;
    applyNav();
    render(false);
    if (addedId) return packAddedToast(addedId);
    toast(tr(on ? "「{0}」を追加しました" : "「{0}」を外しました", { 0: packDisplayName(p) }));
  } catch (ex) {
    if (control.type === "checkbox") control.checked = !on;
    control.disabled = false;
    toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
  }
}
