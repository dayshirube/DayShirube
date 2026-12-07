/* スマホの設定。接続の確認と、この端末で使う表示設定の入口。 */
"use strict";

let mConnection = null;
let mConnectionState = "確認中…";
let mCheckingConnection = false;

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
      </div>
    </section>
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
          <div class="m-settings-summary-text"><b>DayShirube</b><small>${esc(tr("Web 版") + version)}</small></div>
        </div>
        ${links.map(([label, href]) => `<a class="m-nav-row m-settings-link" href="${href}" target="_blank" rel="noopener noreferrer">
          <span>${esc(tr(label))}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 5h6v6m0-6-9 9"/><path d="M19 14v5H5V5h5"/></svg>
        </a>`).join("")}
      </div>
    </section>
  </div>`;
}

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
