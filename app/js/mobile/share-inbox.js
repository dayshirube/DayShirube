// Items shared to DayShirube from the phone's share sheet (iOS app only).
// The app's share extension stores them in an inbox shared with the app (native plugin "ShareInbox",
// repo dayshirube-mobile). The extension cannot use this page's sign-in cookies, so this page saves
// each item as a new memo through the usual /api/memo and then removes it from the inbox.
"use strict";

let mShareBusy = false;

function mShareMemo(item) {
  const title = String(item.title || item.url || "").trim().slice(0, 200);
  const parts = [item.url, item.text, item.note].map((s) => String(s || "").trim()).filter(Boolean);
  return { title, text: [...new Set(parts)].join("\n\n") };
}

async function mShareInboxFlush() {
  const inbox = window.Capacitor?.Plugins?.ShareInbox;
  if (!inbox || mShareBusy) return;
  mShareBusy = true;
  try {
    const { items = [] } = await inbox.list();
    const done = [];
    let failed = 0, saved = 0;
    for (const item of items) {
      const memo = mShareMemo(item);
      if (!memo.text) { done.push(item.id); continue; }
      // The inbox item's own ID keeps a resend safe even after the app restarts (tools/request_ids.py).
      const rid = ("share-" + String(item.id || "")).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
      try { await apiOnce("/api/memo", { action: "save", ...memo }, rid.length > 8 ? rid : undefined); done.push(item.id); saved++; }
      catch { failed++; }
    }
    if (done.length) await inbox.remove({ ids: done });
    if (failed) toast(tr("共有した {0} 件をメモにできませんでした。次に開いたときにもう一度試します", { 0: failed }), { err: true });
    else if (saved) {
      if (typeof loadMemos === "function") loadMemos();
      toast(tr("共有した {0} 件をメモに保存しました", { 0: saved }));
    }
  } catch { /* the plugin is missing in older app builds */ }
  finally { mShareBusy = false; }
}

document.addEventListener("visibilitychange", () => { if (!document.hidden) mShareInboxFlush(); });
mShareInboxFlush();
