// Browser activity uses the same disclosure row on desktop and mobile.
const isChatBrowserTool = (m) => m?.role === "tool" && m.name === "cua_repl.js";
const chatBrowserNoticePrefix = '::browser-complete{title=';

function chatBrowserNotice(m) {
  if (!["assistant", "ai"].includes(m?.role)) return null;
  const text = m.text?.trim() || "";
  const match = /^::browser-complete\{title=("(?:[^"\\\r\n]|\\.)*")\}$/.exec(text);
  if (match) {
    try {
      const title = JSON.parse(match[1]).trim();
      if (title) return { title };
    } catch {}
  }
  // Wait for the complete line before painting a streamed control message.
  if (m.live && text.startsWith("::") &&
      (chatBrowserNoticePrefix.startsWith(text) || (text.startsWith(chatBrowserNoticePrefix) && !text.includes("\n")))) return {};
  return null;
}

function chatBrowserRow(messages, start, tail, icon, groupClass, rowClass) {
  let next = start;
  while (isChatBrowserTool(messages[next])) next++;
  const calls = next - start;
  const notice = chatBrowserNotice(messages[next]);
  if (!calls && !notice) return null;
  if (notice) next++;
  if (!calls && !notice.title) return { next, html: "" };
  const running = !notice?.title && next === tail;
  const last = messages[start + calls - 1] || {};   // the app and the step, when the tool said them (tools/chat_watch.py)
  const app = calls && messages.slice(start, start + calls).every((m) => m.app === last.app) ? last.app : "";
  const label = app ? tr(running ? "{0} を操作中" : "{0} の操作", { 0: app }) : tr(running ? "ブラウザーで操作中" : "ブラウザー操作");
  const title = notice?.title || (calls ? last.doing : "") || "";
  const heading = `${icon}<span>${esc(label)}</span>${title ? `<small dir="auto">${esc(title)}</small>` : ""}`;
  const detail = calls ? `<b>cua_repl.js</b> · ${esc(tr("{0} 回", { 0: calls }))}` : esc(title);
  return { next, html: `<details class="${groupClass} chat-browser-activity${running ? " live" : ""}"><summary>${heading}</summary><div class="${rowClass}">${detail}</div></details>` };
}
