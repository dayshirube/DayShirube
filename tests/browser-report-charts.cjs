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
function plot(title,labels,values,separate=false) {
  const data=new Map(labels.map((name,i)=>[name,new Map([[title,[{text:values[i],source:{n:separate?i+1:1}}]]])]));
  return charts(data,[title])[0];
}
const months=['2026年3月','2025-12','2026年1月'];
const trend=plot('利用者',months,['15人','10人','0人'],true);
assert.equal(trend.type,'line');
assert.equal(trend.items.map(i=>i.text).join(','),'10人,0人,15人');
assert.equal(trend.items[0].refs[0],2);
assert.equal(trend.items[2].time-trend.items[0].time,3);
const shares=['20%','35%','45%'], names=['東','西','北'];
for(const labels of [['2023年','2024年','2025年'],['2024Q1','2024年第2四半期','2024Q3'],
  ['2024-02-29','2024/03/01','2024年3月2日']]) assert.equal(plot('構成比',labels,shares).type,'line');
for(const labels of [['2024年','2024','2025年'],['2026-01','2026-02','2026年'],['2025-02-29','2025-03-01','2025-03-02']])
  assert.equal(plot('売上',labels,shares).type,'bar');
assert.equal(plot('市場シェア',names,shares).type,'pie');
assert.equal(plot('Market share',names,shares).items[1].percent,35);
assert.equal(plot('構成比',names.slice(0,2),['50%','50%']).type,'pie');
assert.equal(plot('満足度',names,shares).type,'bar');
assert.equal(plot('シェア増減',names,shares).type,'bar');
assert.equal(plot('構成比',names,shares,true).type,'bar');
assert.equal(plot('構成比',names,['25%','25%','49.9%']).type,'bar');
assert.equal(plot('構成比',names,['20人','35人','45人']).type,'bar');
console.log('PASS: chronological ordering, interval sizes, source IDs and composition checks');

function trends(columns) {
  const data=new Map(months.map((date,i)=>[date,new Map(columns.map((values,j)=>['C'+j,
    [values[i]].flat().filter(Boolean).map(text=>({text,source:{n:10*j+i}}))]))]));
  return charts(data,columns.map((_,j)=>'C'+j));
}
const a=['80件','20件','40件'], b=['200件','160件','90件'], flat=['0件','0件','0件'];
const counts=['10人','20人','40人'];
const [combined,people]=trends([counts,a,b,flat]);
assert.equal(combined.series.length,3);
assert.equal(combined.max,200);
assert.equal(combined.series[0].items.map(i=>i.percent).join(','),'10,20,40');
assert.equal(combined.series[1].items.map(i=>i.refs[0]).join(','),'21,22,20');
assert.equal(combined.series[2].items[0].percent,0);
assert.equal(people.type,'line');
assert.equal(people.series,undefined);
assert.equal(trends([flat,flat]).length,0);
assert.equal(trends([a,b,flat,a,b])[0].series.length,5);
for(const incomplete of [['20件',null,'40件'],['20件','30人','40件'],['20件',['30件','31件'],'40件']]) {
  const [single]=trends([a,incomplete]);
  assert.equal(single.series,undefined);
  assert.equal(single.items[0].percent,25);
}
console.log('PASS: shared scale, multiple units, constant series, incomplete and conflicting observations');
