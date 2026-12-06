// 写真の撮影日時と位置を読み、旅程の予定に結びつける。
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {withExif, heifWithExif} = require('./travel-exif.cjs');
const {execFileSync} = require('node:child_process');
const {mkdtempSync, writeFileSync, readFileSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
global.window = global;
require('./travel-dsui-stub.cjs');   // 部品（DSUI）
global.pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
require('../packs/travel-planner/travel-model.js');
require('../packs/travel-planner/photo-meta.js');
const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xD9]);
const view = buf => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);

test('EXIF の撮影日時と南西の位置を読み、壊れたデータは空にする', () => {
  const meta = TravelPhotoMeta.parse(view(withExif(jpeg, {taken: '2027:04:04 10:40:12', lat: 38.6979, lon: -9.2068})));
  assert.equal(meta.date, '2027-04-04');
  assert.equal(meta.time, '10:40');
  assert.ok(Math.abs(meta.lat - 38.6979) < 1e-4 && Math.abs(meta.lon + 9.2068) < 1e-4);
  assert.deepEqual(TravelPhotoMeta.parse(view(Buffer.from('not a jpeg'))), {});
  assert.deepEqual(TravelPhotoMeta.parse(view(withExif(jpeg, {taken: 'x', lat: 0, lon: 0}).subarray(0, 40))), {});
});

test('位置が近い予定、無ければ撮影時刻の予定に結びつける', () => {
  const trip = {start: '2027-04-03', days: 3, items: [
    {id: 'ride', kind: 'move', day: 2, time: '09:00', end: '09:40', lat: 38.7136, lon: -9.1373},
    {id: 'monastery', kind: 'sight', day: 2, time: '10:30', end: '12:30', lat: 38.6979, lon: -9.2068},
    {id: 'pastry', kind: 'food', day: 2, time: '13:00', lat: 38.6975, lon: -9.2032},
  ]};
  const match = meta => TravelPhotoMeta.match(trip, meta);
  assert.equal(match({date: '2027-04-04', time: '13:10', lat: 38.6976, lon: -9.2033}), 'pastry', '時刻より位置を優先');
  assert.equal(match({date: '2027-04-04', time: '11:00'}), 'monastery');
  assert.equal(match({date: '2027-04-04', time: '10:00'}), 'ride', '始まった直前の予定');
  assert.equal(match({date: '2027-04-04', time: '08:00'}), '');
  assert.equal(match({date: '2027-04-09', time: '11:00'}), '', '旅の日程の外');
  assert.equal(TravelPhotoMeta.match({...trip, start: ''}, {date: '2027-04-04', time: '11:00'}), '');
});

const asFile = (buf, name, type) => ({name, type, slice: (a, b) => ({arrayBuffer: async () => view(buf.subarray(a, b))})});

test('iPhone の HEIC から撮影日時と位置を読む（iloc の版0・版1）', async () => {
  for (const version of [0, 1]) {
    const heic = heifWithExif({taken: '2027:04:04 11:05:30', lat: 38.698, lon: -9.2066}, {version});
    const meta = await TravelPhotoMeta.read(asFile(heic, 'IMG_0001.HEIC', 'image/heic'));
    assert.equal(meta.date, '2027-04-04');
    assert.equal(meta.time, '11:05');
    assert.ok(Math.abs(meta.lon + 9.2066) < 1e-4);
  }
  assert.deepEqual(await TravelPhotoMeta.read(asFile(Buffer.from('not heif at all'), 'a.heic', '')), {});
  assert.deepEqual(await TravelPhotoMeta.read(asFile(heifWithExif({taken: 'x', lat: 0, lon: 0}).subarray(0, 60), 'a.heic', '')), {});
});

test('Mac の sips が書いた本物の HEIC からも読む', {skip: process.platform !== 'darwin'}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'heic-meta-'));
  try {
    // 1×1 の JPEG に撮影情報を入れ、Apple の画像処理で HEIC に変換する（撮影情報は引き継がれる）。
    const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AH//Z', 'base64');
    writeFileSync(join(dir, 'in.jpg'), withExif(jpeg, {taken: '2027:04:04 11:05:30', lat: 38.698, lon: -9.2066}));
    try { execFileSync('sips', ['-s', 'format', 'heic', join(dir, 'in.jpg'), '--out', join(dir, 'out.heic')], {stdio: 'ignore'}); }
    catch { t.skip('sips で HEIC を作れない環境'); return; }
    const meta = await TravelPhotoMeta.read(asFile(readFileSync(join(dir, 'out.heic')), 'out.heic', 'image/heic'));
    assert.equal(meta.date, '2027-04-04');
    assert.equal(meta.time, '11:05');
    assert.ok(Math.abs(meta.lat - 38.698) < 1e-3 && Math.abs(meta.lon + 9.2066) < 1e-3, JSON.stringify(meta));
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
