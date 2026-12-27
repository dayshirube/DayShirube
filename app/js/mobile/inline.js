/* DayShirube — スマホのチャット・資料の本文
 * PC と同じ生成 UI（compare・timeline・stats・widget）・注記・タスクの札・パスを出す。
 * 描き方は PC と共通の js/features/chat-widgets.js・chat-inline.js を使い、スマホで違うところだけ CIN_HOST・CW_HOST で差し替える
 * （タスクは task.js の taskById、押すと [data-task-open]。パスは doc.js の [data-mdoc] で資料のシートに開く。
 *  比較の「これにする」は選択肢と同じ [data-hint] で送り、AI が作った画面からの下書きは入力欄 #m-chat-in に入れる）。 */
"use strict";

const MIN_ALERT_IC = I.alert;
const MIN_INFO_IC = I.info;
Object.assign(CIN_HOST, {
  find: (id) => taskById(id),
  label: (st) => ST_ALL[st] || ST_ALL.todo,
  taskAttr: "taskOpen",
  icon: (kind) => (kind === "warning" || kind === "caution" ? MIN_ALERT_IC : kind === "tip" ? IC.check : MIN_INFO_IC),
  docRe: () => MDOC_RE,
  home: () => "",
  pathAttrs: (full) => ({ mdoc: full }),
  pathClass: "m-doclink chat-path",
});
Object.assign(CW_HOST, {
  // 答えたあとは mobile.css の .m-msg.ai:has(~ .m-msg.user) .m-choice で押せなくなる
  pickButton: (text) => `<button type="button" class="m-choice cw-pick" data-hint="${esc(text)}" title="${esc(text)}">${esc(tr("これにする"))}</button>`,
  async draft(frame, text) {
    const msg = frame.closest(".m-msg.ai");
    if (!msg) { toast(tr("チャットの返事の中でだけ使えます"), { err: true }); return; }
    if (cwNextUser(msg, ".m-msg.user")) { toast(tr("いちばん新しい返事の中でだけ使えます"), { err: true }); return; }
    const ta = document.getElementById("m-chat-in"); if (!ta) return;
    const cur = ta.value.trim();
    if (cur && cur !== text && !await DSUI.confirm(tr("入力欄の文を置き換えますか？"), { body: text, ok: tr("置き換える") })) return;
    ta.value = text;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus();
    toast(tr("入力欄に入れました。確かめて送ってください"));
  },
});

// html: marked → DOMPurify → mdocLinks の後。done = 返事を出し終えた（流している途中は部品にしない）
// writing = the last code block has not been closed yet; the ones before it are drawn without waiting for the end
// act = 操作のボタンを出す（チャットの返事だけ。資料のシートでは出さない）
function minlineHtml(html, cwd, done, act = false, writing = false) {
  const t = document.createElement("template"); t.innerHTML = html;
  if (writing) [...t.content.querySelectorAll("pre")].at(-1)?.setAttribute("data-writing", "");
  for (const code of t.content.querySelectorAll("pre > code")) {
    const lang = ((code.className.match(/language-([\w-]+)/) || [])[1] || "").toLowerCase();
    if (!CW_KINDS[lang]) continue;
    const box = document.createElement("div"); box.className = "cw m-cw";
    const writing = !done && code.parentElement.hasAttribute("data-writing");
    const draft = writing && lang === "diagram" && !!code.textContent.trim();
    const wait = (!done && lang === "widget") || (writing && !draft);
    if (!wait) cwFill(box, lang, code.textContent.replace(/\n$/, ""), "", act && done, draft);
    else box.innerHTML = `<span class="m-cw-wait">${esc(lang === "widget" ? tr("返事が終わったら表示します") : tr("返信を作成中…"))}</span>`;
    code.parentElement.replaceWith(box);
  }
  // Places on the PC's Today screen (features/screen-point.js) are plain words here
  for (const a of t.content.querySelectorAll('a[href^="#point:"]')) a.replaceWith(...a.childNodes);
  cinAlerts(t.content);
  cinPaths(t.content, cwd, (src) => mdocLocal(src, cwd)?.path);
  cinTasks(t.content);
  return t.innerHTML;
}
