// Read-only chat reports. Never expose raw evidence text or the full journal.
const fs=require("node:fs"),path=require("node:path");
global.window=global;
for(const name of ["calc","journal-guard","insights","match-plan"])require("../../"+name+".js");
const root=path.join(process.env.BRIDGE_HOME,"data/pack-store/bookkeeping");
const read=(p,empty)=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,"utf8")):empty;
function group(g) {
  const dir=path.join(root,"group-"+g);
  return !fs.existsSync(dir)?{}:Object.fromEntries(fs.readdirSync(dir).filter(k=>k.endsWith(".json")).sort()
    .map(k=>[k.slice(0,-5),read(path.join(dir,k))]));
}
try {
  const [ym,mode,...words]=process.argv.slice(2);
  if(!/^\d{4}-(0[1-9]|1[012])$/.test(ym))throw Error("対象月を指定してください。");
  const months=group("journal"),settings=read(root+".json",{});
  BK.bindChart(settings,months);
  const ctx={ym,settings,all:Object.values(months).flatMap(m=>m.entries),data:group("insights").register};
  let result;
  if(mode==="match")result=BKMatchPlan({...ctx,items:Object.values(group("evidence")).flatMap(r=>r.items)});
  else if(mode==="rules")result={suggestions:BKInsights.suggestions(ctx.all,settings),accepted:ctx.data?.rules||[]};
  else if(mode==="ask"||mode==="projects"){
    const {q,answer,groups,overall}=BKInsights.analyze({...ctx,question:words.join(" ")});
    result=mode==="ask"?{conditions:q,answer}:{period:q.period,groups,overall};
  } else throw Error("ask / projects / rules / match を指定してください。");
  process.stdout.write(JSON.stringify(result,(k,v)=>k==="signature"?undefined:v));
} catch(err){console.error(err.message);process.exitCode=1;}
