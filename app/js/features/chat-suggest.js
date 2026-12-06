/* Bridge — チャットの「次に送りそうな一言」
 * 返事が届いたとき・会話を開いたとき（最後が返事なら）、直前の発言と返事から次の一言を作り（tools/chat_suggest.py）、空の入力欄に薄く出す。Tab で入れる。
 * 作るのは Bridge AI（使っていれば）か、会話の AI の軽いモデル。会話ごとに最後の返事と一緒にブラウザに覚え、開き直しても作り直さない。 */
"use strict";

const CHAT_SUGGEST_KEY = "focus-chat-suggest";
const chatSuggestAsked = new WeakSet();   // 作りに行った msgs（同じ返事で何度も呼ばない）
let CHAT_SUGGEST_MEMO = {}; try { CHAT_SUGGEST_MEMO = JSON.parse(localStorage.getItem(CHAT_SUGGEST_KEY) || "{}") || {}; } catch {}

// 最後のやりとり（返事で終わっていなければ null）
function chatSuggestPair(msgs) {
  const u = msgs.findLastIndex((m) => m.role === "user"); if (u < 0) return null;
  const after = msgs.slice(u + 1);
  if (after.some((m) => m.role === "error" || m.live)) return null;
  const reply = after.filter((m) => m.role === "assistant").map((m) => m.text || "").join("\n").trim();
  return reply ? { user: msgs[u].text || "", reply, key: reply.length + ":" + reply.slice(-40) } : null;
}
// 今出す一言。まだなら作りに行く（描くたびに呼ばれる）
function chatSuggestOf(P) {
  if (!P?.cur || runOfSid(P.cur)) return "";
  const pair = chatSuggestPair(P.msgs); if (!pair) return "";
  const memo = CHAT_SUGGEST_MEMO[P.cur];
  if (memo?.key === pair.key) return memo.used ? "" : memo.text;
  if (!chatSuggestAsked.has(P.msgs)) chatSuggestFetch(P, pair);
  return "";
}
async function chatSuggestFetch(P, pair) {
  const msgs = P.msgs, sid = P.cur; chatSuggestAsked.add(msgs);
  let r; try { r = await api("/api/chat", { action: "suggest", user: pair.user, reply: pair.reply, agent: chatSess(sid)?.agent || "claude" }); } catch { chatSuggestAsked.delete(msgs); return; }
  delete CHAT_SUGGEST_MEMO[sid]; CHAT_SUGGEST_MEMO[sid] = { key: pair.key, text: r.text || "" };
  const ks = Object.keys(CHAT_SUGGEST_MEMO); ks.slice(0, Math.max(0, ks.length - 100)).forEach((k) => delete CHAT_SUGGEST_MEMO[k]);
  try { localStorage.setItem(CHAT_SUGGEST_KEY, JSON.stringify(CHAT_SUGGEST_MEMO)); } catch {}
  const i = CH.panes.findIndex((x) => x.msgs === msgs); if (i >= 0) chatSuggestPaint(i);
}
// 入力欄の placeholder（viewChat から呼ぶ。無ければ ""）
const chatSuggestPh = (i) => { const t = chatSuggestOf(CH.panes[i]); return t ? tr("{0}　（Tab で入力）", { 0: t }) : ""; };
function chatSuggestPaint(i) {
  const ta = chatTa(i); if (!ta || runOfSid(CH.panes[i]?.cur)) return;
  ta.placeholder = chatSuggestPh(i) || tr("話しかける（Enter で送信、Shift+Enter で改行）");
}
// 返事が届いたとき（chat.js から）。描き直しを待たずに作りに行く
function chatSuggestKick(run) {
  const P = CH.panes.find((x) => x.msgs === run.msgs);
  if (P && P.cur === run.sid) setTimeout(() => chatSuggestOf(P), 0);
}
// Tab: 入力欄が空なら、予測を入れる
document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  const ta = e.target; if (!ta.classList?.contains("chat-input") || ta.value) return;
  const i = +ta.dataset.pane, P = CH.panes[i], t = chatSuggestOf(P); if (!t) return;
  e.preventDefault();
  CHAT_SUGGEST_MEMO[P.cur].used = true; try { localStorage.setItem(CHAT_SUGGEST_KEY, JSON.stringify(CHAT_SUGGEST_MEMO)); } catch {}
  ta.value = P.draft = t; chatSuggestPaint(i); chatGrow(ta);
  ta.setSelectionRange(t.length, t.length);
}, true);
