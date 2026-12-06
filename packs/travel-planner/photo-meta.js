/* 写真の撮影日時と位置（JPEG の EXIF）を読み、旅程のどの予定で撮ったかを決める。 */
window.TravelPhotoMeta = (() => {
  "use strict";
  const NEAR_KM = 1.5;
  // EXIF の TIFF 部分から、撮影日時（0x9003）と GPS の緯度経度を読む。壊れたデータは空で返す。
  function parse(buffer) {
    try {
      const v = new DataView(buffer);
      if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return {};
      let o = 2;
      while (o + 4 <= v.byteLength) {
        const marker = v.getUint16(o), size = v.getUint16(o + 2);
        if ((marker & 0xFF00) !== 0xFF00 || marker === 0xFFDA) break;
        if (marker === 0xFFE1 && v.getUint32(o + 4) === 0x45786966 && v.getUint16(o + 8) === 0) return tiff(v, o + 10);
        o += 2 + size;
      }
    } catch {}
    return {};
  }
  function tiff(v, t) {
    const little = v.getUint16(t) === 0x4949, u16 = p => v.getUint16(p, little), u32 = p => v.getUint32(p, little);
    const entries = start => {
      const out = new Map(), n = u16(start);
      for (let i = 0; i < n; i++) { const e = start + 2 + i * 12; out.set(u16(e), {type: u16(e + 2), count: u32(e + 4), at: e + 8}); }
      return out;
    };
    const text = e => { const at = e.count > 4 ? t + u32(e.at) : e.at; let s = ""; for (let i = 0; i < e.count - 1; i++) s += String.fromCharCode(v.getUint8(at + i)); return s; };
    const degrees = e => { const at = t + u32(e.at); const r = k => u32(at + k * 8) / (u32(at + k * 8 + 4) || 1); return r(0) + r(1) / 60 + r(2) / 3600; };
    const ifd0 = entries(t + u32(t + 4)), out = {};
    const exifAt = ifd0.get(0x8769), gpsAt = ifd0.get(0x8825);
    if (exifAt) {
      const taken = entries(t + u32(exifAt.at)).get(0x9003);
      const m = taken && /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(text(taken));
      if (m) { out.date = m[1] + "-" + m[2] + "-" + m[3]; out.time = m[4] + ":" + m[5]; }
    }
    if (gpsAt) {
      const g = entries(t + u32(gpsAt.at));
      if (g.get(2) && g.get(4)) {
        const lat = degrees(g.get(2)) * (g.get(1) && text(g.get(1)) === "S" ? -1 : 1);
        const lon = degrees(g.get(4)) * (g.get(3) && text(g.get(3)) === "W" ? -1 : 1);
        if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon)) Object.assign(out, {lat, lon});
      }
    }
    return out;
  }
  // HEIC・HEIF（iPhone の標準）：meta の中の iinf で種類が Exif の項目を探し、iloc でファイル内の位置を得る。
  function heifExif(buffer) {
    try {
      const v = new DataView(buffer), end = v.byteLength;
      const boxes = (from, to) => {
        const out = [];
        for (let o = from; o + 8 <= to;) {
          let size = v.getUint32(o), head = 8;
          const type = String.fromCharCode(v.getUint8(o+4), v.getUint8(o+5), v.getUint8(o+6), v.getUint8(o+7));
          if (size === 1) { size = Number(v.getBigUint64(o + 8)); head = 16; } else if (size === 0) size = to - o;
          if (size < head) break;
          out.push({type, at: o + head, end: Math.min(o + size, to)});
          o += size;
        }
        return out;
      };
      const top = boxes(0, end);
      if (top[0]?.type !== "ftyp") return null;
      const meta = top.find(b => b.type === "meta");
      if (!meta) return null;
      const parts = boxes(meta.at + 4, meta.end), iinf = parts.find(b => b.type === "iinf"), iloc = parts.find(b => b.type === "iloc");
      if (!iinf || !iloc) return null;
      const infVersion = v.getUint8(iinf.at);
      let exifId = null;
      for (const infe of boxes(iinf.at + 4 + (infVersion ? 4 : 2), iinf.end).filter(b => b.type === "infe")) {
        const version = v.getUint8(infe.at), id = version >= 3 ? v.getUint32(infe.at + 4) : v.getUint16(infe.at + 4);
        const typeAt = infe.at + 4 + (version >= 3 ? 4 : 2) + 2;
        if (version >= 2 && String.fromCharCode(v.getUint8(typeAt), v.getUint8(typeAt+1), v.getUint8(typeAt+2), v.getUint8(typeAt+3)) === "Exif") { exifId = id; break; }
      }
      if (exifId == null) return null;
      const version = v.getUint8(iloc.at);
      let o = iloc.at + 4;
      const sizes = v.getUint8(o), more = v.getUint8(o + 1);
      const offsetSize = sizes >> 4, lengthSize = sizes & 15, baseSize = more >> 4, indexSize = version ? more & 15 : 0;
      o += 2;
      const num = n => n === 0 ? 0 : n === 4 ? v.getUint32(o) : n === 8 ? Number(v.getBigUint64(o)) : n === 2 ? v.getUint16(o) : NaN;
      const take = n => { const x = num(n); o += n; return x; };
      const count = version < 2 ? take(2) : take(4);
      for (let i = 0; i < count; i++) {
        const id = version < 2 ? take(2) : take(4);
        const method = version ? take(2) & 15 : 0;
        take(2);
        const base = take(baseSize), extents = take(2);
        let first = null;
        for (let e = 0; e < extents; e++) {
          if (indexSize) take(indexSize);
          const offset = take(offsetSize), length = take(lengthSize);
          first ??= {offset: base + offset, length};
        }
        if (id === exifId) return method === 0 && first ? first : null;
      }
    } catch {}
    return null;
  }
  async function read(file) {
    const jpeg = /jpe?g$/i.test(file.type || "") || /\.jpe?g$/i.test(file.name || "");
    const heif = /hei[cf]$/i.test(file.type || "") || /\.hei[cf]$/i.test(file.name || "");
    if (jpeg) return parse(await file.slice(0, 256 * 1024).arrayBuffer());
    if (!heif) return {};
    try {
      const where = heifExif(await file.slice(0, 512 * 1024).arrayBuffer());
      if (!where || where.length < 10 || where.length > 1024 * 1024) return {};
      const blob = new DataView(await file.slice(where.offset, where.offset + where.length).arrayBuffer());
      return tiff(blob, 4 + blob.getUint32(0));
    } catch { return {}; }
  }
  const minutes = hm => /^\d{2}:\d{2}$/.test(hm || "") ? Number(hm.slice(0,2)) * 60 + Number(hm.slice(3)) : null;
  function km(a, b) {
    const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat/2) ** 2 + Math.cos(a.lat*rad) * Math.cos(b.lat*rad) * Math.sin(dLon/2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  }
  // 撮影日から何日目かを出し、その日の予定のうち、位置が1.5km以内で最も近いもの、
  // 位置が無ければ撮影時刻を含む（または直前に始まった）ものを選ぶ。
  function match(trip, meta) {
    if (!trip?.start || !meta.date) return "";
    const day = Math.round((pd(meta.date) - pd(trip.start)) / 864e5) + 1;
    if (day < 1 || day > trip.days) return "";
    const items = TravelModel.dayItems(trip, day);
    if (Number.isFinite(meta.lat)) {
      const near = items.filter(TravelModel.placed).map(i => [i, km(i, meta)]).filter(([, d]) => d <= NEAR_KM).sort((a, b) => a[1] - b[1])[0];
      if (near) return near[0].id;
    }
    const at = minutes(meta.time);
    if (at == null) return "";
    const during = items.find(i => minutes(i.time) != null && minutes(i.end) != null && minutes(i.time) <= at && at < minutes(i.end));
    if (during) return during.id;
    const started = items.filter(i => minutes(i.time) != null && minutes(i.time) <= at);
    return started.length ? started[started.length - 1].id : "";
  }
  const dayOf = (trip, date) => trip?.start && date ? Math.round((pd(date) - pd(trip.start)) / 864e5) + 1 : 0;
  return {parse, read, match, dayOf, heifExif};
})();
