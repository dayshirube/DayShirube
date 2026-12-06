/* Bridge — スマホの画面: 端末に覚えておく控え（m.html でいちばん先に読み込む）
 * 開いたら前回の控えをすぐ出し、裏で最新を取り直して差し替える（今日・タスク・メモの一覧・資料の一覧・会話の一覧と開いている会話）。
 * 控えはこのブラウザの localStorage だけ。入りきらないときは覚えない。端末の登録が外れたら消す（mobile.js の api） */
"use strict";

const MC_PREFIX = "m-cache:";
const mcache = {
  get(k) { try { return JSON.parse(localStorage.getItem(MC_PREFIX + k)); } catch { return null; } },
  set(k, v) {
    try { localStorage.setItem(MC_PREFIX + k, JSON.stringify(v)); }
    catch { localStorage.removeItem(MC_PREFIX + k); }   // 入りきらなければ覚えない（古い控えは消す。ほかの控え・会話は消さない）
  },
  drop(prefix = "") { Object.keys(localStorage).filter((k) => k.startsWith(MC_PREFIX + prefix)).forEach((k) => localStorage.removeItem(k)); },
};
// 会話は開いた3つまで覚える（古いものから消す）
function mcacheChat(sid, msgs) {
  if (!sid) return;
  const keep = (mcache.get("chats") || []).filter((x) => x !== sid); keep.unshift(sid);
  keep.slice(3).forEach((x) => localStorage.removeItem(MC_PREFIX + "chat:" + x));
  mcache.set("chats", keep.slice(0, 3));
  mcache.set("chat:" + sid, msgs.filter((m) => !m.live && m.role !== "err").slice(-80).map(({ shown, live, ...m }) => (m.imgs ? { ...m, imgs: m.imgs.filter((u) => typeof u === "string" && !/^(data|blob):/.test(u)) } : m)));   // 送ったばかりの画像の中身は覚えない
}
