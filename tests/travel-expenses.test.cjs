// 旅行ごとの現地通貨と日本円払いを別々に集計する。旧形式は現地通貨として読む。
const assert = require('node:assert/strict');
const {test} = require('node:test');
global.window = global;
require('./travel-dsui-stub.cjs');   // 部品（DSUI）
require('../packs/travel-planner/travel-model.js');
const {expenses, money} = TravelModel;

const item = (kind, amount, priceCurrency, day = 1) => ({kind, amount, priceCurrency, day});
const checkout = (items, rate = null, currency = 'EUR') => expenses({
  items, currency, fx: rate == null ? null : {currency, rate},
});

test('海外の複数通貨は支払通貨を保ち、選択したレートで一度だけ合算する', () => {
  const items = [item('move', 80000, 'JPY'), {day:1, kind:'move', amount:10},
    item('stay', 80, null), item('food', null), item('sight', 0), item('move', 100, 'JPY', 0)];
  const pending = checkout(items);
  assert.equal(pending.yen, null);
  assert.deepEqual(pending.charts.map(row => [row.currency,row.total]), [['EUR',90],['JPY',80000]]);
  assert.equal(pending.originalAmounts(2), money(45,'EUR') + ' ＋ ' + money(40000));
  const converted = checkout(items, 175);
  assert.equal(converted.yen, 95750);
  assert.equal(converted.unknown, 1);
  assert.deepEqual(converted.charts[0].byKind, {move:81750,stay:14000,sight:0});
  assert.equal(converted.charts[0].total, 95750);
});

test('円のみで支払う海外旅行と国内旅行には為替が要らない', () => {
  const foreign = checkout([item('move', 20000, 'JPY'), item('sight', 0), item('food', null)]);
  assert.equal(foreign.yen, 20000);
  assert.equal(foreign.converted, false);
  assert.equal(foreign.unknown, 1);
  assert.equal(checkout([item('sight', 0)]).yen, 0);
  const domestic = checkout([item('stay', 30000), item('move', 6000, 'JPY')], null, 'JPY');
  assert.equal(domestic.yen, 36000);
  assert.deepEqual(domestic.payments.map(row=>row.total), [36000]);
});

test('未入力と無料を区別し、候補・異なる通貨の古いレートは合計に使わない', () => {
  const empty = checkout([item('sight',null),item('stay',20000,'JPY',0)]);
  assert.equal(empty.yen, null);
  assert.equal(empty.unknown, 1);
  assert.equal(empty.originalAmounts(), '未入力');
  assert.deepEqual(empty.charts, []);
  const mismatch = expenses({items:[item('move',3)],currency:'KRW',fx:{currency:'EUR',rate:175}});
  assert.equal(mismatch.yen, null);
  assert.equal(mismatch.payments[0].currency, 'KRW');
});

test('しおりの小計・日別の金額・1人分の換算に正しい支払通貨を使う', () => {
  global.TravelDestinations = [];
  global.esc = value => String(value ?? '');
  require('../packs/travel-planner/places.js');
  require('../packs/travel-planner/flow.js');
  require('../packs/travel-planner/prep.js');
  require('../packs/travel-planner/booklet.js');
  const trip = {id:'test', title:'二人旅', days:1, travelers:2, currency:'EUR', budget:100000, guide:[],
    items:[{...item('move',40000,'JPY'),name:'空港までの航空券'}, {...item('stay',100),name:'宿'}]};
  const pending = TravelBook.documentHtml(trip);
  assert.ok(pending.includes('現地通貨払い（EUR）') && pending.includes('日本円払い（JPY）'));
  assert.ok(pending.includes(money(50,'EUR') + ' ＋ ' + money(20000)));
  assert.ok(pending.includes('円換算レート未設定'));
  assert.ok(!pending.includes(money(40000,'EUR')));
  const converted = TravelBook.documentHtml({...trip,fx:{currency:'EUR',rate:175,date:'2026-12-01'}});
  assert.ok(converted.includes('<p class="total">約 ' + money(57500) + '</p>'));
  assert.ok(converted.includes('1人分 約 ' + money(28750)));
  assert.ok(converted.includes('残り ' + money(42500)));
});

test('実費は円払いと現地通貨払いを分けて足し、記録した日だけ見積と比べる', () => {
  require('../packs/travel-planner/costs.js');
  const trip = {currency:'EUR', fx:{currency:'EUR', rate:180}, travelers:2, days:2,
    items:[{id:'a', day:1, kind:'stay', amount:100}, {id:'b', day:2, kind:'food', amount:20}, {id:'c', day:2, kind:'move', amount:null}],
    spend:[{day:1, kind:'stay', amount:90}, {day:0, kind:'shop', amount:3000, priceCurrency:'JPY'}]};
  const c = TravelCosts.compute(trip);
  assert.equal(c.missing, 1);
  assert.equal(TravelCosts.yen(trip, c.real), 90 * 180 + 3000);
  assert.equal(TravelCosts.yen(trip, c.recorded), 100 * 180, '支出のない2日目の見積は比べない');
  assert.equal(TravelCosts.yen({...trip, fx:null}, c.real), null, 'レートが無ければ円にそろえない');
  assert.equal(TravelCosts.yen({currency:'JPY'}, {local:500, jpy:0}), 500);
});

test('割り勘：立て替えと負担から差を出し、少ない受け渡しで精算する', () => {
  require('../packs/travel-split/settlement.js');
  require('../packs/travel-planner/split.js');
  const members = ['田中', '佐藤', '鈴木'];
  const trip = {currency: 'EUR', fx: {currency: 'EUR', rate: 180}, members, spend: [
    {amount: 300, paidBy: '田中', split: []},
    {amount: 60, paidBy: '佐藤', split: ['佐藤', '鈴木']},
    {amount: 9000, priceCurrency: 'JPY', paidBy: '鈴木', split: []},
    {amount: 50, paidBy: '', split: []},
  ], settlements: []};
  const s = TravelSplit.settle(trip);
  assert.equal(s.cur, 'JPY');
  assert.equal(s.unpaid, 1, '払った人の無い支出は精算に入れない');
  const by = Object.fromEntries(s.rows.map(r => [r.name, Math.round(r.balance)]));
  // 合計 300€×180 + 60€×180 + 9000円 = 73,800円。田中の負担 21,000、佐藤・鈴木は 26,400。
  assert.deepEqual(by, {田中: 33000, 佐藤: -15600, 鈴木: -17400});
  assert.deepEqual(s.transfers, [{from: '鈴木', to: '田中', amount: 17400}, {from: '佐藤', to: '田中', amount: 15600}]);
  const paid = TravelSplit.settle({...trip, settlements: [{from: '鈴木', to: '田中', amount: 17400, priceCurrency: 'JPY'}]});
  assert.deepEqual(paid.transfers, [{from: '佐藤', to: '田中', amount: 15600}], '精算した分を差し引く');
  const noRate = TravelSplit.settle({...trip, fx: null});
  assert.equal(noRate.cur, null, 'レートが無く円と現地通貨が混ざると計算しない');
  const local = TravelSplit.settle({...trip, fx: null, spend: trip.spend.slice(0, 2)});
  assert.equal(local.cur, 'EUR');
  assert.deepEqual(local.transfers.map(m => [m.from, m.to, m.amount]), [['鈴木', '田中', 130], ['佐藤', '田中', 70]]);
  assert.equal(TravelSplit.settle({members: ['一人']}).ready, false);
});

test('割り勘グループは余った1円を割り当て、支払いを記録すると全員の残高が0になる', () => {
  require('../packs/travel-split/settlement.js');
  const group = {currency: 'JPY', members: ['青木', '林', '森'], spend: [{amount: 100, paidBy: '森'}]};
  const {rows, transfers} = SplitSettlement.settle(group);
  assert.deepEqual(rows.map(row => row.share), [34, 33, 33]);
  assert.equal(transfers.reduce((total, row) => total + row.amount, 0), 67);
  const settled = SplitSettlement.settle({...group, settlements: transfers});
  assert.deepEqual(settled.rows.map(row => row.balance), [0, 0, 0]);
  assert.deepEqual(settled.transfers, []);
});
