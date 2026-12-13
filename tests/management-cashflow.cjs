const test=require('node:test');
const assert=require('node:assert/strict');
const cf=require('../docs/management-analysis/cashflow.js');
const rows=cf.history([[535040,392000],[564480,423000],[574720,411000],
  [604160,463000],[620800,475000],[640000,500000]]);
test('monthly statements reconcile independently with receipts, costs and financing',()=>{
  let prev=cf.opening;
  for (const r of rows) {
    assert.equal(r.cash,prev.cash+r.receipts-r.sales+r.contribution-r.fixed+r.investing+r.loan-r.repayment);
    assert.equal(r.cash,prev.cash+r.operating+r.investing+r.financing);
    assert.equal(r.assets,r.equity+r.debt);
    assert.equal(r.equity,prev.equity+r.profit);
    prev=r;
  }
  assert.deepEqual(rows.map(r=>r.net),[-18512,14168,-112072,204168,70008,-65760]);
  assert.equal(prev.cash,852000);
  assert.equal(prev.profit,110000);
  assert.equal(prev.operating,114240);
});
test('initial expense and equipment purchase only affect month one, deferred sales roll forward',()=>{
  const series=[{revenue:600000,profit:300000},{revenue:1200000,profit:800000}];
  const pair=cf.forecast(rows.at(-1),series,{...cf.defaults,investment:100000,deferred:100});
  assert.deepEqual(pair.map(r=>r.receipts),[192000,600000]);
  assert.deepEqual(pair.map(r=>r.investing),[-100000,0]);
  assert.deepEqual(pair.map(r=>r.contribution),[300000,500000]);
  assert.deepEqual(pair.map(r=>r.cash),[244000,344000]);
  assert.equal(cf.forecast(rows.at(-1),series,{...cf.defaults,deferred:0})[0].receipts,792000);
});
test('debt and equipment cannot be reduced below zero',()=>{
  const input={...cf.defaults,sales:0,contribution:0};
  const last=cf.close({...cf.opening,debt:456,equipment:200},input);
  assert.equal(last.depreciation,200);
  assert.equal(last.repayment,456);
  const next=cf.close(last,input);
  assert.equal(next.debt,0);
  assert.equal(next.equipment,0);
  assert.equal(next.repayment,0);
  assert.equal(next.depreciation,0);
});
test('minimum cash, reserve and funding gap are distinct, including equal balances',()=>{
  const calc=(values,threshold)=>cf.outlook(values.map(cash=>({cash})),threshold);
  assert.deepEqual(calc([30,20,0,-5,-5],30),{low:-5,lowIndex:3,below:1,short:3,need:35});
  assert.deepEqual(calc([0,10,20],0),{low:0,lowIndex:0,below:-1,short:-1,need:0});
});
