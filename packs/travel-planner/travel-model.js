/* 画面・しおりで同じ訪問順、通貨、日付を使う。 */
window.TravelModel = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  // A word whose English here differs from the rest of the app has its own entry, "旅:…"
  const OWN = "旅:";
  const word = (ja, values) => {
    const text = tr(OWN + ja, values);
    return text.startsWith(OWN) ? tr(ja, values) : text;
  };
  // Labels are read when they are shown, so they follow the display language
  const kinds = { get sight() { return word("観光"); }, get stay() { return tr("宿泊"); }, get move() { return word("移動"); }, get food() { return tr("食事"); }, get other() { return tr("その他"); } };
  const guides = { get culture() { return tr("文化"); }, get manners() { return tr("マナー"); }, get law() { return tr("ルール・法律"); } };
  const text = {
    day: n => tr("{0}日目", {0: n}), days: n => tr("{0}日間", {0: n, count: n}),
    people: n => tr("{0}人", {0: n, count: n}), plans: n => tr("{0}件の予定", {0: n, count: n}),
    until: date => tr("{0} まで", {0: date}), freeCancel: date => tr("無料キャンセル {0} まで", {0: date}),
    bookingRef: ref => tr("予約番号 {0}", {0: ref}), about: value => tr("約 {0}", {0: value}),
  };
  const locale = () => typeof uiLocale === "function" ? uiLocale() : "ja-JP";
  const paths = {
    compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5z"/>',
    camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
    refresh: '<path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6"/>',
    pin: '<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    book: '<path d="M4 4h6a4 4 0 0 1 2 1.2A4 4 0 0 1 14 4h6v15h-6a4 4 0 0 0-2 1 4 4 0 0 0-2-1H4zM12 5v15"/>',
    map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15"/>',
    wallet: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="m4 6 11-3 2 3m4 5h-5v4h5"/>',
    sight: '<path d="m3 9 9-6 9 6H3Zm2 11h14M7 11v6m5-6v6m5-6v6"/>',
    stay: '<path d="M3 19V6m0 9h18v4m-17-7h5V8H4m6 5V8h8a3 3 0 0 1 3 3v4"/>',
    move: '<rect x="4" y="4" width="16" height="14" rx="3"/><path d="M4 11h16M8 18l-2 3m10-3 2 3M8 15h1m6 0h1"/>',
    food: '<path d="M5 3v6c0 3 6 3 6 0V3M8 3v18m11 0V3c-4 3-4 10 0 10"/>',
    other: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    spark: '<path d="M12 4c.8 4.8 3.2 7.2 8 8-4.8.8-7.2 3.2-8 8-.8-4.8-3.2-7.2-8-8 4.8-.8 7.2-3.2 8-8Zm7-2v4m-2-2h4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
    back: '<path d="m13 5-7 7 7 7"/>', edit: '<path d="m14 6 4 4m-13 9 1-5L16 4a2.8 2.8 0 0 1 4 4L10 18z"/>',
    bag: '<rect x="3" y="7" width="18" height="14" rx="3"/><path d="M9 7V4h6v3M8 8v12m8-12v12"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    people: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-15a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
    list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01"/>',
    culture: '<path d="m2 10 10-6 10 6-10 6zM6 13v4c4 3 8 3 12 0v-4"/>',
    manners: '<path d="M12 21 4 13C-1 7 7 1 12 7c5-6 13 0 8 6z"/>',
    law: '<path d="M12 3v18M5 7h14M3 14l3-7 3 7a4 4 0 0 1-6 0Zm12 0 3-7 3 7a4 4 0 0 1-6 0ZM7 21h10"/>',
    print: '<path d="M6 8V3h12v5M6 17H3V9h18v8h-3M6 14h12v7H6z"/>',
    save: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
    compare: '<path d="M4 4h6v16H4zM14 4h6v16h-6z"/>',
    flag: '<path d="M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0"/>',
    shop: '<path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
    ticket: '<path d="M3 8a2 2 0 0 0 0 4v0a2 2 0 0 1 0 4v2h18v-2a2 2 0 0 1 0-4 2 2 0 0 0 0-4V6H3zM14 6v12"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    task: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>',
  };
  const icon = (name) => '<svg class="tr-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || paths.compass) + '</svg>';
  const dest = id => window.TravelDestinations.find(d => d.id === id);
  const asset = d => d ? "/pack-doc/travel-planner/" + d.image.split("/").map(encodeURIComponent).join("/") : "";
  const templateDays = city => city ? Math.max(1, ...city.items.map(i=>i.day || 0)) : 3;
  const template = d => ({id:"", title:d ? tr("{0}の旅", {0: d.name}) : "", destination:d?.name || "", start:"", days:templateDays(d), travelers:1, budget:null, currency:d?.currency || "JPY", cover:d?.id || "generic", notes:"", items:structuredClone(d?.items || []), guide:structuredClone(d?.guide || []), fx:null});
  const money = (amount, currency = "JPY") => new Intl.NumberFormat(locale(), {style:"currency", currency}).format(amount);
  const safeUrl = value => { try { const u = new URL(value); return ["https:", "http:"].includes(u.protocol) ? u.href : ""; } catch { return ""; } };
  const link = (url, label) => safeUrl(url) ? '<a class="tr-link" href="' + esc(safeUrl(url)) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + ' ↗</a>' : "";
  const dayName = (trip, n) => trip.start ? DSUI.date.mdw(DSUI.date.addDays(trip.start, n - 1)) : "";
  const dayItems = (trip, n) => trip.items.filter(i => i.day === n).sort((a,b) => (a.time || "99").localeCompare(b.time || "99"));
  const placed = item => Number.isFinite(item.lat) && Number.isFinite(item.lon);
  function withPlaceDetails(trip) {
    const city = dest(trip.cover);
    if (!city) return trip;
    const same = window.TravelDestinations.same;   // a trip keeps the language it was made in
    const items = trip.items.map(item => {
      const match = city.items.find(sample => sample.id === item.id && sample.kind === item.kind &&
        same(sample.name, item.name) && same(sample.place, item.place) && placed(sample) &&
        sample.lat === item.lat && sample.lon === item.lon);
      if (!match) return item;
      const facts = ["address", "hours", "closed"];
      const own = key => Object.hasOwn(item, key);
      const filled = {...item};
      for (const key of facts) {
        if (!own(key) && match[key]) filled[key] = match[key];
      }
      // 自分で書き変えた内容に、別の人が原典を確認した日付を付けない。
      const custom = facts.some(key => own(key) && item[key] && !same(match[key], item[key]));
      if (!custom && facts.some(key => filled[key])) {
        for (const key of ["hoursChecked", "hoursUrl"]) {
          if (!own(key) && match[key]) filled[key] = match[key];
        }
      }
      return filled;
    });
    return {...trip, items};
  }
  const dayList = t => Array.from({length:t.days}, (_, idx) => idx + 1);
  function expenses(trip) {
    const items = trip.items.filter(i => i.day > 0);
    const domestic = trip.currency === "JPY";
    const chosen = trip.fx?.currency === trip.currency ? trip.fx.rate : null;
    const rate = domestic ? 1 : Number.isFinite(chosen) && chosen > 0 ? chosen : null;
    const local = {currency: trip.currency, label: tr("現地通貨払い"), total: 0, byKind: {}};
    const yenPaid = {currency: "JPY", label: tr("日本円払い"), total: 0, byKind: {}};
    let unknown = 0;
    for (const item of items) {
      if (item.amount == null) { unknown++; continue; }
      const group = domestic || item.priceCurrency === "JPY" ? yenPaid : local;
      group.total += item.amount;
      group.byKind[item.kind] = (group.byKind[item.kind] || 0) + item.amount;
    }
    const payments = [local, yenPaid].filter(group => Object.keys(group.byKind).length);
    const yen = !payments.length || (local.total > 0 && rate == null) ? null : yenPaid.total + local.total * (rate || 0);
    const converted = !domestic && rate != null && local.total > 0;
    let charts = payments;
    if (converted) {
      const byKind = {...yenPaid.byKind};
      for (const [kind, amount] of Object.entries(local.byKind)) {
        byKind[kind] = (byKind[kind] || 0) + amount * rate;
      }
      charts = [{currency: "JPY", label: tr("円換算"), total: yen, byKind}];
    }
    const originalAmounts = (people = 1) => payments
      .map(group => money(group.total / people, group.currency)).join(tr(" ＋ ")) || word("未入力");
    return {items, unknown, payments, charts, rate, yen, converted, originalAmounts};
  }
  function photo(t) {
    if (t.photo?.image) return {...t.photo, url:t.photo.image, custom:true};
    const d = dest(t.cover);
    return d ? {...d,url:asset(d)} : null;
  }
  function photoCredit(d, detailed=false) {
    if (!d) return "";
    const parts = [
      detailed && d.photoTitle ? link(d.source,d.photoTitle) : "",
      link(d.source,d.credit || tr("写真の出典")) || esc(d.credit),
      link(d.licenseUrl,detailed ? d.licenseUrl.replace(/^https?:\/\//,"").replace(/\/$/,"") : tr("利用条件")),
      detailed ? (d.custom ? tr("縮小・JPEG変換") : tr("縮小・WebP変換")) : "",
    ].filter(Boolean);
    return parts.length ? '<small class="tr-credit">'+parts.join(" · ")+'</small>' : "";
  }
  // 予約の状態。空は「未確認」で、宿と移動だけ準備の一覧に出して確かめてもらう。
  const bookings = {get ""() { return tr("予約を確認"); }, get needed() { return tr("未予約"); }, get booked() { return tr("予約済み"); }, get none() { return tr("予約不要"); }};
  const bookingRows = t => t.items.filter(i => i.day > 0 && (["needed","booked"].includes(i.booking) || (!i.booking && ["stay","move"].includes(i.kind))))
    .sort((a,b) => a.day - b.day || (a.time || "99").localeCompare(b.time || "99"));
  const lastDay = t => iso(addDays(pd(t.start), t.days - 1));
  // 端末の日付で、出発前・旅行中・帰着後を決める。旅行中は何日目かも返す。
  function phase(t, now = new Date()) {
    if (!t?.start) return {state:"undated"};
    const today = iso(now), start = t.start;
    if (today < start) return {state:"before", daysLeft:Math.round((pd(start) - pd(today)) / 864e5)};
    if (today > lastDay(t)) return {state:"after"};
    return {state:"during", day:Math.round((pd(today) - pd(start)) / 864e5) + 1};
  }
  const clock = (now = new Date()) => String(now.getHours()).padStart(2,"0") + ":" + String(now.getMinutes()).padStart(2,"0");
  // 今日の予定のうち、終了時刻の前にいるもの、またはまだ始まっていない最初のもの。時刻未定は時刻つきの後ろに回る。
  function nextItem(t, day, now = new Date()) {
    const hm = clock(now);
    return dayItems(t, day).find(i => !i.time || i.time >= hm || (i.end && i.end > hm)) || null;
  }
  const prepDue = (t, before) => t.start ? iso(addDays(pd(t.start), -before)) : "";
  function prepStarter(t) {
    const abroad = t.currency !== "JPY";
    const todo = abroad ? [
      [tr("パスポートの残存期間を確認"), 90, tr("入国に必要な残存期間は国ごとに違う。")],
      [tr("入国の手続き・電子渡航認証の要否を確認"), 45, tr("政府・大使館の公式ページで確かめる。")],
      [tr("海外旅行保険を決める"), 14, tr("クレジットカード付帯の補償内容も確認。")],
      [tr("現地の通信（eSIM・Wi-Fi）を用意"), 7, ""],
      [tr("両替・カードの海外利用を確認"), 7, ""],
    ] : [
      [tr("宿と交通の予約を見直す"), 7, ""],
      [tr("当日の天気と服装を確認"), 2, ""],
    ];
    const pack = abroad ? [tr("パスポート"), tr("クレジットカード・現地通貨"), tr("変換プラグ・充電器"), tr("常備薬"), tr("eチケット・予約確認の控え")]
      : [tr("財布・身分証"), tr("充電器"), tr("常備薬"), tr("予約確認の控え")];
    const have = new Set((t.prep || []).map(r => r.kind + ":" + r.title));
    return [...todo.map(([title, before, note]) => ({kind:"todo", title, due:prepDue(t, before), note})),
      ...pack.map(title => ({kind:"pack", title, due:"", note:""}))]
      .filter(r => !have.has(r.kind + ":" + r.title))
      .map(r => ({id:crypto.randomUUID(), done:false, task:"", ...r}));
  }
  return {kinds, guides, text, word, locale, bookings, bookingRows, phase, clock, nextItem, prepStarter, icon, dest, asset, template, templateDays, money, link, dayName, dayList, dayItems, placed, withPlaceDetails, expenses, photo, photoCredit};
})();
