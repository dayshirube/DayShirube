/* PC の画面のパックの窓口 notify.at: この時刻にスマホへ知らせる（同じ tag は置き換え。at: null で取り消す）。
 * スマホの画面では js/mobile/pack.js が同じ窓口を持つ。送るのは PC の入口（tools/webpush.py）。packs.js の後に読む。 */
"use strict";

PACK_BROKER["notify.at"] = [null, async (args, id) => {
  const tag = String(args?.tag || "").slice(0, 40);
  if (!tag) throw Error("tag が要ります");
  await api("/api/push/schedule", { tag: `${id}:${tag}`, at: args?.at ?? null,
    title: String(args?.title || "").slice(0, 80), body: String(args?.body || "").slice(0, 200) });
  return true;
}];
