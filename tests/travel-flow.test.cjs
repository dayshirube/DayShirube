// 1日の流れ：終了時刻と移動から、空き時間・間に合わない予定・休業日・営業時間外を出す。
const assert = require('node:assert/strict');
const {test} = require('node:test');
global.window = global;
require('./travel-dsui-stub.cjs');   // 部品（DSUI）
global.pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
global.addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
require('../packs/travel-planner/travel-model.js');
require('../packs/travel-planner/flow.js');
const stop = (id, time, more = {}) => ({id, kind: 'sight', name: id, day: 1, time, ...more});
const trip = (items, start = '2027-04-05') => ({start, days: 2, items});

test('終了時刻と移動から空き時間を出し、間に合わない予定に印を付ける', () => {
  const easy = TravelFlow.day(trip([stop('a', '09:00', {end: '10:00'}), stop('b', '12:00', {moveMin: 20, moveBy: '徒歩'})]), 1);
  assert.equal(easy.rows[1].leg.spare, 100);
  assert.equal(TravelFlow.legText(easy.rows[1].leg), '徒歩 20分');
  assert.equal(TravelFlow.summary(easy), '09:00〜12:00 · 移動 計20分');
  const tight = TravelFlow.day(trip([stop('a', '09:00', {end: '10:00'}), stop('b', '10:10', {moveMin: 25})]), 1);
  assert.match(tight.rows[1].warn[0], /10:00まで.*移動25分で間に合いません（15分不足）/);
  assert.equal(tight.warnings, 1);
  const unknown = TravelFlow.day(trip([stop('a', '09:00'), stop('b', '09:30')]), 1);
  assert.deepEqual(unknown.rows[1].warn, [], '終了も移動も未入力なら判断しない');
});

test('座標から徒歩の目安を出し、遠い区間は距離だけにする', () => {
  const near = TravelFlow.day(trip([stop('a', '09:00', {lat: 35.0, lon: 135.0}), stop('b', '10:00', {lat: 35.009, lon: 135.0})]), 1);
  assert.match(TravelFlow.legText(near.rows[1].leg), /^直線 1\.0km · 徒歩なら約15分（目安）$/);
  const far = TravelFlow.day(trip([stop('a', '09:00', {lat: 35.0, lon: 135.0}), stop('b', '10:00', {lat: 35.2, lon: 135.0})]), 1);
  assert.match(TravelFlow.legText(far.rows[1].leg), /^直線 22km（移動時間は未入力）$/);
});

test('休業日の曜日・日付と、1つだけ書かれた営業時間の外を知らせる', () => {
  const monday = stop('m', '10:00', {closed: '月曜、1月1日'});
  assert.equal(TravelFlow.closedOn(trip([monday]), monday), '月曜日');
  const easter = stop('e', '10:00', {closed: '月曜、1月1日、復活祭の日曜、5月1日'});
  assert.equal(TravelFlow.closedOn(trip([easter], '2027-04-04'), easter), '', '「復活祭の日曜」は毎週の日曜休みではない');
  assert.equal(TravelFlow.closedOn(trip([stop('w', '10:00', {closed: 'Closed Mondays'})]), stop('w', '10:00', {closed: 'Closed Mondays'})), '', '英文は先頭か区切りの直後だけ');
  assert.equal(TravelFlow.closedOn(trip([stop('w', '10:00', {closed: 'Mondays, public holidays'})]), stop('w', '10:00', {closed: 'Mondays, public holidays'})), '月曜日');
  const xmas = stop('x', '10:00', {closed: '12月24・25・31日'});
  assert.equal(TravelFlow.closedOn(trip([xmas], '2027-12-25'), xmas), '12月25日');
  assert.equal(TravelFlow.closedOn(trip([xmas], '2027-12-26'), xmas), '');
  const yearEnd = stop('y', '10:00', {closed: '12月28〜31日の一般拝観は休み。'});
  assert.equal(TravelFlow.closedOn(trip([yearEnd], '2027-12-30'), yearEnd), '12月30日');
  assert.equal(TravelFlow.closedOn(trip([yearEnd], '2027-12-27'), yearEnd), '');
  assert.equal(TravelFlow.closedOn(trip([monday], ''), monday), '', '出発日が未定なら判断しない');
  const late = stop('l', '17:30', {end: '18:30', hours: '10:00〜18:00、最終入館17:30。'});
  assert.match(TravelFlow.day(trip([late]), 1).rows[0].warn.join(), /営業時間 10:00〜18:00 の外/);
  assert.deepEqual(TravelFlow.openHours('08:00〜21:00。7〜9月は22:00まで。'), {open: 480, close: 1260});
  assert.equal(TravelFlow.openHours('平日 9:00-12:00、13:00-17:00'), null, '時間帯が複数なら判断しない');
});
