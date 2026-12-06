/* 1日の流れ：予定の時間帯、前の予定からの移動、空き時間、重なり・休業日・営業時間外の警告。 */
window.TravelFlow = (() => {
  "use strict";
  const { parse: pd, addDays } = DSUI.date;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  const SPARE = 60;
  const minutes = hm => /^\d{2}:\d{2}$/.test(hm || "") ? Number(hm.slice(0,2)) * 60 + Number(hm.slice(3)) : null;
  const clock = n => String(Math.floor(n / 60)).padStart(2,"0") + ":" + String(n % 60).padStart(2,"0");
  function duration(n) {
    const h = Math.floor(n / 60), m = n % 60;
    return (h ? h + "時間" : "") + (m || !h ? m + "分" : "");
  }
  function km(a, b) {
    const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat/2) ** 2 + Math.cos(a.lat*rad) * Math.cos(b.lat*rad) * Math.sin(dLon/2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  }
  // 移動時間が未入力のとき、座標の直線距離から徒歩の目安（回り道1.3倍・時速4.5km）を出す。
  function guess(prev, item) {
    if (!M.placed(prev) || !M.placed(item)) return null;
    const d = km(prev, item);
    return {km: d, walk: d <= 3 ? Math.max(5, Math.round(d * 1.3 / 4.5 * 60 / 5) * 5) : null};
  }
  // 営業時間の文に時間帯が1つだけ書かれているときだけ使う。季節や曜日で複数あるときは判断しない。
  function openHours(text) {
    const ranges = [...String(text || "").matchAll(/(\d{1,2})[:：時](\d{2})?\s*[〜~～\-–]\s*(\d{1,2})[:：時](\d{2})?/g)];
    if (ranges.length !== 1) return null;
    const [, h1, m1 = "0", h2, m2 = "0"] = ranges[0];
    const open = Number(h1) * 60 + Number(m1), close = Number(h2) * 60 + Number(m2);
    return close > open ? {open, close} : null;
  }
  const weekdays = [["日","Sun"],["月","Mon"],["火","Tue"],["水","Wed"],["木","Thu"],["金","Fri"],["土","Sat"]];
  function closedOn(t, item) {
    if (!t.start || !item.closed || !item.day) return "";
    const date = addDays(pd(t.start), item.day - 1), [ja, en] = weekdays[date.getDay()];
    const text = item.closed;
    // 「月曜、1月1日」のように区切りの直後の曜日だけを読む。「復活祭の日曜」「第2日曜」は毎週の休みではない。
    if (new RegExp("(^|[、・,，\\s（(]|毎週)" + ja + "曜").test(text) || new RegExp("(^|[,;]\\s*)" + en + "[a-z]*\\b", "i").test(text)) return ja + "曜日";
    // 「12月24・25・31日」のような日付の並びも読む。
    const hit = [...text.matchAll(/(\d{1,2})月((?:\d{1,2}[・、,と])*\d{1,2})日/g)]
      .some(([, month, days]) => Number(month) === date.getMonth() + 1 && days.split(/[・、,と]/).map(Number).includes(date.getDate()));
    const span = [...text.matchAll(/(\d{1,2})月(\d{1,2})日?[〜~～\-–](\d{1,2})日/g)]
      .some(([, month, from, to]) => Number(month) === date.getMonth() + 1 && date.getDate() >= Number(from) && date.getDate() <= Number(to));
    return hit || span ? (date.getMonth() + 1) + "月" + date.getDate() + "日" : "";
  }
  function checks(t, item) {
    const notes = [], start = minutes(item.time), end = minutes(item.end);
    if (start != null && end != null && end < start) notes.push("終了時刻が開始より前です");
    const closed = closedOn(t, item);
    if (closed) notes.push(closed + "は休業日の可能性があります（" + item.closed + "）");
    const hours = openHours(item.hours);
    if (hours && start != null && item.kind !== "stay" && item.kind !== "move" &&
        (start < hours.open || start >= hours.close || (end != null && end > hours.close)))
      notes.push("営業時間 " + clock(hours.open) + "〜" + clock(hours.close) + " の外です");
    return notes;
  }
  // 日ごとの予定に、前の予定からの移動と空き時間、警告を付ける。
  function day(t, n) {
    const items = M.dayItems(t, n);
    let moving = 0, warnings = 0;
    const rows = items.map((item, index) => {
      const prev = items[index - 1], warn = checks(t, item);
      let leg = null;
      if (prev) {
        const set = item.moveMin != null, hint = set ? null : guess(prev, item);
        const need = set ? item.moveMin : hint?.walk ?? null;
        if (set) moving += item.moveMin;
        const from = minutes(prev.end) ?? minutes(prev.time), at = minutes(item.time);
        let spare = null;
        if (from != null && at != null) {
          const left = at - from - (need || 0);
          if (left < 0 && (minutes(prev.end) != null || need)) warn.unshift("前の予定" + (prev.end ? "（" + prev.end + "まで）" : "") + "から" + (need ? "移動" + duration(need) + "で" : "") + "間に合いません（" + duration(-left) + "不足）");
          else if (minutes(prev.end) != null && left >= SPARE) spare = left;
        }
        leg = {minutes: set ? item.moveMin : null, by: item.moveBy || "", hint, spare};
      }
      warnings += warn.length;
      return {item, leg, warn};
    });
    const times = items.flatMap(i => [minutes(i.time), minutes(i.end)]).filter(x => x != null);
    return {rows, moving, warnings, first: times.length ? clock(Math.min(...times)) : "", last: times.length ? clock(Math.max(...times)) : ""};
  }
  function legText(leg) {
    if (!leg) return "";
    if (leg.minutes != null) return [leg.by, duration(leg.minutes)].filter(Boolean).join(" ");
    if (leg.hint?.walk) return "直線 " + leg.hint.km.toFixed(1) + "km · 徒歩なら約" + duration(leg.hint.walk) + "（目安）";
    if (leg.hint) return "直線 " + leg.hint.km.toFixed(leg.hint.km < 10 ? 1 : 0) + "km（移動時間は未入力）";
    return leg.by ? leg.by : "";
  }
  function summary(flow) {
    return [flow.first && flow.last && flow.first !== flow.last ? flow.first + "〜" + flow.last : "",
      flow.moving ? "移動 計" + duration(flow.moving) : "", flow.warnings ? "要確認 " + flow.warnings + "件" : ""].filter(Boolean).join(" · ");
  }
  const span = i => i.end ? (i.time || "未定") + "–" + i.end : i.time || "未定";
  return {day, legText, summary, span, duration, openHours, closedOn, guess};
})();
