/* Bridge — チャットの「アプリで開く」: AI の返事に出た PowerPoint・Word・Excel・Keynote などの書類を、PC の既定のアプリで開く（tools/open_file.py） */
"use strict";

const CHAT_APP_RE = /\.(pptx|pptm|ppt|key|docx|docm|doc|pages|xlsx|xlsm|xls|numbers|odp|odt|ods|vsdx)$/i;
// この PC の画面のときだけ（スマホ・別の PC から開いても、ここの PC で開くことになるため出さない）
const chatAppOk = () => SERVED && ["localhost", "127.0.0.1"].includes(location.hostname);

function chatAppButton(path) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "chat-source-open";
  button.dataset.openApp = path;
  button.title = path;
  button.textContent = tr("アプリで開く");
  return button;
}

// 返事の HTML（template の中身）に、書類へのリンクと `パス` の横に「アプリで開く」を足す（chat-content.js の chatReplyHtml から）
function chatAppLinks(root, cwd) {
  if (!chatAppOk()) return;
  for (const link of root.querySelectorAll("a[href]")) {
    const file = chatLocalFile(link.getAttribute("href"), cwd);
    if (!file || !CHAT_APP_RE.test(file.path)) continue;
    const view = typeof isOfficePath === "function" && isOfficePath(file.path);   // PowerPoint・Word は名前を押すと資料ビューアで見る（office-view.js）
    const name = document.createElement(view ? "button" : "span");
    if (view) { name.type = "button"; name.className = "chat-source"; name.dataset.doc = file.path; name.title = tr("資料を開く"); }
    name.append(...link.childNodes);
    link.replaceWith(name);
    name.after(chatAppButton(file.path));
  }
  for (const code of root.querySelectorAll("code")) {
    if (code.closest("pre")) continue;
    const text = code.textContent.trim();
    if (!/^(\/|~\/)/.test(text) || !CHAT_APP_RE.test(text)) continue;
    code.after(chatAppButton(text));
    if (text.startsWith("/") && typeof isOfficePath === "function" && isOfficePath(text)) {
      const view = document.createElement("button");
      view.type = "button";
      view.className = "chat-source-open";
      view.dataset.doc = text;
      view.textContent = tr("画面で見る");
      code.after(view);
    }
  }
}

document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-open-app]");
  if (!button) return;
  e.preventDefault();
  try {
    const r = await api("/api/open-file", { path: button.dataset.openApp });
    toast(tr("{0} を開きました", { 0: r.opened }));
  } catch (ex) {
    toast(tr("開けませんでした: {0}", { 0: ex.message }), "err");
  }
});
