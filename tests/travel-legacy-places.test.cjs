const assert = require('node:assert/strict');
const {test} = require('node:test');
global.window = global;
require('./travel-dsui-stub.cjs');   // 部品（DSUI）
require('../packs/travel-planner/destinations.js');
require('../packs/travel-planner/travel-model.js');
const {dest, template, withPlaceDetails} = TravelModel;
const infoKeys = ['address', 'hours', 'closed', 'hoursChecked', 'hoursUrl'];

function legacy(city) {
  const trip = template(dest(city));
  for (const item of trip.items) for (const key of infoKeys) delete item[key];
  return trip;
}

test('元の場所だけに現地情報を補い、予約URL・予定時刻・費用を保持する', () => {
  const trip = legacy('lisbon');
  const original = trip.items[0];
  Object.assign(original, {url:'https://example.org/reservation', day:3, time:'18:30', amount:42});
  const result = withPlaceDetails(trip).items[0];
  const official = dest('lisbon').items[0];
  assert.equal(result.hoursUrl, official.url);
  assert.equal(result.hours, official.hours);
  assert.equal(result.hoursChecked, official.hoursChecked);
  for (const key of ['url','day','time','amount']) assert.equal(result[key], original[key]);
  assert.equal(original.hours, undefined);
  assert.deepEqual(withPlaceDetails(withPlaceDetails(trip)), withPlaceDetails(trip));
});

test('名称・種別・座標・場所・表紙が異なる予定と旧版の市場には店の情報を付けない', () => {
  for (const [key, value] of [['name','別の広場'],['kind','food'],['lat',38.7],['lon',-9.1],['place','別の地区']]) {
    const trip = legacy('lisbon');
    trip.items[0][key] = value;
    assert.equal(withPlaceDetails(trip).items[0].hours, undefined, key);
  }
  const wrong = {...legacy('lisbon'), cover:'kyoto'};
  assert.equal(withPlaceDetails(wrong).items[0].hours, undefined);
  for (const [city,id,name] of [['kyoto','k-market','錦市場で昼ごはん'],['seoul','s-market','広蔵市場でピンデトッ']]) {
    const trip = legacy(city);
    trip.items.find(item => item.id === id).name = name;
    assert.equal(withPlaceDetails(trip).items.find(item=>item.id === id).address, undefined);
  }
});

test('明示的な空文字を尊重し、独自の営業時間に見本の確認日を付けない', () => {
  const trip = legacy('lisbon');
  Object.assign(trip.items[0], {address:'', hoursUrl:'', hoursChecked:''});
  trip.items[1].hours = '予約書に指定された時間';
  const [cleared, edited] = withPlaceDetails(trip).items;
  assert.deepEqual([cleared.address,cleared.hoursUrl,cleared.hoursChecked], ['', '', '']);
  assert.ok(cleared.hours);
  assert.ok(edited.address);
  assert.equal(edited.hours, '予約書に指定された時間');
  assert.equal(edited.hoursChecked, undefined);
  assert.equal(edited.hoursUrl, undefined);
});
