"use strict";
const ResourceTrend=(()=>{
  function series(days,cumulative){
    let running=0;
    return days.map(value=>{
      if(!Number.isFinite(value))return null;
      running+=value;
      return cumulative?running:value;
    });
  }

  function compare(points,i,yen){
    const prev=points[i-1],now=points[i];
    const empty={amount:"—",rate:"—"};
    if(!Number.isFinite(now))return {...empty,note:"選択月の明細なし"};
    if(!i)return {...empty,note:"前月は表示期間外"};
    if(!Number.isFinite(prev))return {...empty,note:"前月の明細なし"};
    const diff=now-prev;
    const amount=(diff>0?"+":"")+yen(diff);
    if(prev<=0)return {amount,rate:"—",note:prev===0?"前月が0円のため率は算出不可":"前月がマイナスのため率は算出不可"};
    const pct=diff/prev*100;
    const rate=diff!==0&&Math.abs(pct)<0.1?(diff>0?"+":"−")+"0.1%未満":
      pct.toLocaleString("ja-JP",{signDisplay:"exceptZero",maximumFractionDigits:1})+"%";
    return {amount,rate,note:""};
  }

  function draw(box,days,month,yen,pref,empty,loadYear){
    const e=DSUI.esc;
    box.innerHTML='<div class="rt-head"><strong>費用推移 <small></small></strong><div class="rt-mode"><div></div></div></div><div class="rt-body"></div>';
    const body=box.querySelector(".rt-body");
    const [year,m]=month.split("-").map(Number);
    const months=Array.from({length:12},(_,i)=>new Date(Date.UTC(year,m-12+i,1)).toISOString().slice(0,7));
    let token=0;
    async function update(retry=false){
      const current=++token,annual=pref.mode==="year";
      const title=box.querySelector("strong small");
      title.textContent=(annual?months[0]+" 〜 ":"")+month+" ・ 税前";
      if(!annual){
        if(!days.length){body.textContent=empty;return;}
        plot(body,series(days,pref.mode==="sum"),yen,pref,null);
        return;
      }
      body.innerHTML=DSUI.loading("lines","12か月の費用を取得中…");
      try{
        const data=await loadYear(retry);
        if(current!==token||!box.isConnected)return;
        const values=months.map(k=>data.amount(k));
        plot(body,series(values,false),yen,pref,months,data.through);
        body.insertAdjacentHTML("beforeend",`<small> ・ 照会期間は ${e(data.through)} まで</small>`);
      }catch(err){
        if(current!==token)return;
        body.textContent=err.message+" ";
        const button=document.createElement("button");
        button.className="ds-btn sm";
        button.textContent="再試行";
        button.onclick=()=>update(true);
        body.append(button);
      }
    }
    DSUI.seg(box.querySelector(".rt-mode div"),{value:pref.mode||"day",items:[
      {value:"day",label:"日別"},{value:"sum",label:"累計"},{value:"year",label:"過去12か月"}
    ],onChange:v=>{pref.mode=v;update();}});
    update();
  }

  function plot(box,points,yen,pref,months,through){
    const mode=months?"月額":pref.mode==="sum"?"累計":"日別";
    const label=i=>months?months[i]:i+1+"日";
    const cursor=months?"index":"day";
    const known=points.filter(Number.isFinite);
    if(!known.length){box.textContent=mode+"の明細はありません。";return;}
    const high=Math.max(0,...known),low=Math.min(0,...known);
    const span=high-low||1,base=-low/span*100;
    const peak=Math.max(...known),peakDay=points.indexOf(peak)+1;
    const last=points.findLastIndex(Number.isFinite);
    const ticks=new Set([1,points.length]);
    for(let d=5;d<=points.length-4;d+=5)ticks.add(d);
    box.innerHTML=`      <div class="rt-data"><output></output><span>${mode}の最大　${label(peakDay-1)}　${yen(peak)}</span></div>
      ${months?`<div class="rt-change" aria-live="polite" aria-atomic="true">
        <span>前月 <b></b></span><span>前月比 <b></b></span><span>増減率 <b></b></span>
        <small></small></div>`:""}
      <div class="rt-chart">
        <div class="rt-axis"><span>${yen(high)}</span><span>${yen(low)}</span></div>
        <div class="rt-bars" style="--zero:${base}%">${points.map((v,i)=>{
          const price=v===null?"明細なし":yen(v);
          const bottom=v<0?base+v/span*100:base;
          const height=v===null?0:Math.abs(v)/span*100;
          return `<button type="button" data-day="${i}" aria-label="${label(i)} ${mode} ${price}" class="${v===null?"gap":v<0?"credit":v===0?"zero":""}">
            <i style="bottom:${bottom}%;height:${height}%"></i>${ticks.has(i+1)?`<small>${months?Number(months[i].slice(5))+"月":label(i)}</small>`:""}</button>`;
        }).join("")}</div>
      </div><small>${known.length}${months?"か月":"日"}分の明細 ・ ○ 明細なし${mode==="累計"?" ・ 累計は明細のある日だけを合算":""}${low<0?" ・ 下向きの棒はマイナス":""}</small>`;
    const buttons=[...box.querySelectorAll("[data-day]")];
    const change=box.querySelector(".rt-change");
    const cutoff=months&&new Date(through+"T00:00:00Z");
    if(cutoff)cutoff.setUTCDate(cutoff.getUTCDate()+1);
    function show(i){
      pref[cursor]=i;
      buttons.forEach((button,j)=>{
        button.tabIndex=j===i?0:-1;
        button.setAttribute("aria-pressed",String(j===i));
      });
      box.querySelector("output").textContent=buttons[i].getAttribute("aria-label");
      if(change){
        const {amount,rate,note}=compare(points,i,yen);
        const values=[yen(points[i-1]),amount,rate];
        change.querySelectorAll("b").forEach((b,j)=>b.textContent=values[j]);
        const partial=months[i]===through.slice(0,7)&&cutoff.getUTCDate()!==1;
        change.querySelector("small").textContent=[note,partial&&Number.isFinite(points[i])?
          Number(through.slice(-2))+"日までの途中集計"+(Number.isFinite(points[i-1])?"と前月全体を比較":""):""].filter(Boolean).join(" ・ ");
      }
    }
    buttons.forEach((b,i)=>{
      b.onpointerenter=()=>show(i);
      b.onclick=b.onfocus=()=>show(i);
      b.onkeydown=event=>{
        const target={ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:buttons.length-1}[event.key];
        if(target==null)return;
        event.preventDefault();
        buttons[target]?.focus({preventScroll:true});
      };
    });
    show(buttons[pref[cursor]]?pref[cursor]:last);
  }
  return {draw,series};
})();
