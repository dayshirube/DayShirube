/* Bridge — チャットの「キャッシュ あと◯分」と「会話の長さ ◯%」
 * Claude は会話の前半をキャッシュして使い回す。最後に送ってから TTL（ふつう1時間）を過ぎると切れ、次の1通は全部読み直しになる（使用量が多め・遅め）。
 * 時刻と TTL は会話ログから読む（tools/chat_cache.py）。Codex は期限が記録に残らないので、前回の返事でキャッシュが効いた割合を出す。
 * 会話の長さ＝最後の呼び出しで読んだ量 ÷ AI が一度に読める上限。いっぱいに近づくと前半が要約される。
 * 表示だけ。返事の途中でないときに入力欄の下に出す。 */
"use strict";

const CHAT_CACHE = {};   // sid → { at: ms, ttl: 秒, rate: 0〜1（Codex）, ctx, window: トークン, t: 読んだ時刻, busy }
function chatCacheRefresh(sid) {
  if (!sid || !SERVED) return;
  const c = (CHAT_CACHE[sid] ||= {}); if (c.busy) return;
  c.busy = true;
  apiGet("/api/chat?cache=" + encodeURIComponent(sid))
    .then((r) => { const x = r.cache; Object.assign(c, { at: x?.at ? Date.parse(x.at) : null, ttl: x?.ttl || null, rate: x?.rate ?? null, ctx: x?.ctx || null, window: x?.window || null }); })
    .catch(() => {}).finally(() => { c.busy = false; c.t = Date.now(); chatCachePaint(); });
}
// 描くたびに呼ばれる。中身は chatCachePaint で入れる
function chatCacheHtml() {
  const sid = CH.cur; if (!sid) return "";   // どの AI かはサーバーが会話の今の区間で決める（引き継いだ会話もあるので）
  const c = CHAT_CACHE[sid]; if (!c || Date.now() - (c.t || 0) > 60000) chatCacheRefresh(sid);   // デスクトップで続けた分も拾うため、1分ごとに読み直す
  return `<span class="chat-cache" data-chat-cache="${esc(sid)}"></span>`;
}
function chatCacheText(sid) {
  const c = CHAT_CACHE[sid]; if (!c || runOfSid(sid)) return null;
  if (c.rate != null) { const pct = Math.round(c.rate * 100);
    return { cls: pct < 50 ? "soon" : "", t: tr("キャッシュ {0}%", { 0: pct }), tip: tr("キャッシュ|前回の返事で、会話の前半をキャッシュから読んだ割合です（高いほど使用量が少なく速い）。Codex は期限が記録に残らないので割合を出します") }; }
  if (!c.at || !c.ttl) return null;
  const left = Math.ceil((c.at + c.ttl * 1000 - Date.now()) / 60000);
  if (left <= 0) return { cls: "off", t: tr("キャッシュ切れ"), tip: tr("キャッシュ切れ|次の1通は会話を全部読み直します（使用量が多め・少し遅め）") };
  return { cls: left <= 10 ? "soon" : "", t: tr("キャッシュ あと{0}分", { 0: left }), tip: tr("キャッシュ|この時間内に送ると、会話の前半を読み直さずに済みます（使用量が少なく速い）。送るたびに{0}分に戻ります", { 0: Math.round(c.ttl / 60) }) };
}
function chatCtxText(sid) {
  const c = CHAT_CACHE[sid]; if (!c?.ctx || !c.window || runOfSid(sid)) return null;
  const pct = Math.min(100, Math.round(c.ctx / c.window * 100));
  return { cls: pct >= 90 ? "off" : pct >= 70 ? "soon" : "", t: tr("会話 {0}%", { 0: pct }), icon: "note",
    tip: tr("会話の長さ|AI が一度に読める量（{0}万トークン）のうち、この会話が使っている割合です。いっぱいに近づくと前半が要約され、細かい話を忘れやすくなります。話が変わるなら新しい会話に", { 0: Math.round(c.window / 10000) }) };
}
function chatCachePaint() {
  document.querySelectorAll("[data-chat-cache]").forEach((el) => {
    const sid = el.dataset.chatCache;
    const h = [chatCacheText(sid), chatCtxText(sid)].filter(Boolean)
      .map((x) => `<span class="chat-cache-i ${x.cls}" data-tip="${esc(x.tip)}">${I[x.icon || "clock"] || ""}${esc(x.t)}</span>`).join("");
    if (el._h !== h) { el._h = h; el.innerHTML = h; }
  });
}
setInterval(() => { if (chatVisible()) chatCachePaint(); }, 15000);
