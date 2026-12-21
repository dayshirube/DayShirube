/* The app update card at the top of the screen (Mac release; the server side is tools/mac_update.py).
 * The Windows app and the release ZIP get the first step only: the news and a link to the download (tools/update_notice.py).
 * A git checkout hears about security updates only, with a button that copies the git command.
 * One card lives through the whole update and changes shape: available → download → signature check → waiting for chats
 * → install → done. Only what changed is touched, so the ring and the steps move on from where they were.
 * server-update.js decides when to show it and owns the place on screen (SRVUP); app-update.css draws the motion. */
"use strict";

const APPUP = { data: null, requested: false, poll: 0, busy: false };
const APP_UPDATE_WORKING = ["downloading", "verifying", "waiting", "installing"];
const APP_UPDATE_STEPS = { downloading: "ダウンロード", verifying: "署名の確認", waiting: "チャット待ち", installing: "入れ替え" };

function appUpdateState(state) {
  const key = (s) => s ? `${s.phase === "available"}:${!!s.security}:${!!s.command}:${s.version || ""}:${s.previous || ""}:${APP_UPDATE_WORKING.includes(s.phase)}` : "";
  const changed = key(state) !== key(APPUP.data);
  APPUP.data = state;
  if (changed) { refreshDeveloperViews(); renderChrome(); }   // the sidebar keeps a security update in view
}

// A found update that fixes a security problem ("security" in app/releases/index.json of a newer version)
const appUpdateSecurity = () => !!APPUP.data?.security && !!APPUP.data.version && !APP_UPDATE_WORKING.includes(APPUP.data.phase);
const APP_UPDATE_REMIND = 24 * 60 * 60 * 1000;   // "Later" on a security update lasts a day

// The button that updates. Where the app cannot replace itself (tools/update_notice.py) it opens the download page,
// or copies the command in a git checkout.
function appUpdateGo(cls, label, up = APPUP.data) {
  return up?.command ? `<button class="${cls}" type="button" data-app-update-copy>${I.copy}${tr("コマンドをコピー")}</button>`
    : up?.page ? `<a class="${cls}" href="${esc(up.page)}" target="_blank" rel="noopener noreferrer" data-app-update-page>${label}</a>`
    : `<button class="${cls}" type="button" data-app-update-install>${label}</button>`;
}

// Settings → About and Developer. A found version stays here after the card is closed.
function appUpdateButton() {
  const up = APPUP.data;
  if (!up || (up.command && up.phase !== "available")) return "";   // git: nothing to check by hand
  return up.phase === "available"
    ? appUpdateGo("btn sm primary", `${I.refresh}${esc(tr("{0} に更新する", { 0: up.version }))}`)
    : `<button class="btn sm" type="button" data-app-update-check>${I.refresh}${tr("アプリの更新を確認")}</button>`;
}

// Settings → About: back to the version before the last update (kept by tools/mac_update.py)
function appRestoreRow() {
  const up = APPUP.data;
  if (!up?.previous || APP_UPDATE_WORKING.includes(up.phase)) return "";
  return `<button type="button" class="set-agent set-about-link" data-app-restore>${I.undo}<span>${esc(tr("前の版（{0}）に戻す", { 0: up.previous }))}</span>${I.arrow}</button>`;
}

const appUpdateClose = () => `<button class="icon-btn sm" type="button" data-srv-hide title="${tr("閉じる")}" aria-label="${tr("閉じる")}">${I.x}</button>`;

function appUpdateCard(key, { phase, headline, message, acts = "", progress = null }) {
  if (SRVUP.hidden === key) return srvUpHide();
  let el = SRVUP.el;
  if (!el?.classList.contains("upc")) {
    srvUpHide();
    el = SRVUP.el = document.createElement("div");
    el.className = "srv-update upc";
    el.setAttribute("role", "status");
    el.innerHTML = `<span class="upc-edge" aria-hidden="true"></span>
      <div class="upc-badge">
        <svg class="upc-ring" viewBox="0 0 64 64" aria-hidden="true"><circle class="upc-track" cx="32" cy="32" r="29"/><circle class="upc-arc" cx="32" cy="32" r="29" pathLength="100"/></svg>
        <span class="upc-face" aria-hidden="true"><img src="brand/bridge-64.png" alt="" width="38" height="38"><i class="upc-scan"></i></span>
        <span class="upc-shield" aria-hidden="true">${I.shield}</span>
        <span class="upc-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12 5 5L20 7" pathLength="100"/></svg></span>
      </div>
      <div class="upc-copy"><strong></strong><span></span></div>
      <span class="upc-percent" aria-hidden="true"></span>
      <div class="upc-acts"></div>
      <div class="upc-steps-fold"><ol class="upc-steps">${Object.entries(APP_UPDATE_STEPS).map(([k, label]) => `<li data-step="${k}"><i aria-hidden="true"></i><span>${esc(tr(label))}</span></li>`).join("")}</ol></div>`;
    topNoticeStack().append(el);
  }
  SRVUP.html = "";
  el.dataset.key = key;
  el.dataset.phase = phase;
  appUpdateText(el.querySelector(".upc-copy strong"), headline);
  appUpdateText(el.querySelector(".upc-copy span"), message);
  const actsEl = el.querySelector(".upc-acts");
  if (actsEl.dataset.html !== acts) { actsEl.dataset.html = acts; actsEl.innerHTML = acts; }

  const at = phase === "done" ? APP_UPDATE_WORKING.length : APP_UPDATE_WORKING.indexOf(phase);
  el.querySelectorAll(".upc-steps li").forEach((li, i) => {
    li.className = i < at ? "done" : i === at ? "on" : "";
    li.toggleAttribute("aria-current", i === at);
    if (i === at) li.setAttribute("aria-current", "step");
  });

  const value = Number.isFinite(progress) ? Math.max(0, Math.min(100, Math.round(progress))) : null;
  const badge = el.querySelector(".upc-badge"), percent = el.querySelector(".upc-percent");
  el.style.setProperty("--up-progress", value ?? (phase === "available" || phase === "error" || phase === "news" ? 0 : 100));
  percent.textContent = value === null ? "" : `${value}%`;
  if (phase === "done" || at < 0) ["role", "aria-label", "aria-valuenow"].forEach((a) => badge.removeAttribute(a));
  else {
    badge.setAttribute("role", "progressbar");
    badge.setAttribute("aria-label", message);
    if (value === null) badge.removeAttribute("aria-valuenow"); else badge.setAttribute("aria-valuenow", String(value));
  }
  return el;
}

// Replace a line of the card; the new one rises in where the old one was
function appUpdateText(el, text) {
  if (el.textContent === text) return;
  const first = !el.textContent;
  el.textContent = text;
  if (!first && !MOTION_REDUCE.matches) el.animate([{ opacity: 0, transform: "translateY(7px)", filter: "blur(3px)" }, { opacity: 1, transform: "none", filter: "none" }], { duration: 380, easing: "cubic-bezier(.2,.8,.2,1)" });
}

function appUpdateNotice(state, close) {
  appUpdateState(state);
  if (!state) return srvUpHide();
  const { phase, error, current, version, progress, restoring } = state;
  const working = APP_UPDATE_WORKING.includes(phase);
  if (working || (phase === "checking" && APPUP.requested)) {
    if (!APPUP.poll) APPUP.poll = setTimeout(() => { APPUP.poll = 0; srvUpCheck(); }, phase === "downloading" ? 700 : 1500);
  }
  if (phase === "current" && APPUP.requested) toast(tr("DayShirube は最新版です"));
  if (phase === "error" && error === "check" && APPUP.requested) toast(tr("アプリの更新情報を確認できませんでした"), "err");
  const asked = APPUP.requested;
  if (phase !== "checking") APPUP.requested = false;
  // A background check must not dismiss a skipped version reopened from the sidebar.
  if (phase === "available" && state.skipped && !asked && SRVUP.el?.dataset.reopened !== version) return srvUpHide();
  if (!working && phase !== "available" && !(phase === "error" && error === "install" && version)) return srvUpHide();

  const security = phase === "available" && !!state.security, key = `app:${phase}:${version}`;
  if (security && SRVUP.hidden === key && Date.now() - SRVUP.hiddenAt > APP_UPDATE_REMIND) SRVUP.hidden = "";

  const headline = security ? tr("安全のための更新があります") : restoring ? (working ? tr("前の版に戻しています") : tr("前の版に戻せませんでした")) : working ? tr("DayShirube を更新中") : phase === "error" ? tr("DayShirube を更新できませんでした") : tr("DayShirube の新しい版があります");
  const message = {
    downloading: tr("更新ファイルをダウンロードしています。"),
    verifying: restoring ? tr("前の版の署名と公証を確認しています。") : tr("更新ファイルの署名と公証を確認しています。"),
    waiting: restoring ? tr("実行中のチャットなどが終わると、前の版に戻します。") : tr("実行中のチャットなどが終わると、更新を適用します。"),
    installing: restoring ? tr("入れ替えています。まもなく再起動します。") : tr("更新を適用しています。まもなく再起動します。"),
    error: tr("時間をおいてもう一度お試しください。"),
  }[phase] || (state.command ? tr("安全上の問題を直した版です。git pull で {0} に更新してください。", { 0: version }) : state.setup ? (security ? tr("安全上の問題を直した版です。ダウンロードしたファイルを開いて更新してください。") : tr("{0} のファイルをダウンロードして開くと、更新できます。", { 0: version }))
    : security ? tr("安全上の問題を直した版です。早めに更新してください。") : tr("{0} から {1} へ更新できます。", { 0: current, 1: version }));
  const go = phase === "available" ? appUpdateGo("btn sm primary", tr(state.page ? "ダウンロードページを開く" : "更新する"), state) : "";
  const acts = working ? "" : security ? `<button class="btn sm" type="button" data-srv-hide>${tr("あとで")}</button>${go}` : `${phase === "available" ? `<a class="btn sm" href="${releaseHref(version)}" data-release-open data-app-update-read>${tr("変更点を見る")}</a>` : ""}
    ${go || `<button class="btn sm primary" type="button" ${restoring ? "data-app-restore" : "data-app-update-install"}>${tr("もう一度試す")}</button>`}${close || appUpdateClose()}`;
  const card = appUpdateCard(key, { phase, headline, message, acts, progress: phase === "downloading" ? progress : null });
  if (card && asked && phase === "available" && state.skipped) card.dataset.reopened = version;
  card?.classList.toggle("restoring", !!restoring);   // nothing to download
  card?.classList.toggle("security", security);
}

// The new version is running; this page is still the old one until it reloads.
function appUpdateDone(version, from, restored = false) {
  const key = "done:app:" + version, again = SRVUP.el?.dataset.key === key;
  const el = appUpdateCard(key, { phase: "done", headline: restored ? tr("DayShirube {0} に戻しました", { 0: version }) : tr("DayShirube {0} に更新しました", { 0: version }),
    message: tr("再読み込みで切り替わります。"),
    acts: `${restored ? "" : `<button class="btn sm" type="button" data-app-update-notes="${esc(version)}">${tr("変更点を見る")}</button>`}<button class="btn sm primary" type="button" data-srv-reload>${I.refresh}${tr("再読み込み")}</button>${appUpdateClose()}` });
  if (!el || again || restored || MOTION_REDUCE.matches) return;
  const head = el.querySelector(".upc-copy strong"), at = head.textContent.indexOf(version);
  if (from && at >= 0) {   // the number rolls over from the old version
    const number = head.firstChild.splitText(at); number.splitText(version.length);
    motionRoll(number, from);
  }
  const burst = document.createElement("span");
  burst.className = "upc-burst"; burst.setAttribute("aria-hidden", "true");
  burst.innerHTML = Array.from({ length: 18 }, (_, i) => `<i style="--a:${i * 20 + (i % 3) * 6}deg;--d:${46 + (i * 29) % 44}px;--w:${(i * 37) % 120}ms;--c:${i % 4}"></i>`).join("");
  el.querySelector(".upc-badge").append(burst);
  setTimeout(() => burst.remove(), 1800);
}

// The first start on a new version (release-notes.js)
function appUpdateNews(x) {
  appUpdateCard("news:" + x.version, { phase: "news", headline: tr("DayShirube {0} になりました", { 0: x.version }), message: x.title,
    acts: `<a class="btn sm primary" href="${releaseHref(x.version)}" data-release-open data-app-update-read>${tr("変更点を見る")}</a>${appUpdateClose()}` });
}

async function appUpdateAction(action) {
  if (APPUP.busy) return;
  APPUP.busy = true;
  SRVUP.hidden = "";
  if (action === "check") {
    APPUP.requested = true;
    if (SRVUP.el?.dataset.key?.startsWith("news:")) srvUpHide();
    closeDrawer();
    toast(tr("アプリの更新を確認しています…"));
  }
  try {
    const state = await api("/api/app-update", { action, version: action === "restore" ? APPUP.data?.previous : APPUP.data?.version });
    appUpdateNotice(state);
    if (action === "check") await srvUpCheck();
  } catch {
    APPUP.requested = false;
    toast(action === "restore" ? tr("前の版に戻せませんでした") : tr("アプリの更新を開始できませんでした"), "err");
  } finally {
    APPUP.busy = false;
  }
}

async function appRestoreAsk() {
  const version = APPUP.data?.previous;
  if (!version) return;
  const ok = await askOk(`${tr("DayShirube {0} に戻しますか？", { 0: version })}\n${tr("予定・タスク・メモなどのデータはそのままです。新しい版で増えた機能は使えなくなります。")}`, { ok: tr("戻す") });
  if (ok) appUpdateAction("restore");
}

document.addEventListener("click", (e) => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return;
  if (el.closest("[data-app-update-show]")) { SRVUP.hidden = ""; APPUP.requested = true; appUpdateNotice(APPUP.data); return; }
  if (el.closest("[data-app-restore]")) { appRestoreAsk(); return; }
  if (el.closest("[data-app-update-check]")) { appUpdateAction("check"); return; }
  if (el.closest("[data-app-update-copy]")) { copyText(APPUP.data?.command || "", tr("コマンドをコピーしました。ターミナルに貼り付けて実行してください")); return; }
  if (el.closest("[data-app-update-install]")) { appUpdateAction("install"); return; }
  if (el.closest("[data-app-update-read]")) { SRVUP.hidden = SRVUP.el?.dataset.key || ""; srvUpHide(); return; }   // the article has its own update button
  const notes = el.closest("[data-app-update-notes]");
  if (notes) { location.hash = releaseHref(notes.dataset.appUpdateNotes); location.reload(); }   // the article of the new version is read by the new page
});
