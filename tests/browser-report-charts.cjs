// Run with node. Chart selection is deterministic and needs no provider or DOM.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const charts=vm.runInNewContext(readFileSync(require.resolve('../packs/browser/report.js'),'utf8')+'\nbrowserReportCharts');
function series(...values) {
  const data=new Map(values.map((v,i)=>[String(i),new Map([['metric',[v].flat().map((text,n)=>({text,source:{n:n+1}}))]])]));
  return charts(data,['metric']);
}
const [price]=series(['１，２００円','1200円'],'1,800円');
assert.equal(price.items[0].text,'１，２００円');
assert.equal(price.items[0].refs.join(','),'1,2');
assert.equal(price.items[1].percent,100);
assert(Math.abs(price.items[0].percent-200/3)<1e-7);
assert.equal(series('0人','25人')[0].items[0].percent,0);
assert.equal(series('2.5 %','5％')[0].items[0].percent,50);
assert.equal(series('$5','$10')[0].items[0].percent,50);
assert.equal(series('１２０円／月','240円/月')[0].items[0].percent,50);
for (const values of [
  ['10円'],['0円','0円'],['50人','50人'],['10円','20ドル'],['100円/月','500円/年'],['2025年','2026年'],
  ['25人','50人',''],['20人','30人〜'],['10人','最大20人'],['1,2円','12円'],
  ['20円（税込）','30円'],['1.2万円','300円'],['¥2','3円'],['-2%','5%'],
  ['20人',['10人','15人']],['12','16'],['v1','v2'],['1日','2時間'],['3人','4人<script>']
]) assert.equal(series(...values).length,0,JSON.stringify(values));
console.log('PASS: units, formatting, multiple citations, conflicting and missing data');
