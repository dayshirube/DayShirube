/* Bridge — 設定の「開発者」（#/settings?tab=developer）。本体とワークスペースの場所・個人の拡張・部品の版と脆弱性。
 * 中身は core/extensions.js の developerSections。 */
function settingsDeveloper() {
  loadAccount();
  const profile = ACCT.data ? developerSettings(ACCT.data.developer || {})
    : `<section class="panel">${ACCT.error ? `<p>${esc(ACCT.error)}</p><button class="btn sm" data-settings-reload>${tr("再試行")}</button>` : loadingShape("form")}</section>`;
  return profile + `<section class="panel set-developer reveal"><h2 class="dev-title">${tr("開発者")}</h2>${developerSections()}</section>`;
}
