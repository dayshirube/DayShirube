// 試験用：JPEG に撮影日時と位置（EXIF）を差し込む。
function tiffBlock({taken, lat, lon}) {
  const tiff = Buffer.alloc(178);
  tiff.write('II', 0); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  const entry = (at, tag, type, count, value) => { tiff.writeUInt16LE(tag, at); tiff.writeUInt16LE(type, at + 2); tiff.writeUInt32LE(count, at + 4); tiff.writeUInt32LE(value, at + 8); };
  tiff.writeUInt16LE(2, 8); entry(10, 0x8769, 4, 1, 38); entry(22, 0x8825, 4, 1, 76);
  tiff.writeUInt16LE(1, 38); entry(40, 0x9003, 2, 20, 56); tiff.write(taken + '\0', 56, 'latin1');
  const dms = (at, value) => { const a = Math.abs(value), d = Math.floor(a), m = Math.floor((a - d) * 60), s = Math.round(((a - d) * 60 - m) * 60 * 100);
    [[d, 1], [m, 1], [s, 100]].forEach(([n, q], k) => { tiff.writeUInt32LE(n, at + k * 8); tiff.writeUInt32LE(q, at + k * 8 + 4); }); };
  tiff.writeUInt16LE(4, 76);
  entry(78, 1, 2, 2, 0); tiff.write(lat < 0 ? 'S' : 'N', 86, 'latin1');
  entry(90, 2, 5, 3, 130); dms(130, lat);
  entry(102, 3, 2, 2, 0); tiff.write(lon < 0 ? 'W' : 'E', 110, 'latin1');
  entry(114, 4, 5, 3, 154); dms(154, lon);
  return tiff;
}
function withExif(jpeg, meta) {
  const tiff = tiffBlock(meta), head = Buffer.from([0xFF, 0xE1, 0, 0]); head.writeUInt16BE(2 + 6 + tiff.length, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, Buffer.from('Exif\0\0', 'latin1'), tiff, jpeg.subarray(2)]);
}
// 画像を持たない最小の HEIF：ftyp・meta（iinf に Exif の項目、iloc に位置）・mdat。
function heifWithExif(meta, {version = 0} = {}) {
  const box = (type, ...parts) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(8 + body.length); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
  const full = (type, v, ...parts) => box(type, Buffer.from([v, 0, 0, 0]), ...parts);
  const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; }, u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const ftyp = box('ftyp', Buffer.from('heic', 'latin1'), u32(0), Buffer.from('mif1heic', 'latin1'));
  const hvc = full('infe', 2, u16(1), u16(0), Buffer.from('hvc1', 'latin1'), Buffer.from([0]));
  const exif = full('infe', 2, u16(7), u16(0), Buffer.from('Exif', 'latin1'), Buffer.from([0]));
  const iinf = full('iinf', 0, u16(2), hvc, exif);
  const payload = Buffer.concat([u32(6), Buffer.from('Exif\0\0', 'latin1'), tiffBlock(meta)]);
  const iloc = offset => version === 1
    ? full('iloc', 1, Buffer.from([0x44, 0x00]), u16(2), u16(1), u16(0), u16(0), u16(1), u32(0), u32(0), u16(7), u16(0), u16(0), u16(1), u32(offset), u32(payload.length))
    : full('iloc', 0, Buffer.from([0x44, 0x00]), u16(2), u16(1), u16(0), u16(1), u32(0), u32(0), u16(7), u16(0), u16(1), u32(offset), u32(payload.length));
  const metaBox = offset => full('meta', 0, full('hdlr', 0, u32(0), Buffer.from('pict', 'latin1'), Buffer.alloc(13)), iinf, iloc(offset));
  const start = ftyp.length + metaBox(0).length + 8;
  return Buffer.concat([ftyp, metaBox(start), box('mdat', payload)]);
}
module.exports = withExif;
module.exports.withExif = withExif;
module.exports.heifWithExif = heifWithExif;
