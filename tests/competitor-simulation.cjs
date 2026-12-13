// Run with node --test tests/competitor-simulation.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const source = readFileSync(require.resolve('../docs/competitor-simulation.js'),'utf8');
const {project,run,histogram,cumulativeCounts} = vm.runInNewContext(source+'\nWatchSimulation');

const low = {users:10,price:100,unit:20,joins:1,churn:50,initial:100,monthly:5};
const high = {...low,joins:4,churn:0,initial:20,monthly:3};
const config = {plans:[[low,low,high]],weights:[500,0,500],period:2,baseline:1000,
  seed:1,monthly:true,count:10000};

test('monthly paths carry seats forward and pay only the first initial cost',()=>{
  // Possible seat counts: 6 -> 4 or 10, and 14 -> 8 or 18.
  const expected = [10*80-110,16*80-108,22*80-28,32*80-26];
  const [s] = run(config);
  const actual = new Set(Array.from(s.values,v=>v+config.baseline));
  assert.deepEqual(actual,new Set(expected));
  assert.ok(Math.abs(s.profit-expected.reduce((a,b)=>a+b)/4)<30);
  assert.equal(s.deficits,0);
  assert.ok(s.declines>2300 && s.declines<2700);
  assert.equal(s.p05,expected[0]-config.baseline);
  assert.equal(s.p95,expected[3]-config.baseline);
});

test('fixed trials use only complete scenario paths and ignore zero weights',()=>{
  const [s] = run({...config,monthly:false});
  const deltas = [low,high].map(plan=>project(plan,2)[1].profit-config.baseline);
  assert.deepEqual(new Set(s.values),new Set(deltas));
  assert.ok(Math.abs(s.mean-(deltas[0]+deltas[1])/2)<30);
});

test('strategies share draws and a seed reproduces the same results',()=>{
  const a = run({...config,plans:[...config.plans,...config.plans]});
  assert.deepEqual(a[0],a[1]);
  assert.deepEqual(a[0],run(config)[0]);
  assert.notDeepEqual(a[0].values,run({...config,seed:2})[0].values);
});

test('break-even, decline and deficit have separate thresholds',()=>{
  const [s] = run({...config,weights:[1000,0,0],baseline:690});
  assert.equal(s.mean,0);
  assert.equal(s.declines,0);
  assert.equal(s.deficits,0);
  const [loss] = run({...config,plans:[[low,low,low].map(p=>({...p,initial:1000}))]});
  assert.equal(loss.deficits,config.count);
  assert.equal(loss.declines,config.count);
});

test('histograms cover every observation once and split at zero',()=>{
  for (const values of [[0,0,0],[-1000000,-1,0,1,999999],[-2,-1],[0,1],[7,7]]) {
    const bins = histogram(values);
    assert.equal(bins.reduce((n,b)=>n+b.count,0),values.length);
    for (const {low,high,count} of bins) {
      assert.equal(count,values.filter(n=>low<=n && n<=high).length);
      assert.ok(high<0 || low>=0);
    }
  }
});

test('cumulative counts include ties in both tails and handle targets outside the sample',()=>{
  for (const sorted of [[-7,-7,-1,0,0,0,9],[0,0,0],[5],[-10,-1]]) {
    for (const target of [-100,-10,-7,-5,-1,0,1,5,9,100]) {
      const {atMost,atLeast,equal}=cumulativeCounts(sorted,target);
      assert.equal(atMost,sorted.filter(v=>v<=target).length);
      assert.equal(atLeast,sorted.filter(v=>v>=target).length);
      assert.equal(atMost+atLeast,sorted.length+equal);
    }
  }
});

test('cumulative counts on simulated profit match the decline and deficit counts',()=>{
  for (const monthly of [false,true]) {
    const [s]=run({...config,monthly});
    assert.equal(cumulativeCounts(s.values,-1).atMost,s.declines);
    assert.equal(cumulativeCounts(s.values,-config.baseline-1).atMost,s.deficits);
  }
});
