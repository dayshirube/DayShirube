/* スマホでパックの HTML を開く。PC と同じ隔離枠と保存先を使う。 */
"use strict";

function mScreenPacks() {
  return (D?.packs || []).filter(pack => pack.enabled && !pack.error && pack.screens?.length);
}

function mPackTabs() {
  const fallback = "M4 7h16v13H4zM4 11h16M9 7V4h6v3";
  return mScreenPacks().flatMap(pack => pack.screens.map(screen => [
    `pack:${pack.id}:${screen.route}`,
    { pack: pack.id, title: screen.title, file: screen.file,
      icon: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${esc(pack.icon || fallback)}"/></svg>` },
  ]));
}

function mRenderPack(view, tab) {
  const src = `pack-frame/${encodeURIComponent(tab.pack)}/${tab.file.split("/").map(encodeURIComponent).join("/")}`;
  if (view.querySelector(".m-pack-frame")?.getAttribute("src") === src) return;
  document.body.classList.remove("m-immersive");   // 別のパックに替えたら、集中モードは解く
  view.innerHTML = `<iframe class="m-pack-frame" name="dayshirube-lang=${uiLanguage}" data-pack-frame="${esc(tab.pack)}" sandbox="allow-scripts" allow="clipboard-write; screen-wake-lock *"
    src="${esc(src)}" title="${esc(tr(tab.title))}" referrerpolicy="no-referrer"></iframe>`;
}

async function mPackDraft(args, _id, frame) {
  const text = args?.text;
  if (typeof text !== "string" || !text.trim() || text.length > 4000) throw Error(tr("下書きは1〜4000文字で指定してください"));
  if (args.choosePhotos) throw Error(tr("写真はチャットの入力欄から添付してください"));
  if (document.querySelector(".ds-modal")) return false;
  const title = tr("「{0}」の依頼文を新しいチャットの下書きに入れますか？", { 0: frame.title });
  if (!await DSUI.confirm(title, { body: text, ok: tr("下書きに追加") }) || !frame.isConnected) return false;
  if (!chatDraft(text, { open: false })) return false;
  toast(tr("依頼文を下書きに追加しました"), { label: tr("チャットを開く"), run: () => mSwitchTab("chat") });
  return true;
}

async function mPackReference(args, _id, frame) {
  if (document.activeElement !== frame || !navigator.userActivation?.isActive) throw Error(tr("資料リンクを押してください"));
  const target = args?.target;
  if (typeof target !== "string" || target.length > 4096) throw Error(tr("リンク先を確認してください"));
  if (/^chat:[\w-]+$/.test(target)) {
    mSwitchTab("chat");
    await openSession(target.slice(5));
    return true;
  }
  if (/^https?:\/\//i.test(target)) {
    const url = new URL(target);
    const label = url.host;
    // Show the address before leaving: a pack could put what it has read into the URL.
    openSheet(`<div class="m-sheet-head"><b>${esc(label)}</b><button class="m-icon" data-sheet-close aria-label="${esc(tr("閉じる"))}">${IC.x}</button></div>
      <div class="m-sheet-body m-weblink"><p>${esc(url.href)}</p><a class="m-btn" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(tr("ブラウザで開く"))}</a></div>`, label);
    return true;
  }
  if (!/^(?:\/(?!\/)|[a-z]:[\\/])/i.test(target)) throw Error(tr("資料の絶対パスを指定してください"));
  await openMDoc(target);
  return true;
}

listenPackBroker("iframe.m-pack-frame", id => mScreenPacks().find(pack => pack.id === id), {
  "tasks.list": ["tasks", args => {
    if (args?.projectIds !== undefined && !Array.isArray(args.projectIds)) throw Error(tr("大枠を一覧で指定してください"));
    const ids = args?.projectIds && new Set(args.projectIds);
    return tasks().filter(task => !ids || ids.has(task.proj.id)).map(task => ({
      id: task.id, title: task.title, status: task.status, priority: task.priority || "", due: task.due || null,
      next_action: task.next_action || "", project: { id: task.proj.id, name: task.proj.name },
    }));
  }],
  "projects.list": ["tasks", () => (D.projects || []).map(({ id, name, color }) => ({ id, name, color }))],
  "ui.openTask": ["tasks", args => { if (!taskById(args?.id)) return false; openTask(args.id); return true; }],
  "chat.draft": [null, mPackDraft],
  "ui.openReference": [null, mPackReference],
  "ui.toast": [null, args => { toast(String(args?.text || "").slice(0, 200)); return true; }],
  "ui.style": [null, packFrameStyle],
  // 集中モード: 下のタブと AI のボタンを隠す（on: false で戻す）。いま見えている枠からだけ。ほかの画面に移ると本体が戻す
  "ui.immersive": [null, (args, id, frame) => {
    const on = !!args?.on && frame.isConnected && document.querySelector(".m-pack-frame") === frame;
    document.body.classList.toggle("m-immersive", on);
    return on;
  }],
  // この時刻にスマホへ知らせる（同じ tag は置き換え。at: null で取り消す）。PC の入口が送る（tools/webpush.py）
  "notify.at": [null, async (args, id) => {
    const tag = String(args?.tag || "").slice(0, 40);
    if (!tag) throw Error("tag が要ります");
    await api("api/push/schedule", { tag: `${id}:${tag}`, at: args?.at ?? null, title: String(args?.title || "").slice(0, 80), body: String(args?.body || "").slice(0, 200) });
    return true;
  }],
  ...packStoreBroker("/api/mobile-pack-store"),
});
