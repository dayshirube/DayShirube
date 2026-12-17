"use strict";
// Dependency edges are drawn consumer → provider. Travel back along the SVG curve.
const CloudPropagation=(()=>{
  function mount(root,paths,history=false,recovery=false){
    const depth=Math.max(0,...Array.from(paths.values(),p=>p.length-1));
    const panel=root.querySelector(".propagation");
    panel.replaceChildren();
    if(!depth&&!recovery)return null;
    const reduced=matchMedia("(prefers-reduced-motion: reduce)");
    if(history&&reduced.matches&&!recovery)return null;
    const nodes=Array.from(paths,([id,path])=>({
      el:root.querySelector('.arc-node[data-component="'+id+'"]'),level:path.length-1
    }));
    const duration=history?1900/Math.max(depth,1):1450;
    let time=reduced.matches?depth:0,playing=depth>0&&!reduced.matches,frame,last,edges=[],stage=-1;
    if(!history)panel.innerHTML=`<div class="op-line"><strong class="wave-title"></strong>
      <small>依存関係から推定した順序です。実際の時間差は示しません。</small></div>
      <div class="wave-controls">
        <div class="wave-kind" role="group" aria-label="再生するシナリオ">
          <button class="ds-btn sm" type="button" data-scenario="failure">障害の伝播</button>
          <button class="ds-btn sm" type="button" data-scenario="recovery">復旧の流れ</button>
        </div>
        <button type="button" class="ds-btn sm" data-wave-play></button>
        <button type="button" class="ds-btn sm" data-wave-reset>最初から</button>
        <div class="wave-steps">${Array.from({length:depth+1},(_,i)=>`<button type="button" data-wave-step="${i}">${i===0?"起点":i===1?"直接":"間接"}　${nodes.filter(n=>n.level===i).length}件</button>`).join('<span aria-hidden="true">→</span>')}</div>
      </div><div class="wave-caption" role="status"></div>`;
    const play=panel.querySelector("[data-wave-play]");
    const heading=root.querySelector(".impact-summary strong");
    const legend=root.querySelector(".impact-summary .op-note");
    const detail=root.querySelector(".arc-detail strong");
    const original=[heading?.textContent,legend?.textContent,detail?.textContent];
    function scenario(){
      root.classList.toggle("wave-recovery",recovery);
      if(history)return;
      heading.textContent=recovery?nodes[0].el.querySelector("b").textContent+" が復旧した場合":original[0];
      legend.textContent=recovery?"緑の枠と ✓ は回復の予測です。各部品の稼働表示は観測時点のままです。":original[1];
      detail.textContent=recovery?"回復候補　"+(paths.size-1)+"部品":original[2];
      panel.querySelector(".wave-title").textContent=recovery?"復旧シミュレーション":"障害の伝播予測";
      for(const b of panel.querySelectorAll("[data-scenario]"))
        b.setAttribute("aria-pressed",String((b.dataset.scenario==="recovery")===recovery));
    }
    function draw(){
      const level=Math.floor(time);
      if(stage!==level){
        stage=level;
        for(const n of nodes){
          n.el.classList.toggle("wave-pending",n.level>level);
          n.el.classList.toggle("wave-restored",recovery&&n.level<=level);
          n.el.classList.toggle("wave-waiting",recovery&&n.level>level);
          n.el.classList.toggle("wave-current",n.level===level);
        }
        if(play){
          for(const b of panel.querySelectorAll("[data-wave-step]"))b.setAttribute("aria-pressed",String(+b.dataset.waveStep===level));
          const title=recovery?(level===0?"起点の復旧":level===1?"直接利用する部品の回復":"間接的に利用する部品の回復"):
            (level===0?"起点":level===1?"直接の影響候補":"間接の影響候補");
          panel.querySelector(".wave-caption").textContent=title+"　"+
            nodes.filter(n=>n.level===level).map(n=>n.el.querySelector("b").textContent).join(" ・ ");
        }
      }
      for(const {path,dot,length,step} of edges){
        const progress=Math.min(1,Math.max(0,time-step+1));
        path.style.opacity=progress===1?"1":".22";
        const moving=progress>0&&progress<1&&!reduced.matches;
        dot.style.display=moving?"":"none";
        if(moving){
          const p=path.getPointAtLength(length*(1-progress));
          dot.setAttribute("transform","translate("+p.x+" "+p.y+")");
        }
      }
    }
    function tick(now){
      if(!root.isConnected)return stop();
      if(!document.hidden&&last!=null)time=Math.min(depth,time+Math.min(now-last,80)/duration);
      last=now;
      draw();
      if(time<depth)frame=requestAnimationFrame(tick);
      else setPlaying(false);
    }
    function setPlaying(value){
      cancelAnimationFrame(frame);
      playing=value;
      last=null;
      if(play)play.textContent=playing?"Ⅱ 一時停止":time===depth?"▶ 再生":"▶ 再開";
      if(playing)frame=requestAnimationFrame(tick);
    }
    function stop(){
      setPlaying(false);
      panel.onclick=null;
      panel.replaceChildren();
      root.classList.remove("wave-recovery");
      for(const n of nodes)n.el.classList.remove("wave-pending","wave-current","wave-restored","wave-waiting");
    }
    panel.onclick=ev=>{
      const b=ev.target.closest("button");
      if(!b)return;
      if(b.dataset.scenario){
        recovery=b.dataset.scenario==="recovery";
        scenario();
        stage=-1;
        time=0;
        setPlaying(true);
      }else if(b.hasAttribute("data-wave-step")){
        time=Number(b.dataset.waveStep);setPlaying(false);
      }else if(b.hasAttribute("data-wave-reset")||time===depth){
        time=0;setPlaying(true);
      }else setPlaying(!playing);
      draw();
    };
    function reconnect(){
      edges=Array.from(root.querySelectorAll(".arc-wires path[data-hop]"),path=>({
        path,dot:path.nextElementSibling,length:path.getTotalLength(),step:Number(path.dataset.hop)
      }));
      draw();
    }
    scenario();
    draw();
    setPlaying(playing);
    return {stop,reconnect};
  }
  return {mount};
})();
