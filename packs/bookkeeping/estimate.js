// Japan, calendar year 2026 only. Whole yen throughout. See README for the NTA sources.
window.BKEstimate=(()=>{
  const limits=[[4890000,1040000],[6550000,670000],[23500000,620000],[24000000,480000],
    [24500000,320000],[25000000,160000],[Infinity,0]];
  const rates=[[1950000,5,0],[3300000,10,97500],[6950000,20,427500],[9000000,23,636000],
    [18000000,33,1536000],[40000000,40,2796000],[Infinity,45,4796000]];
  const fields={salary:"給与所得控除後の金額（調整控除後）",withheld:"源泉徴収税額（給与・事業の合計）",
    deductions:"基礎控除を除く所得控除の合計",advance:"予定納税の通知額（第1期・第2期合計）"};
  const whole=n=>Number.isSafeInteger(n)&&n>=0&&n<=99999999999;
  const version="JP-2026.1";
  function calculate(year,profit,input={}) {
    const base={year,profit,version,cases:[],missing:[]};
    if(year!==2026)return {...base,missing:["令和8年分（2026年）のみ対応しています"]};
    const missing=base.missing;
    for(const [key,label] of Object.entries(fields))if(!whole(input[key]))missing.push(label);
    if(!Number.isSafeInteger(profit)||Math.abs(profit)>99999999999)missing.push("決算書の控除前所得");
    if(![0,100000,550000,650000].includes(input.blue))missing.push("青色申告特別控除の上限");
    if(missing.length)return base;
    const {salary,withheld,deductions,advance,blue}=input;
    const used=Math.min(blue,Math.max(profit,0));
    function scenario(offset){
      const business=profit-used;
      const income=Math.max(0,salary+(offset?business:Math.max(0,business)));
      const basic=limits.find(([limit])=>income<=limit)[1];
      const taxable=Math.floor(Math.max(0,income-basic-deductions)/1000)*1000;
      const [,rate,subtraction]=rates.find(([limit])=>taxable<limit);
      const tax=taxable*rate/100-subtraction;
      const extra=Math.floor(tax*21/1000);
      const annual=tax+extra;
      const difference=annual-withheld;
      const declared=difference>0?Math.floor(difference/100)*100:difference;
      return {offset,used,business,income,basic,taxable,rate,subtraction,tax,extra,annual,declared,net:declared-advance};
    }
    base.cases=[scenario(false)];
    if(profit<0&&salary>0)base.cases.push(scenario(true));
    return base;
  }
  function report(ctx,year,input) {
    if(year!==2026)return calculate(year,null);
    const closed=Object.keys(ctx.months).filter(k=>ctx.months[k]?.period_history?.at(-1)?.action==="close");
    const saved=ctx.record(year);
    const r=BKReturn.build(ctx.all,ctx.settings,year,closed,saved);
    const result=calculate(year,r.totals["㊸"],input);
    result.notes=r.issues.map(i=>i.text);
    result.blocked=!r.ready;
    if(saved?.deduction!=null&&input?.blue!=null&&saved.deduction!==input.blue)
      result.notes.push("「申告」の青色申告特別控除の選択と異なります。");
    return result;
  }
  return {fields,whole,calculate,report,version};
})();
