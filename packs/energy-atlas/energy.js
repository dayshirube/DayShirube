"use strict";
// The "エネルギーの流れ" page: a Sankey diagram from imports to final use, 1990 onward. Data comes from balance.py.
const openEnergy=(()=>{
  const {nodes,names,order,parts,floor,share}=sankey;
  const fuels=["nuclear","hydro","renew",...parts,"waste","coal","gas","oil"];
  const refs=[["資源エネルギー庁 総合エネルギー統計（e-Stat）","https://www.e-stat.go.jp/stat-search/files?page=1&toukei=00551010&tstat=000001024835"],["資源エネルギー庁 総合エネルギー統計の解説","https://www.enecho.meti.go.jp/statistics/total_energy/"]];
  let data=null, year="", chosen="", unit="share", timer=null, opening=false;

  const at=y=>({links:data.links,v:data.years[y]}), total=y=>sankey.total(at(y)), through=(y,n)=>sankey.through(at(y),n);
  const split=y=>!through(y,"renew");
  // The nodes a choice stands for in a year: all renewables as one, or their parts.
  const members=(node,y)=>node==="renew"&&split(y)?parts:parts.includes(node)&&!split(y)?["renew"]:node?[node]:[];
  const amount=(node,y)=>members(node,y).reduce((s,n)=>s+through(y,n),0);
  const joule=n=>mw(Math.round(n))+" PJ";
  const say=n=>unit==="share"?share(n,total(year)):joule(n);
  const both=(n,whole)=>`${joule(n)}（${share(n,whole)}）`;

  async function open() {
    if(data||opening) return;
    opening=true;
    const box=$("energy");
    box.innerHTML=`<div id="energyWait">${DSUI.loading("stats")}<div class="ds-card">${DSUI.loading("area")}</div></div>`;
    try {
      const got=await DayShirube.call("store.get",{group:"balance",key:"flows"});
      if(!got) box.innerHTML=noData("エネルギーの流れのデータがまだありません","エネルギーマップの日本のエネルギーの流れを取り込んで");
      else {
        data=got;
        year=Object.keys(data.years).filter(split).at(-1)||Object.keys(data.years).at(-1);
        build();
      }
    } catch {
      data=null;
      box.innerHTML=DSUI.empty({title:"エネルギーの流れを読み込めませんでした",button:{label:"再試行",icon:"refresh"}});
      box.querySelector("button").onclick=open;
    }
    opening=false;
  }
  function build() {
    const list=Object.keys(data.years);
    $("energy").innerHTML=`<div class="ds-bar" id="energyBar"><div id="energyMode"></div><div id="energyUnit"></div><div id="energySet"><span id="energyYear"></span><button class="ds-btn" id="energyBack" aria-label="前の年度">◀</button><button class="ds-btn" id="energyNext" aria-label="次の年度">▶</button><button class="ds-btn" id="energyPlay"></button></div></div>
      <div id="energyMain"><div class="ds-kpis" id="energySum"></div>
      <section class="ds-card" id="energyCard"><div id="energyHead"><div id="energyNote"></div><button class="ds-btn" id="energyAll"></button></div><svg id="energyFlow" class="flowChart" role="group" aria-label="エネルギーの流れの図"></svg></section>
      <div id="energyGrid"><section class="ds-card" id="energyDetail"></section>
        <section class="ds-card"><div class="ds-h" id="energyTitle"></div><svg id="energyPast" class="townPlot" viewBox="0 0 960 200" preserveAspectRatio="none" role="slider" tabindex="0" aria-label="年度" aria-valuemin="${list[0]}" aria-valuemax="${list.at(-1)}"></svg><div id="energyYears" class="key" aria-hidden="true">${list.map((y,i)=>y%5===0?`<span style="left:${100*(i+.5)/list.length}%">${y}</span>`:"").join("")}</div><div class="key" id="energyKey"></div></section></div>
      <details class="note"><summary>数字の見方</summary>
        <p>資源エネルギー庁の総合エネルギー統計を加工し、年度（4月〜翌3月）ごとに図にしたものです。${esc(data.published.replace(/-0?/,"年").replace(/-0?/,"月"))}日の公表分で、最新の${esc(list.at(-1))}年度は速報です。${list.filter(y=>!split(y)).length?"速報には再エネの内訳がないため、合計だけを出しています。":""}帯の太さは、どの年度でも同じ縮尺です。前の年度の在庫を使った分や統計の誤差で、入る量と出る量が供給全体の0.3%までずれる年度があります。</p>
        <p>PJ（ペタジュール）は熱の量の単位で、1PJは約2.8億kWhです。割合は、輸出と在庫の増減を引いた国内への供給を100%としています。</p>
        <p>原子力・水力・太陽光・風力などの電気は、同じ電気を火力でつくる場合の燃料に換算して数えます（2025年度は1kWhを8.27MJとする。電気そのものは3.6MJ）。そのため供給量とロスは、つくった電気の量より大きく出ます。政府が発表するエネルギー自給率は国際的な数え方（IEA）によるもので、ここの「国内」の割合とは違います。</p>
        <p>項目を押したときの割合は、混ざったあとの燃料を量に応じて分けた計算です。たとえば電気は、どの使い道にも同じ電源の割合で届くとみなしています。</p></details>
      <div id="energyLinks">${refButtons(refs)}</div></div><div id="lands" hidden></div>`;
    DSUI.seg($("energyMode"),{value:"years",items:[{value:"years",label:"日本の移り変わり"},{value:"lands",label:"国を比べる"}],onChange:v=>{
      const lands=v==="lands";
      halt();
      for(const id of ["energyUnit","energySet","energyMain"]) $(id).hidden=lands;
      $("lands").hidden=!lands;
      if(lands) openLands(); else openLands.stop();
    }});
    DSUI.seg($("energyUnit"),{value:unit,items:[{value:"share",label:"割合"},{value:"amount",label:"量"}],onChange:v=>{unit=v;draw();}});
    $("energyBack").onclick=()=>{halt();go(list.indexOf(year)-1);};
    $("energyNext").onclick=()=>{halt();go(list.indexOf(year)+1);};
    $("energyPlay").onclick=()=>{
      if(timer) {halt();return;}
      if(year===list.at(-1)) go(0);
      timer=setInterval(()=>{if(year===list.at(-1)) halt();else go(list.indexOf(year)+1);},450);
      drawPlay();
    };
    const plot=$("energyPast"), seek=e=>{const box=plot.getBoundingClientRect();halt();go(Math.floor(list.length*(e.clientX-box.left)/box.width));};
    plot.onpointerdown=e=>{plot.setPointerCapture(e.pointerId);seek(e);};
    plot.onpointermove=e=>{if(e.buttons) seek(e);};
    plot.onkeydown=e=>{const step={ArrowLeft:-1,ArrowRight:1}[e.key];if(step){e.preventDefault();halt();go(list.indexOf(year)+step);}};
    const pick=e=>{const node=e.target.closest("[data-node]")?.dataset.node||"";if(node||e.currentTarget===$("energyFlow")){chosen=members(chosen,year).includes(node)&&chosen!=="renew"||node===chosen?"":node;draw();}};
    $("energyFlow").onclick=pick;
    $("energyFlow").onkeydown=e=>{if((e.key==="Enter"||e.key===" ")&&e.target.dataset.node){e.preventDefault();pick(e);}};
    $("energyAll").onclick=()=>{chosen=chosen?"":"renew";draw();};
    $("energyDetail").onclick=e=>{const node=e.target.closest("[data-node]")?.dataset.node;if(node!==undefined){chosen=node;draw();}};
    $("energyLinks").onclick=e=>{const ref=refs[e.target.dataset.ref];if(ref) openRef(ref[1]);};
    new ResizeObserver(()=>{if($("energyFlow").clientWidth) drawFlow();}).observe($("energyCard"));
    draw();
  }
  const halt=()=>{clearInterval(timer);timer=null;if(data) drawPlay();};
  const drawPlay=()=>{$("energyPlay").textContent=timer?"止める":"動かす";};
  function go(i) {
    const list=Object.keys(data.years);
    year=list[Math.max(0,Math.min(list.length-1,i))];
    draw();
  }
  function draw() {
    const list=Object.keys(data.years), all=total(year), out=["home","office","factory","material","move"].reduce((s,n)=>s+through(year,n),0);
    const from=sankey.trace(at(year),"import"), reach=data.links.reduce((s,[,b],i)=>s+(b==="lost"||b==="making"?0:nodes[b][0]===4?from[i]:0),0);
    $("energyYear").textContent=year+"年度"+(year===list.at(-1)?"（速報）":"");
    $("energyBack").disabled=year===list[0];
    $("energyNext").disabled=year===list.at(-1);
    drawPlay();
    $("energySum").innerHTML=[["国内への供給",joule(all)],["輸入の割合",share(through(year,"import"),all)],["使い道に届いた割合",share(out,all)],["届いた分のうち輸入",share(reach,out)]].map(([t,v])=>`<div class="ds-kpi"><span>${t}</span><b>${esc(v)}</b></div>`).join("");
    drawFlow();
    drawDetail();
    drawPast();
  }

  function drawFlow() {
    sankey.draw($("energyFlow"),at(year),{picked:members(chosen,year),most:Math.max(...Object.keys(data.years).map(total)),tip:n=>both(n,total(year)),
      text:(n,small)=>(small&&unit==="share"?(Math.round(100*n/total(year))||"<1")+"%":say(n)).replace(" PJ","")});
    $("energyAll").textContent=chosen?"全体に戻る":"再エネをたどる";
    const unsplit=split(year)?"":` ${year}年度は速報のため、再エネの内訳がまだありません。`;
    $("energyNote").innerHTML=chosen?`<b class="energyName">${esc(nodes[chosen][1])}</b> ${unsplit&&parts.includes(chosen)?"":both(amount(chosen,year),total(year))}<div class="note">${unsplit&&parts.includes(chosen)?`${esc(unsplit)}再エネの合計（水力を除く）${both(amount(chosen,year),total(year))}の流れを出しています。`:esc(nodes[chosen][3]+(chosen==="renew"?unsplit:""))}</div>`:`<div class="note">左から右へ、エネルギーが届くまでの流れです。${unit==="share"?"数字は国内への供給を100%とした割合。":"数字はPJ（ペタジュール）。"}項目を押すと、その流れだけをたどれます。${esc(unsplit)}</div>`;
  }

  function drawDetail() {
    const v=data.years[year], row=(id,n,whole,most)=>`<button class="line" data-node="${id}"><span>${esc(nodes[id][1])}</span><i><u style="width:${100*n/most}%;background:${nodes[id][2]}"></u></i><b>${esc(share(n,whole))}</b></button>`;
    const block=(title,list,whole)=>{const kept=list.filter(([,n])=>n>=floor(whole)).sort((a,b)=>b[1]-a[1]);return kept.length?`<div class="ds-h">${title}</div>${kept.map(([id,n])=>row(id,n,whole,kept[0][1])).join("")}`:"";};
    if(!chosen) {
      const all=total(year), uses=names.filter(n=>nodes[n][0]===4);
      $("energyDetail").innerHTML=block("もとのエネルギー",fuels.map(n=>[n,through(year,n)]),all)+block("行き先",uses.map(n=>[n,through(year,n)]),all);
      return;
    }
    $("energyDetail").innerHTML=sankey.breakdown(at(year),members(chosen,year)).map(([title,list])=>block(title,list,amount(chosen,year))).join("");
  }

  function drawPast() {
    const list=Object.keys(data.years), wide=960/list.length, now=list.indexOf(year);
    const side=!chosen?1:nodes[chosen][0]===0?1:0, base=!chosen?fuels:chosen==="renew"?[...parts,"renew"]:null;
    const layers=base?base.map(n=>[n,list.map(y=>through(y,n))]):data.links.flatMap((l,i)=>l[1-side]===chosen?[[l[side],list.map(y=>data.years[y][i])]]:[]);
    const sums=list.map((_,i)=>layers.reduce((s,[,v])=>s+v[i],0)), top=Math.max(...sums)*1.04;
    const shown=layers.filter(([,v])=>Math.max(...v)>=top/200).sort((a,b)=>order[b[0]]-order[a[0]]);
    $("energyTitle").innerHTML=`${esc(chosen?nodes[chosen][1]:"国内への供給")}の移り変わり <span class="note">${list[0]}年度 ${esc(joule(sums[0]))} → ${year}年度 ${parts.includes(chosen)&&!split(year)?"内訳なし":esc(joule(sums[now]))}。グラフを押すと、その年度に移ります</span>`;
    $("energyPast").innerHTML=`<rect x="${now*wide}" width="${wide}" height="200" fill="var(--accent)" opacity=".2" stroke="none"/>`+list.map((y,i)=>{
      let base=200;
      return shown.map(([n,v])=>{const h=200*v[i]/top;base-=h;return h>0?`<rect x="${i*wide+2}" y="${base}" width="${wide-4}" height="${h}" fill="${nodes[n][2]}" stroke="none"><title>${esc(`${y}年度 ${nodes[n][1]} ${joule(v[i])}`)}</title></rect>`:"";}).join("");
    }).join("");
    $("energyPast").setAttribute("aria-valuenow",year);
    $("energyPast").setAttribute("aria-valuetext",`${year}年度 ${joule(sums[now])}`);
    $("energyKey").innerHTML=[...shown].reverse().filter(([n,v])=>v[now]||n!=="renew"&&!parts.includes(n)).map(([n,v])=>`<span><i style="background:${nodes[n][2]}"></i> ${esc(nodes[n][1]+(n==="renew"?"（内訳なし）":""))} <b>${esc(joule(v[now]))}</b></span>`).join("");
  }
  open.stop=()=>{halt();openLands.stop();};
  return open;
})();
