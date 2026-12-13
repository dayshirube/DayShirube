const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=require.resolve('../docs/management-analysis/cloud-cost-link/main.js');
const summarize=require(source);
const month='2028-02';
const sample=()=>({v:1,fx:150,months:{[month]:{
  through:'2028-02-29',services:[{yen:15.25},{yen:6}],daily:[{prod:100}],
  ai:{through:'2028-02-28',rows:[{usd:0.25},{usd:0.15}]} }},
  fixed:[{status:'active',cycle:'month',currency:'JPY',amount:30},
    {status:'active',cycle:'year',currency:'USD',amount:24,verify:true},
    {status:'planned',cycle:'month',currency:'USD',amount:200},
    {status:'active',cycle:'once',currency:'JPY',amount:10000}]});

test('only approved aggregates leave the provider, with separate coverage dates',()=>{
  const data=sample(), copy=structuredClone(data);
  assert.deepEqual(summarize(data,month),{state:'ok',month,azure:21.25,azureDate:'2028-02-29',
    ai:60,aiDate:'2028-02-28',fx:150,fixed:330,unverified:true});
  assert.deepEqual(data,copy);
  assert.equal(summarize(data,'2028-03').state,'empty');
  assert.equal(summarize({...data,v:2},month).state,'invalid');
});

test('missing values, invalid dates and missing FX do not become zero',()=>{
  const data=sample(), entry=data.months[month];
  entry.services=[{yen:0}];
  delete entry.ai;
  assert.equal(summarize(data,month).azure,0);
  assert.equal(summarize(data,month).ai,null);
  entry.through='2028-02-30';
  assert.equal(summarize(data,month).azure,null);
  const next=sample();
  next.fx=null;
  next.months[month].services=[{yen:'42'}];
  const result=summarize(next,month);
  for (const field of ['azure','fixed','ai']) assert.equal(result[field],null);
});

test('only an enabled matching frame can request one month from the fixed read-only endpoint',async()=>{
  let receive, reads=0;
  const frame={isConnected:true,contentWindow:{}};
  const target={id:'management-analysis',enabled:true,version:'0.5.0',permissions:[]};
  const provider={id:'cloud-costs',enabled:true};
  const Bridge={data:{packs:[target,provider]},api:async(path,request)=>{
    assert.equal(path,'/api/pack-store');
    assert.equal(JSON.stringify(request),'{"id":"cloud-costs","action":"get"}');
    reads++;
    return {value:sample()};
  }};
  vm.runInNewContext(fs.readFileSync(source,'utf8'),{
    Bridge,document:{querySelector:()=>frame},addEventListener:(name,fn)=>{receive=fn;}
  });
  const results=[];
  const e={data:{type:'management.cloud.month.v1',month,id:'other',action:'set'},origin:'null',
    source:frame.contentWindow,ports:[{postMessage:m=>results.push(m.state),close(){}}]};
  await receive({...e,source:{}});
  await receive({...e,origin:'https://example.invalid'});
  await receive({...e,data:{...e.data,month:'2028-13'}});
  provider.enabled=false;
  await receive(e);
  provider.enabled=true;
  target.permissions=['network'];
  await receive(e);
  target.permissions=[];
  await receive(e);
  assert.equal(reads,1);
  assert.deepEqual(results,['disabled','disabled','ok']);
});
