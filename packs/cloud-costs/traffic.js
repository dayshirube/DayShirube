"use strict";
// The observation is per app. Never distribute the count across inferred paths.
const CloudTraffic = (() => {
  const {esc:e}=DSUI;
  const format=new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit"});
  const count=n=>n==null?"未計測":n.toLocaleString("ja-JP")+"件";
  function create(){
    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    let playing=!reduced.matches, timer, instant=null, end=null, focus=null;
    function reset(){
      clearInterval(timer);
      instant=end=null;
      focus=null;
    }
    function mount(root,nodes,s,onFrame){
      clearInterval(timer);
      const panel=root.querySelector(".arc-player");
      const apps=nodes.filter(x=>x.app).map(x=>{
        const r=s["requests:"+x.app];
        const valid=!r?.error&&r?.value&&r.perMinute?.length===15&&Number.isFinite(Date.parse(r.at));
        return {...x,end:valid?Math.floor(Date.parse(r.at)/60000)*60000:null,
          values:valid?r.perMinute.map(n=>Number.isFinite(n)&&n>=0?n:null):[]};
      });
      const until=Math.max(...apps.map(a=>a.end||0));
      const start=until-900000;
      const available=apps.filter(a=>a.end===until&&a.values.some(n=>n!=null));
      if(!available.length){
        panel.innerHTML='<p class="op-note">通信量 ・ 直近15分の分別データは未取得です。</p>';
        return ()=>{};
      }
      if(end!==until || instant==null)instant=playing?start:until-60000;
      end=until;
      const peak=Math.max(1,...available.flatMap(a=>a.values));
      for(const a of apps){
        const node=root.querySelector('.arc-node[data-component="'+a.id+'"]');
        node.classList.add("has-flow");
        node.insertAdjacentHTML("beforeend",'<span class="arc-stream"><span class="arc-rail" aria-hidden="true"></span><b></b></span>');
        a.track=node.querySelector(".arc-rail");
        a.label=node.querySelector(".arc-stream b");
      }
      const time=i=>format.format(start+i*60000);
      panel.innerHTML=`<div class="arc-transport"><div><b>HTTP 応答数</b> ・ <span class="arc-target"></span></div>
        <div><strong class="arc-readout"></strong><button type="button" class="ds-btn sm arc-toggle"></button></div></div>
        <div class="arc-minutes" role="group" aria-label="1分ごとの応答数"></div>
        <div class="arc-scale"><span>${time(0)}</span><span>直近15分 ・ 1分ずつ再生 ・ JST</span><span>${time(14)}</span></div>
        <small>カードの粒は応答件数、線の光点は通信のイメージです。経路別の実測値はありません。斜線は未計測です。</small>`;
      const chart=panel.querySelector(".arc-minutes"), toggle=panel.querySelector(".arc-toggle");
      function current(){return apps.find(a=>a.id===focus);}
      function draw(){
        const i=(instant-start)/60000;
        root.classList.toggle("arc-paused",!playing);
        toggle.textContent=playing?"Ⅱ 一時停止":"▶ 再生";
        chart.querySelectorAll("button").forEach((b,j)=>b.setAttribute("aria-pressed",String(i===j)));
        for(const a of apps){
          const value=a.end===until?a.values[i]:null;
          a.label.textContent=count(value);
          a.track.classList.toggle("gap",value==null);
          const dots=value>0?Math.ceil(9*Math.sqrt(value/peak)):0;
          if(a.track.childElementCount!==dots)
            a.track.innerHTML=Array.from({length:dots},(_,j)=>`<i style="animation-delay:${-2*(j+.5)/dots}s"></i>`).join("");
        }
        onFrame(new Set(apps.filter(a=>a.end===until && a.values[i]>0).map(a=>a.id)));
        panel.querySelector(".arc-readout").textContent=time(i)+"　"+current().label.textContent;
      }
      function select(id){
        if(apps.some(a=>a.id===id))focus=id;
        const a=current();
        panel.querySelector(".arc-target").textContent=a.name;
        chart.innerHTML=Array.from({length:15},(_,i)=>{
          const n=a.end===until?a.values[i]:null;
          const label=time(i)+"　"+count(n);
          return `<button type="button" class="${n==null?"gap":""}" data-minute="${i}" title="${e(label)}" aria-label="${e(label)}"><i style="height:${n?Math.max(5,100*n/peak):0}%"></i></button>`;
        }).join("");
        draw();
      }
      function clock(){
        clearInterval(timer);
        if(playing)timer=setInterval(()=>{
          if(!root.isConnected){clearInterval(timer);return;}
          if(document.hidden||root.matches(".impact-mode,.replay-mode"))return;
          instant=instant+60000>=until?start:instant+60000;
          draw();
        },1600);
      }
      toggle.onclick=()=>{playing=!playing;draw();clock();};
      chart.onclick=event=>{
        const b=event.target.closest("button[data-minute]");
        if(!b)return;
        playing=false;instant=start+Number(b.dataset.minute)*60000;draw();clock();
      };
      clock();
      return select;
    }
    return {mount,reset};
  }
  return {create};
})();
