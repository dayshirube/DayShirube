/* スマホへの通知を受け取る service worker（tools/webpush.py）。
 * PC の入口が送るのは中身の無いプッシュだけ。届いたら入口から文面を取りに行って出す。
 * ページの読み込みには手を出さない（fetch を横取りしない）。 */
"use strict";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const CHAT_NEWS = /^m\.html(#pc-(?:chat=[A-Za-z0-9_-]{1,100}|waiting))$/;
const isMobile = (url) => url.split(/[?#]/)[0] === new URL("m.html", self.registration.scope).href;

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let items = [];
    try {
      const res = await fetch(new URL("api/push/pending", self.registration.scope), { cache: "no-store", credentials: "same-origin" });
      if (res.ok) items = (await res.json()).items || [];
    } catch {}
    // 取りに行けなかったとき（PC が眠った直後など）も、何か出す（出さないとスマホが通知を止めることがある）
    if (!items.length) items = [{ title: "DayShirube", body: "時間になりました", tag: "dayshirube", url: "m.html" }];
    // With the phone screen open, news about a chat becomes a line in the page (js/mobile/waiting.js).
    // iOS drops the subscription of a page that receives a push without showing it, so it always gets the notification.
    const front = /iPhone|iPad|iPod/.test(self.navigator?.userAgent || "") ? null
      : (await self.clients.matchAll({ type: "window" })).find((c) => c.visibilityState === "visible" && isMobile(c.url));
    for (const m of items.slice(-3)) {
      const hash = CHAT_NEWS.exec(m.url || "")?.[1];
      if (front && hash) { front.postMessage({ type: "pc-news", hash, title: m.title }); continue; }
      await self.registration.showNotification(m.title || "DayShirube", {
        body: m.body || "", tag: m.tag || undefined, renotify: true,
        icon: new URL("brand/bridge-192.png", self.registration.scope).href,
        data: { url: new URL(m.url || "m.html", self.registration.scope).href },
      });
    }
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || self.registration.scope;
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const target = new URL(url);
    const mobile = new URL("m.html", self.registration.scope);
    if (target.origin === mobile.origin && target.pathname === mobile.pathname
        && /^#pc-(?:approval|result)=[a-f0-9]{32}$/.test(target.hash)) {
      const phone = list.find(c => c.url.split(/[?#]/)[0] === mobile.href);
      if (!phone) return self.clients.openWindow(url);
      // Preserve drafts in the already open mobile screen.
      phone.postMessage({ type: target.hash.slice(1, target.hash.indexOf("=")), hash: target.hash });
      return phone.focus();
    }
    const news = CHAT_NEWS.exec("m.html" + target.hash)?.[1];
    if (news && target.origin === mobile.origin && target.pathname === mobile.pathname) {
      const phone = list.find((c) => isMobile(c.url));
      if (!phone) return self.clients.openWindow(url);
      phone.postMessage({ type: "pc-open", hash: news });
      return phone.focus();
    }
    const open = list.find((c) => c.url.startsWith(self.registration.scope));
    if (open) return open.focus();
    return self.clients.openWindow(url);
  })());
});
