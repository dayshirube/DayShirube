/* Bridge — 本体の画面で部品（DSUI。app/pack-ui.js）を使うときのつなぎ。
 * 訳・言語・知らせ・確かめる・コピー・AI に頼む・タスクと資料を開くを本体のもの（tr・uiLocale・toast・askOk・copyText・chatOpenNew・openTask・openDoc）にそろえる。標準パックはこれ越しに DSUI を使う。 */
"use strict";

window.DSUI_HOST = Object.freeze({
  t: (text, values) => tr(text, values),
  locale: () => uiLocale(),
  toast: (text, { undo, kind = "ok" } = {}) => toast(text, kind, undo ? { label: tr("元に戻す"), run: undo } : null),
  confirm: (title, { body = "", ok, danger = false } = {}) => askOk(body ? `${title}\n${body}` : title, { ok, danger: !!danger }),
  copy: (text, message) => copyText(text, message || tr("コピーしました")),
  chat: (text, { title, images } = {}) => chatOpenNew({ proj: "" }, text, title, images),
  chatDraft: async (text, { images, beside } = {}) => {
    if (beside && !images?.length && await screenChat.open({ draft: text })) return true;
    return !!await chatOpenDraft(text, { images });
  },
  openTask: (id) => { if (typeof BY_ID === "undefined" || !BY_ID[id]) return false; openTask(id); return true; },
  openDoc: async (path) => { await openDoc(path); return true; },
});
