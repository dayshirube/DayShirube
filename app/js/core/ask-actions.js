/* Bridge — ダイアログの下のボタン（キャンセル＋決定）。PC（index.html）とスマホ（m.html）の両方で読む。
 * 素の JS。esc・tr は呼ぶときに使う（PC は base.js、スマホは mobile.js の esc）。 */
"use strict";

// ok: 決定の文字（登録・保存・追加など。null なら出さない）。cancel: キャンセルの文字（null なら出さない）
// left: 左端に置くボタンの HTML（削除・元に戻すなど）。value: 決定のボタンの値（dialog の returnValue。既定 ok）
// icon: 決定の文字の前に置くアイコンの HTML。attrs: 決定のボタンに足す属性（type="button" data-… など）。mobile: スマホの見た目（m-btn）
// cancelAttrs: attributes for the cancel/close button (e.g. "autofocus"). Use askActions(null, { cancel: tr("閉じる") }) for a lone Close.
function askActions(ok, { danger = false, left = "", cancel = tr("キャンセル"), value = "ok", icon = "", attrs = "", mobile = false, cancelAttrs = "" } = {}) {
  const cancelBtn = cancel == null ? "" : `<button value="cancel" class="${mobile ? "m-btn ghost" : "btn"}" formnovalidate${cancelAttrs ? " " + cancelAttrs : ""}>${esc(cancel)}</button>`;
  const okBtn = ok == null ? "" : `<button value="${esc(value)}"${attrs ? " " + attrs : ""} class="${mobile ? "m-btn" : "btn"} ${danger ? "danger" : "primary"}">${icon}${esc(ok)}</button>`;
  return `<div class="ask-actions">${left}${left ? '<span class="memo-spacer"></span>' : ""}${cancelBtn}${okBtn}</div>`;
}
