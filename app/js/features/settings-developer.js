/* Bridge — 設定の「開発者」（#/settings?tab=developer）。本体とワークスペースの場所・個人の拡張・部品の版と脆弱性。
 * 中身は core/extensions.js の developerSections（作業コピーなら版の画面にも同じものを出す）。 */
function settingsDeveloper() {
  return `<section class="panel set-developer reveal"><h2 class="dev-title">${tr("開発者")}</h2>${developerSections()}</section>`;
}
