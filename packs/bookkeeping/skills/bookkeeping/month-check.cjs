// Rebuild the same issue list from the local pack records, without reading originals.
const fs=require("node:fs"), path=require("node:path");
global.window=global;
global.crypto ||= require("node:crypto").webcrypto;
global.DSUI={esc:String,yen:String};
global.document={addEventListener(){}};
for(const file of ["calc","journal-guard","movements","reconcile","settlement","filing-view","subscriptions","month-check","return-form","return-calc","estimate","cashflow"])
  require("../../"+file+".js");

const root=path.join(process.env.BRIDGE_HOME,"data/pack-store/bookkeeping");
function read(file,empty) {
  if(!fs.existsSync(file)) return empty;
  return JSON.parse(fs.readFileSync(file,"utf8"));
}
function group(name) {
  const dir=path.join(root,"group-"+name);
  if(!fs.existsSync(dir))return {};
  return Object.fromEntries(fs.readdirSync(dir).filter(f=>f.endsWith(".json")).sort()
    .map(f=>[f.slice(0,-5),read(path.join(dir,f))]));
}
(async()=>{
  const ym=process.argv[2],year=Number(ym.slice(0,4));
  const months=group("journal"), settings=read(root+".json",{});
  BK.bindChart(settings,months);
  const all=Object.values(months).flatMap(v=>v.entries);
  const subscriptions=group("subscriptions").register??null;
  if(process.argv[3]==="--subscriptions") {
    if(!/^\d{4}-(0[1-9]|1[012])$/.test(ym))throw Error();
    const {rows,notes,alerts,base}=BKSubscriptions.report({ym,settings,all,subscriptions});
    const summary=rows.map(r=>{
      const {name,partner,currency,cycle,start,end}=r.c;
      const format=n=>BKSubscriptions.money(n,currency);
      return {name,partner,cycle,start,end,amount:format(r.amount),annual:format(r.annual),booked:format(r.booked),
        due:r.due,next:r.next,renew:r.renew,status:r.status,entries:r.hits.map(BKSubscriptions.describe)};
    });
    process.stdout.write(JSON.stringify({base,rows:summary,notes,alerts:alerts.map(([type,,date,label,why])=>({type,date,label,why}))}));
    return;
  }
  const records={reconcile:group("reconcile"),settlements:group("settlements"),filing:group("filing")};
  global.DayShirube={call:async(method,a)=>method==="store.list"?records[a.group]:records[a.group][a.key]};
  const ctx={settings:()=>settings,ym:()=>ym,month:()=>ym,all:()=>all,allEntries:()=>all};
  const rec=BKReconcile(ctx),settle=BKSettlement(ctx),file=BKFilingView(ctx);
  await Promise.all([rec.load(),settle.load(),file.load()]);
  if(["--tax","--cash"].includes(process.argv[3])){
    if(!/^\d{4}-(0[1-9]|1[012])$/.test(ym))throw Error();
    const stored=group("outlook"),marks=group("return");
    if(Object.values(stored).some(v=>v?.v!==1))throw Error();
    const data={all,settings,months,subscriptions,record:y=>marks[y],reconciled:rec.keys,
      reconcile:rec.rows,settle:settle.review,filing:file.review};
    data.estimate=y=>BKEstimate.report(data,y,stored["tax-"+y]||{});
    if(process.argv[3]==="--tax"){
      process.stdout.write(JSON.stringify(data.estimate(year)));
    }else if(!stored.cash){
      process.stdout.write(JSON.stringify({notes:["資金繰りで対象口座と基準日を保存してください。"]}));
    }else{
      const {day,end,basis,start,minimum,after30,after90,low,short,days,notes}=BKCash.forecast(data,stored.cash);
      const point=row=>row?{date:row.date,value:row.value}:null;
      process.stdout.write(JSON.stringify({day,end,basis,start,minimum,after30,after90,low:point(low),short:point(short),notes,
        movements:days.filter(d=>d.lines.length).map(d=>({date:d.date,value:d.value,items:d.lines.map(({kind,amount})=>({kind,amount}))}))}));
    }
    return;
  }
  const result=await BKMonthCheck.collect({ym,settings,all,subscriptions,pre:group("preopening").items?.items||[],
    items:Object.values(group("evidence")).flatMap(r=>r.items||[]),rows:rec.review(),
    settlements:settle.review(),filings:file.review(year)});
  process.stdout.write(JSON.stringify(result));
})().catch(()=>{console.error("点検データを読み直せません。会計帳簿で対象月を確認してください。");process.exitCode=1;});
