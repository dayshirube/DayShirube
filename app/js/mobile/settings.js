/* スマホの設定。接続の確認と、この端末で使う表示設定の入口。 */
"use strict";

let mConnection = null;
let mConnectionState = "確認中…";
let mCheckingConnection = false;

// The DayShirube mobile app (Capacitor shell) appends this to its user agent.
const mAppPlatform = (/DayShirubeApp\/(ios|android)/.exec(navigator.userAgent) || [])[1] || "";
// Local origin of the app's bundled launcher; "?pick" shows the entry picker.
// Through DayShirube Cloud the user is signed in, so "signed=1" lets the launcher
// skip the sign-in page of the next official entry.
const mAppLauncher = ({ ios: "capacitor://localhost/?pick", android: "https://localhost/?pick" }[mAppPlatform] || "")
  .replace(/.+/, (url) => url + (/(^|\.)dayshirube\.com$/.test(location.hostname) ? "&signed=1" : ""));

function viewMobileSettings() {
  const row = (label, value) => `<div class="m-nav-row"><dt>${esc(tr(label))}</dt><dd>${esc(value)}</dd></div>`;
  const size = { small: "小さめ", normal: "標準", large: "大きめ", xlarge: "特大" };
  const device = mConnection?.registered
    ? (mConnection.device ? tr("{name}（登録済み）", { name: mConnection.device }) : tr("登録済み"))
    : tr("ローカル接続（登録不要）");
  const checking = mConnectionState === "確認中…";
  const connected = mConnectionState === "接続中";
  const badge = checking ? "" : connected ? " st-done" : " over";
  const site = uiLanguage === "en" ? "https://dayshirube.com/" : "https://dayshirube.com/ja/";
  const links = [
    ["マイページ", "/mypage"],
    ["公式サイト", site],
    ["プライバシーポリシー", site + "privacy"],
    ["利用規約", site + "terms"],
    ["お問い合わせ", site + "privacy#p10"],
  ];
  const version = mConnection?.version ? " · " + tr("バージョン {0}", { 0: mConnection.version }) : "";

  return `<div class="m-settings">
    <header class="m-nav-head m-settings-head">
      <button type="button" class="m-icon" data-open-tab="more" aria-label="${esc(tr("その他に戻る"))}">${IC_BACK}</button>
      <h1 tabindex="-1">${esc(tr("設定"))}</h1>
    </header>
    <section aria-labelledby="m-settings-connection">
      <h2 class="m-panel-head" id="m-settings-connection">${esc(tr("接続"))}</h2>
      <div class="m-panel">
        <div class="m-nav-row m-settings-summary">
          <div class="m-settings-tonal" aria-hidden="true">${IC.building}</div>
          <div class="m-settings-summary-text" role="status">
            <b>${esc(mConnection?.computer || tr("接続先 PC"))}</b>
            <small class="badge${badge}">${esc(tr(mConnectionState))}</small>
          </div>
          <button type="button" class="m-icon" data-check-connection aria-label="${esc(tr("接続を確認"))}" ${checking ? "disabled" : ""}>${IC.refresh}</button>
        </div>
        <dl class="m-settings-details">${row("この端末", mConnection ? device : "—")}</dl>
        ${mAppLauncher ? `<a class="m-nav-row m-settings-link" href="${esc(mAppLauncher)}" data-change-entry>
          <span>${esc(tr("接続先を変える"))}</span>${IC_BACK}
        </a>` : ""}
      </div>
    </section>
    ${mAccountSection()}
    ${mPushSection()}
    <section aria-labelledby="m-settings-display">
      <h2 class="m-panel-head" id="m-settings-display">${esc(tr("見た目"))}</h2>
      <div class="m-panel">
        <dl class="m-settings-details">${row("文字の大きさ", D?.ui ? tr(size[D.ui.text_size] || "標準") : "—")}</dl>
        <button type="button" class="m-nav-row m-settings-link" data-edit-tabs>
          <span>${esc(tr("下タブを編集"))}</span>${IC_BACK}
        </button>
      </div>
    </section>
    <section aria-labelledby="m-settings-about">
      <h2 class="m-panel-head" id="m-settings-about">${esc(tr("アプリ情報"))}</h2>
      <div class="m-panel">
        <div class="m-nav-row m-settings-summary">
          <div class="m-settings-tonal" aria-hidden="true">${IC.spark}</div>
          <div class="m-settings-summary-text"><b>DayShirube</b><small>${esc(tr({ ios: "iOS アプリ", android: "Android アプリ" }[mAppPlatform] || "Web 版") + version)}</small></div>
        </div>
        ${links.map(([label, href]) => `<a class="m-nav-row m-settings-link" href="${href}" target="_blank" rel="noopener noreferrer">
          <span>${esc(tr(label))}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 5h6v6m0-6-9 9"/><path d="M19 14v5H5V5h5"/></svg>
        </a>`).join("")}
      </div>
    </section>
  </div>`;
}

function mAccountSection() {
  let url;
  try { url = new URL(mConnection?.cloud_url); }
  catch { return ""; }
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== "https:" && !local)) return "";
  const links = [
    // The iOS app may not link to purchases outside in-app purchase (App Store 3.1.1).
    ...(mAppPlatform === "ios" ? [] : [["プランと利用状況", "/billing"]]),
    // While the free trial is closed, the consent page only says that it is not available.
    ...(mConnection.trial_open ? [["AI のデータ送信（無料試用の同意）", "/ai/trial/consent"]] : []),
    ["ログアウト", "/auth/logout"],
    ["退会", "/account/delete"],
  ];
  return `<section aria-labelledby="m-settings-account">
    <h2 class="m-panel-head" id="m-settings-account">${esc(tr("アカウント"))}</h2>
    <div class="m-panel">
      ${links.map(([label, path]) => `<a class="m-nav-row m-settings-link" href="${esc(url.origin + path)}">
        <span>${esc(tr(label))}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      </a>`).join("")}
    </div>
  </section>`;
}

// ================= 通知（PC の入口から、このスマホに知らせを送る。tools/webpush.py・sw.js） =================
let mPush = { state: "", busy: false };   // state: "" 未確認・on・off・denied・pwa（ホーム画面から開けば使える）・none（使えない）・local（PC で開いている）・nocloud（アプリだが PC が Cloud につながっていない）
const mPushIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
// Inside the DayShirube iOS app, Web Push does not work; the app registers with APNs itself
// (native plugin "AppPush", repo dayshirube-mobile) and the PC sends through DayShirube Cloud (tools/apppush.py).
const mAppPush = () => window.Capacitor?.Plugins?.AppPush;

async function mPushCheckApp(push) {
  try {
    if ((await push.status()).permission === "denied") return mPush.state = "denied";
    const { on, cloud } = await api("api/push/key");
    mPush.state = on ? "on" : cloud ? "off" : "nocloud";
  } catch { mPush.state = "none"; }
  return mPush.state;
}

async function mPushCheck() {
  if (mAppPush()) return mPushCheckApp(mAppPush());
  if (location.port === "8765" || location.hostname === "localhost") return mPush.state = "local";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return mPush.state = mPushIos() && !navigator.standalone ? "pwa" : "none";
  }
  if (Notification.permission === "denied") return mPush.state = "denied";
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    const { on } = await api("api/push/key");
    mPush.state = sub && on ? "on" : "off";
  } catch { mPush.state = "none"; }
  return mPush.state;
}

// The app's notifications pass through Apple Inc. (US), so turning them on needs consent. To keep it one tap, the
// settings row names Apple and links to this sheet (country, its system, safeguards) next to the button. Keep the version in step with CONSENT_VERSION in tools/apppush.py.
const M_PUSH_CONSENT = "1";
function mPushDetails() {
  const link = (href, label) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${esc(tr(label))}</a>`;
  openSheet(`<div class="m-sheet-head"><b>${esc(tr("通知で Apple に渡す情報"))}</b><button class="m-icon" data-sheet-close aria-label="${esc(tr("閉じる"))}">${IC.x}</button></div>
    <div class="m-sheet-body m-push-consent">
      <p>${esc(tr("通知を届けるため、次の情報を DayShirube Cloud を経由して、米国の Apple Inc. に渡します。"))}</p>
      <ul><li>${esc(tr("この端末に通知を届けるための識別子"))}</li><li>${esc(tr("暗号化した通知の文面と、同じ通知をまとめるための印"))}</li></ul>
      <p><b>${esc(tr("米国の個人情報の制度"))}</b><br>${esc(tr("連邦には分野ごとの法令があり、州ごとの制度もあります。"))} ${link("https://www.ppc.go.jp/files/pdf/USA_report.pdf", "個人情報保護委員会の調査")}</p>
      <p><b>${esc(tr("Apple の保護の措置"))}</b><br>${esc(tr("国際的な越境プライバシールール（Global CBPR）に沿ってデータを扱うと公表しています。"))} ${link("https://www.apple.com/legal/privacy/", "Apple のプライバシーポリシー")}</p>
      <p>${esc(tr("同意しなくても、通知以外の機能は使えます。あとから「通知を止める」でやめられます。"))}</p>
    </div>`, tr("通知で Apple に渡す情報"));
}

async function mPushOn() {
  mPush.busy = true; render();
  try {
    const app = mAppPush();
    if (app) {
      let r;
      try { r = await app.register(); }
      catch (e) { if (e?.code === "denied" || e?.message === "denied") { mPush.state = "denied"; return; } throw e; }
      await api("api/push/subscribe", { apns: r.token, env: r.env, key: r.key, consent: M_PUSH_CONSENT });
      mPush.state = "on";
      toast(tr("このスマホに通知を届けます"));
      return;
    }
    if (await Notification.requestPermission() !== "granted") { mPush.state = "denied"; return; }
    const reg = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    const { key } = await api("api/push/key");
    const raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/") + "==".slice(0, (4 - key.length % 4) % 4)), (c) => c.charCodeAt(0));
    let sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();   // 前の PC の鍵で登録していたときのため、毎回作り直す
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    await api("api/push/subscribe", { endpoint: sub.endpoint });
    mPush.state = "on";
    toast(tr("このスマホに通知を届けます"));
  } catch (e) { toast(tr("通知をオンにできませんでした: {0}", { 0: e.message }), { err: true }); }
  finally { mPush.busy = false; render(); }
}

async function mPushOff() {
  mPush.busy = true; render();
  try {
    if (!mAppPush()) {
      const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      await sub?.unsubscribe();
    }
    await api("api/push/unsubscribe", {});
    mPush.state = "off";
  } catch (e) { toast(e.message, { err: true }); }
  finally { mPush.busy = false; render(); }
}

function mPushSection() {
  if (!mPush.state) mPushCheck().then(() => M.tab === "settings" && render());
  const note = {
    on: "このスマホから PC の AI に依頼した作業の承認待ちや完了、集中タイマーの終了などを知らせます。",
    off: "PC の AI への依頼の承認待ちや完了、集中タイマーの終了などを、画面を閉じていても知らせます。",
    denied: "このスマホの設定で、DayShirube の通知が止められています。スマホの設定から許可してください。",
    pwa: "iPhone では、Safari の共有ボタン →「ホーム画面に追加」で置いた DayShirube から開くと、通知を受け取れます（そこで端末の登録をもう一度します）。",
    none: "このブラウザでは通知を受け取れません。",
    local: "外からの入口（設定 → スマホ）で開いたときに使えます。",
    nocloud: "アプリへの通知は、PC を DayShirube Cloud につないでいるときに届きます（PC の「設定 → アカウント」）。",
  }[mPush.state] || "確認中…";
  const dis = mPush.busy ? "disabled" : "";
  const btn = mPush.state === "on"
    ? `<button type="button" class="m-nav-row m-settings-link" data-push-test ${dis}><span>${esc(tr("試しに送る"))}</span></button>
       <button type="button" class="m-nav-row m-settings-link" data-push-off ${dis}><span>${esc(tr("通知を止める"))}</span></button>`
    : mPush.state === "off" ? `<button type="button" class="m-nav-row m-settings-link" data-push-on ${dis}><span>${esc(tr(mAppPush() ? "同意して通知をオンにする" : "このスマホに通知を届ける"))}</span></button>` : "";
  const apple = mAppPush() && mPush.state === "off"
    ? `<small class="m-push-apple">${esc(tr("暗号化した通知と端末の識別子を、米国の Apple に渡します。"))} <button type="button" data-push-details>${esc(tr("内容を確かめる"))}</button></small>` : "";
  return `<section aria-labelledby="m-settings-push">
      <h2 class="m-panel-head" id="m-settings-push">${esc(tr("通知"))}</h2>
      <div class="m-panel">
        <div class="m-nav-row m-settings-summary">
          <div class="m-settings-tonal" aria-hidden="true">${IC.clock}</div>
          <div class="m-settings-summary-text"><b>${esc(tr(mPush.state === "on" ? "オン" : "オフ"))}</b><small>${esc(tr(note))}</small>${apple}</div>
        </div>
        ${btn}
      </div>
    </section>`;
}

document.addEventListener("click", async (event) => {
  if (event.target.closest("[data-push-on]")) mPushOn();
  else if (event.target.closest("[data-push-details]")) mPushDetails();
  else if (event.target.closest("[data-push-off]")) mPushOff();
  else if (event.target.closest("[data-push-test]")) {
    try { const { sent } = await api("api/push/test", {}); toast(sent ? tr("送りました。数秒で届きます") : tr("送れませんでした。「通知を止める」から入れ直してください"), { err: !sent }); }
    catch (e) { toast(e.message, { err: true }); }
  }
});

async function mCheckConnection() {
  if (mCheckingConnection) return;
  const focused = document.activeElement?.matches("[data-check-connection]");
  mCheckingConnection = true;
  mConnectionState = "確認中…";
  render();
  try {
    const options = { cache: "no-store", headers: { "X-Focus": "1" }, signal: AbortSignal.timeout(8000) };
    const response = await fetch("api/mobile-connection", options);
    if (response.status === 401) {
      mConnection = null;
      mcache.drop();
      D = null;
      mConnectionState = "端末が登録されていません";
    } else {
      if (!response.ok) throw new Error("Connection check failed");
      mConnection = await response.json();
      const health = await fetch("api/health", options);
      mConnectionState = health.ok ? "接続中" : "PC の DayShirube に接続できません";
    }
  } catch {
    mConnection = null;
    mConnectionState = "通信を確認できません";
  }
  mCheckingConnection = false;
  if (M.tab === "settings") {
    const restoreFocus = focused && document.activeElement === document.body;
    render();
    if (restoreFocus) $("[data-check-connection]")?.focus({ preventScroll: true });
  }
}

document.addEventListener("click", (event) => {
  if (event.target.closest("[data-check-connection]")) mCheckConnection();
});
