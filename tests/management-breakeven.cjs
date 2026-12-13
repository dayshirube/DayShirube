const test=require('node:test');
const assert=require('node:assert/strict');
const {analyze,inputs}=require('../docs/management-analysis/breakeven.js');
const cash=require('../docs/management-analysis/cashflow.js');
const sample={sales:640000,variable:140000,users:500,fixed:390000,count:500};

test('November ties back to the operating statement',()=>{
  const closing=cash.close(cash.opening,{...cash.defaults,sales:640000,contribution:500000});
  assert.deepEqual(inputs(closing,500),sample);
  const result=analyze(sample);
  assert.equal(result.profit,closing.profit);
  assert.equal(result.threshold,499200);
  assert.equal(result.safety,22);
  assert.equal(result.margin,140800);
  assert.equal(result.ratio,78.125);
  assert.equal(result.required,390);
  assert.equal(result.profitable,391);
});
test('actual break-even, one seat above and one below',()=>{
  const calc=count=>analyze({...sample,count});
  assert.equal(calc(390).profit,0);
  assert.equal(calc(390).safety,0);
  assert.equal(calc(391).profit,1000);
  assert.equal(calc(389).profit,-1000);
  assert.equal(calc(350).margin,-51200);
  assert.equal(calc(350).profit,-40000);
  assert.ok(calc(350).safety<0);
  assert.equal(calc(0).safety,null);
  assert.equal(calc(0).profit,-390000);
});
test('partial seats round up only for the required count',()=>{
  const r=analyze({...sample,fixed:390001});
  assert.equal(r.required,391);
  assert.equal(r.profitable,391);
  assert.equal(r.threshold,499201.28);
  for (const [sales,contribution,users] of [[535040,392000,418],[564480,423000,441],[574720,411000,449],[604160,463000,472],[620800,475000,485]]) {
    const t={sales,variable:sales-contribution,users,count:users,fixed:390000};
    const out=analyze(t);
    assert.equal(out.profit,contribution-t.fixed);
    assert.ok(analyze({...t,count:out.required}).profit>=0);
    assert.ok(analyze({...t,count:out.required-1}).profit<0);
  }
});
test('nonpositive contribution has no attainable break-even point',()=>{
  for (const variable of [640000,690000]) {
    const r=analyze({...sample,variable});
    for (const key of ['threshold','margin','safety','required','profitable']) assert.equal(r[key],null);
    assert.ok(r.profit<0);
  }
});
