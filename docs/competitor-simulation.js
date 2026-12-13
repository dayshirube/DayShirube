// Shared projection and sampling model for the competitor watch mock.
const WatchSimulation = (() => {
  // A path contains one scenario index per month. With no path, use a single plan.
  function evaluate(plans,period,path,history) {
    const first=plans[path?path[0]:0];
    let seats=first.users, billed=0, spending=first.initial, profit=0;
    for (let month=0;month<period;month++) {
      const plan=path?plans[path[month]]:first;
      seats=seats*(1-plan.churn/100)+plan.joins;
      billed+=seats;
      spending+=plan.monthly;
      // Price and unit cost are constant across the three scenarios.
      if (history || month===period-1) {
        const revenue=Math.round(billed*first.price);
        const usage=Math.round(billed*first.unit);
        profit=revenue-usage-spending;
        if (history) history.push({seats,revenue,usage,spending,profit});
      }
    }
    return profit;
  }
  function project(plan,period) {
    const history=[];
    evaluate([plan],period,null,history);
    return history;
  }

  // Mulberry32. Reusing a seed keeps comparisons stable when editing assumptions.
  function generator(seed) {
    return () => {
      seed=(seed+0x6D2B79F5)>>>0;
      let t=Math.imul(seed^(seed>>>15),seed|1);
      t^=t+Math.imul(t^(t>>>7),t|61);
      return ((t^(t>>>14))>>>0)/4294967296;
    };
  }

  function summarize(values,baseline) {
    values.sort((a,b)=>a-b);
    const count=values.length;
    const quantile=p=>values[Math.ceil(count*p)-1];
    // Accumulate quotient and remainder separately to stay within safe integers.
    let whole=0,remainder=0,declines=0,deficits=0;
    for (const delta of values) {
      whole+=Math.trunc(delta/count);
      remainder+=delta%count;
      if (delta<0) declines++;
      if (delta+baseline<0) deficits++;
    }
    const mean=whole+Math.round(remainder/count);
    return {values,mean,profit:baseline+mean,declines,deficits,
      p05:quantile(.05),median:quantile(.5),p95:quantile(.95)};
  }

  function run({plans,weights,period,baseline,seed,monthly,count}) {
    const random=generator(seed);
    const draw=()=>{
      const n=random()*1000;
      return n<weights[0]?0:n<weights[0]+weights[1]?1:2;
    };
    const path=new Uint8Array(period);
    const samples=plans.map(()=>new Float64Array(count));
    for (let i=0;i<count;i++) {
      path[0]=draw();
      for (let m=1;m<period;m++) path[m]=monthly?draw():path[0];
      // Every strategy faces the same sequence in this trial.
      for (let j=0;j<plans.length;j++) samples[j][i]=evaluate(plans[j],period,path)-baseline;
    }
    return samples.map(values=>summarize(values,baseline));
  }

  function histogram(sorted) {
    const min=sorted[0],max=sorted[sorted.length-1];
    if (min===max) return [{low:min,high:max,count:sorted.length}];
    // Keep zero on a bin boundary so a bar never mixes gains and losses.
    const target=Math.max(1,(max-min)/28);
    const unit=10**Math.floor(Math.log10(target));
    const width=Math.ceil(target/unit)*unit;
    const start=Math.floor(min/width)*width;
    const bins=Array.from({length:Math.floor((max-start)/width)+1},(_,i)=>({
      low:start+i*width,high:start+(i+1)*width-1,count:0
    }));
    for (const value of sorted) bins[Math.floor((value-start)/width)].count++;
    return bins;
  }
  // Both tails include observations exactly at the target.
  function cumulativeCounts(sorted,target) {
    function bound(inclusive) {
      let start=0,end=sorted.length;
      while (start<end) {
        const mid=Math.floor((start+end)/2);
        if (sorted[mid]<target || (inclusive && sorted[mid]===target)) start=mid+1;
        else end=mid;
      }
      return start;
    }
    const less=bound(false),atMost=bound(true);
    return {atMost,atLeast:sorted.length-less,equal:atMost-less};
  }
  return {project,run,histogram,cumulativeCounts};
})();
