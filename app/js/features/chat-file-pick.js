/* Bridge — take a file out of the chat: show it in Finder / Explorer, or copy the file itself to paste into another app (tools/open_file.py) */
"use strict";

// Files made to be handed to someone. Sources cited in a reply (.md, .py …) stay plain links, so the text does not fill with icons.
const CHAT_PICK_RE = /\.(mp4|webm|m4v|mov|mp3|wav|m4a|png|jpe?g|gif|webp|svg|pdf|csv|zip|dmg)$/i;
const chatPickMac = () => /^mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");

const chatPickReveal = (path, cls = "sm") => iconBtn(I.folder, chatPickMac() ? tr("Finder で表示") : tr("フォルダで表示"), `data-file-pick="reveal" data-path="${esc(path)}"`, { cls });
const chatPickCopy = (path) => iconBtn(I.copy, tr("ファイルをコピー"), `data-file-pick="copy" data-path="${esc(path)}"`);

// The path behind the address that shows a picture or a video of this PC ("" for one from the web).
function chatPickPath(src) {
  try {
    const url = new URL(src, location.href);
    return url.origin === location.origin && ["/api/raw", "/api/chat-video"].includes(url.pathname) ? url.searchParams.get("path") || "" : "";
  } catch { return ""; }
}

function chatPickTools(path) {
  const tools = document.createElement("span");
  tools.className = "chat-file-pick";
  tools.innerHTML = chatPickReveal(path) + chatPickCopy(path);
  return tools;
}

// Called by chatReplyHtml before links become buttons. Only on this PC's own screen: elsewhere the file would appear on the wrong computer.
function chatPickLinks(root, cwd) {
  if (!chatAppOk()) return;
  for (const link of root.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href");
    if (/^出典\s*[:：]/.test(link.textContent.trim()) || link.querySelector("img")) continue;
    const path = chatPickPath(href) || chatLocalFile(href, cwd)?.path;
    if (path && CHAT_PICK_RE.test(path)) link.after(chatPickTools(path));
  }
  for (const app of root.querySelectorAll("[data-open-app]")) app.after(chatPickTools(app.dataset.openApp));
}

document.addEventListener("click", async (e) => {
  const button = e.target.closest?.("[data-file-pick]");
  if (!button || button.disabled) return;
  e.preventDefault();
  const how = button.dataset.filePick;
  button.disabled = true;
  try {
    const r = await api("/api/open-file", { path: button.dataset.path, how });
    if (how === "copy") toast(chatPickMac() ? tr("{0} をコピーしました。貼り付け先で ⌘V を押せます", { 0: r.name }) : tr("{0} をコピーしました。貼り付け先で Ctrl+V を押せます", { 0: r.name }));
  } catch (ex) {
    toast(how === "copy" ? tr("ファイルをコピーできませんでした: {0}", { 0: ex.message }) : tr("開けませんでした: {0}", { 0: ex.message }), "err");
  } finally { button.disabled = false; }
});
