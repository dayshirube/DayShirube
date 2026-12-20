// Read observation periods only from subject names. Source publication dates are not observations.
function browserReportPeriod(name) {
  const s=name.normalize("NFKC").replace(/\s+/g,"");
  let m=s.match(/^([12]\d{3})(年|年度)?$/);
  if (m) return {kind:m[2]==="年度"?"fiscal":"year",key:+m[1]};
  m=s.match(/^([12]\d{3})(年度|年|-)?(?:Q([1-4])|第?([1-4])四半期)$/i);
  if (m) return {kind:m[2]==="年度"?"fiscalQuarter":"quarter",key:m[1]*4+Number(m[3]||m[4])};
  m=s.match(/^([12]\d{3})年(\d{1,2})月(?:(\d{1,2})日)?$/) ||
    s.match(/^([12]\d{3})[-/](\d{1,2})(?:[-/](\d{1,2}))?$/);
  if (!m || +m[2]<1 || +m[2]>12) return null;
  if (!m[3]) return {kind:"month",key:m[1]*12+Number(m[2])};
  const d=new Date(Date.UTC(+m[1],m[2]-1,+m[3]));
  return d.getUTCDate()===+m[3]?{kind:"day",key:d.getTime()/86400000}:null;
}

// Preserve the displayed values and references. Never convert units or infer a range endpoint.
function browserReportQuantity(text) {
  const normalized=text.replace(/[０-９，．％￥／]/g,c=>c==="￥"?"¥":String.fromCharCode(c.charCodeAt(0)-0xfee0));
  const match=normalized.match(/^([¥$€£]?) *(0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(\.\d+)? *(円|万円|ドル|USD|JPY|EUR|人|名|件|台|回|個|席|社|本|日|時間|分|秒|週間|か月|ヶ月|年|%|GB|MB|TB|km|kg|g|cm|mm|m|ms|円\/月|円\/年)?$/u);
  if (!match) return null;
  const [,prefix,whole,fraction="",suffix=""]=match;
  if (Boolean(prefix)===Boolean(suffix)) return null;
  const digits=whole.replace(/,/g,"")+fraction;
  if (digits.replace(".","").length>15) return null;
  const value=Number(digits);
  if (suffix==="年" && value>=1000) return null;
  return {unit:prefix||suffix,value};
}

// A numeric cell must mean the same thing in the chart and in the workbook.
function browserReportMeasure(entries) {
  if (!entries?.length) return null;
  const values=entries.map(e=>browserReportQuantity(e.text));
  const first=values[0];
  if (!first || !values.every(v=>v && v.unit===first.unit && v.value===first.value)) return null;
  return {...first,text:entries[0].text,refs:[...new Set(entries.map(e=>e.source.n))]};
}

function browserReportCharts(subjects,axis) {
  if (subjects.size<2) return [];
  const periods=Array.from(subjects.keys(),browserReportPeriod);
  const timeline=periods.length>=3 && periods.every(p=>p && p.kind===periods[0].kind) &&
    new Set(periods.map(p=>p.key)).size===periods.length;
  const charts=[];
  const trends=new Map();
  for (const title of axis) {
    let unit;
    const items=[];
    for (const [name,cells] of subjects) {
      const measure=browserReportMeasure(cells.get(title));
      if (!measure || (unit && measure.unit!==unit)) break;
      unit=measure.unit;
      items.push({name,...measure});
    }
    if (items.length!==subjects.size) continue;
    if (timeline) {
      items.forEach((item,i)=>item.time=periods[i].key);
      items.sort((a,b)=>a.time-b.time);
      if (!trends.has(unit)) trends.set(unit,[]);
      trends.get(unit).push({title,items});
      continue;
    }
    const max=Math.max(...items.map(i=>i.value));
    const isShare=unit==="%" && !periods.some(Boolean) &&
      /構成比|内訳|シェア|占有率|\b(?:share|breakdown|composition)\b/i.test(title) &&
      !/増減|伸び|変化|前年比|成長|change|growth/i.test(title) &&
      items[0].refs.some(n=>items.every(i=>i.refs.includes(n))) &&
      Math.abs(items.reduce((sum,i)=>sum+i.value,0)-100)<1e-8;
    if (!isShare && items.every(i=>i.value===max)) continue;
    const type=isShare?"pie":"bar";
    charts.push({title,type,unit,items:items.map(({value,...i})=>({...i,percent:isShare?value:value/max*100}))});
  }
  // The same dates are present in every complete column. Never rescale lines independently.
  for (const [unit,columns] of trends) {
    const series=columns.slice(0,5);
    if (!series.some(s=>s.items.some(i=>i.value!==s.items[0].value))) continue;
    const max=Math.max(...series.flatMap(s=>s.items.map(i=>i.value)));
    for (const s of series) for (const i of s.items) i.percent=i.value/max*100;
    const line={type:"line",unit,title:series[0].title,items:series[0].items};
    if (series.length>1) {
      line.series=series;
      line.max=max;
      line.title=series.map(s=>s.title).join(" / ")+" ("+unit+")";
    }
    charts.push(line);
  }
  // Prefer informative trends and breakdowns when more than two metrics are available.
  const priority=c=>c.series?2:c.type==="bar"?0:1;
  charts.sort((a,b)=>priority(b)-priority(a));
  return charts.slice(0,2);
}

// Keep each series' own citations, including when a date combines several sources.
function browserReportValue(chart,index,cite) {
  const value=i=>i.text+(cite?" "+i.refs.map(n=>"["+n+"]").join(" "):"");
  return chart.series?chart.series.map(s=>s.title+" "+value(s.items[index])).join(" / "):value(chart.items[index]);
}

function browserReportLines(ctx,chart,text) {
  const {series,items,max}=chart;
  const colors=["#08796f","#305fac","#b55220","#81499a","#565d69"];
  const patterns=[[],[7,3],[2,3],[9,3,2,3],[12,4]];
  const first=items[0].time, span=items.at(-1).time-first;
  const top=series.length>3?53:34, bottom=146;
  const x=i=>51+308*(i.time-first)/span;
  const y=p=>bottom-(bottom-top)*p/100;
  for (const percent of [0,50,100]) {
    ctx.strokeStyle="#ccdce1";ctx.lineWidth=1;
    ctx.beginPath();ctx.moveTo(47,y(percent));ctx.lineTo(365,y(percent));ctx.stroke();
    text(String(percent===100?max:percent===50?max/2:0),23,y(percent),"#38586c",40,11);
  }
  // Suppress crowded intermediate labels only. Every observation stays in the table.
  let last=-Infinity;
  for (const item of items) {
    const pos=x(item);
    if (item!==items.at(-1) && (pos-last<60 || x(items.at(-1))-pos<60)) continue;
    text(item.name,pos,164,"#38586c",57,11);
    last=pos;
  }
  function marker(k,x,y) {
    ctx.beginPath();
    if (k===0) ctx.arc(x,y,3.7,0,Math.PI*2);
    else if (k===1) ctx.rect(x-3.5,y-3.5,7,7);
    else {
      const sides=k+1;
      for (let j=0;j<sides;j++) {
        const a=j*2*Math.PI/sides;
        ctx.lineTo(x+4.7*Math.sin(a),y-4.7*Math.cos(a));
      }
      ctx.closePath();
    }
    ctx.fillStyle=colors[k];ctx.fill();
    ctx.strokeStyle="#fff";ctx.lineWidth=1;ctx.stroke();
  }
  series.forEach((s,k)=>{
    const cols=series.length===4?2:Math.min(series.length,3);
    const width=392/cols, left=10+k%cols*width, cy=14+Math.floor(k/cols)*19;
    ctx.strokeStyle=colors[k];ctx.lineWidth=2.3;ctx.setLineDash(patterns[k]);
    ctx.beginPath();ctx.moveTo(left,cy);ctx.lineTo(left+23,cy);ctx.stroke();
    ctx.beginPath();
    for (const i of s.items) ctx.lineTo(x(i),y(i.percent));
    ctx.stroke();ctx.setLineDash([]);
    marker(k,left+11,cy);
    for (const i of s.items) marker(k,x(i),y(i.percent));
    ctx.font="600 12px sans-serif";ctx.textAlign="left";ctx.fillStyle="#18374b";
    const chars=Array.from(s.title), limit=cols===2?16:10;
    const label=chars.length>limit?chars.slice(0,limit-4).join("")+"…"+chars.slice(-3).join(""):s.title;
    ctx.fillText(label,left+29,cy,width-38);
  });
}

// Only draw from the verified chart data. Values and source links remain selectable outside the image.
function browserReportPlot(chart) {
  const canvas=document.createElement("canvas");
  canvas.width=1200; canvas.height=540;
  const ctx=canvas.getContext("2d");
  ctx.scale(3,3);
  ctx.fillStyle="#f6f9fa"; ctx.fillRect(0,0,400,180);
  const items=chart.items;
  function text(value,x,y,color,width=360,size=13) {
    ctx.font="600 "+size+"px sans-serif";
    ctx.textAlign="center"; ctx.textBaseline="middle"; ctx.fillStyle=color;
    ctx.fillText(value,x,y,width);
  }
  if (chart.series) {
    browserReportLines(ctx,chart,text);
  } else if (chart.type==="pie") {
    const palette=["#08796f","#3568a3","#b65924","#72539c","#a6385b","#546571"];
    let start=-Math.PI/2;
    items.forEach((item,k)=>{
      const angle=item.percent*Math.PI/50;
      if (angle>0) {
        ctx.fillStyle=palette[k]; ctx.beginPath(); ctx.moveTo(95,90);
        ctx.arc(95,90,79,start,start+angle); ctx.closePath(); ctx.fill();
        ctx.strokeStyle="#f6f9fa"; ctx.lineWidth=1.5; ctx.stroke();
        const mid=start+angle/2;
        if (item.percent>=10) text(item.text,95+51*Math.cos(mid),90+51*Math.sin(mid),"white",48);
      }
      start+=angle;
      const y=90+(k-(items.length-1)/2)*26;
      ctx.fillStyle=palette[k];ctx.fillRect(193,y-5,10,10);
      ctx.textAlign="left";ctx.font="600 13px sans-serif";ctx.textBaseline="middle";ctx.fillStyle="#18374b";
      const chars=Array.from(item.name);
      const short=chars.length>12?chars.slice(0,11).join("")+"…":item.name;
      ctx.fillText(short,211,y,116);
      ctx.textAlign="right";ctx.fillText(item.text,389,y,59);
    });
  } else {
    const start=items[0].time, span=items.at(-1).time-start;
    const points=items.map(i=>({x:44+312*(i.time-start)/span,y:143-115*i.percent/100,item:i}));
    ctx.strokeStyle="#d3e1e7";ctx.lineWidth=1;
    for (const y of [28,85.5,143]) {
      ctx.beginPath();ctx.moveTo(44,y);ctx.lineTo(356,y);ctx.stroke();
    }
    text("0",26,143,"#52677a");
    const path=new Path2D();
    for (const {x,y} of points) path.lineTo(x,y);
    ctx.strokeStyle="#08796f";ctx.lineWidth=2.8;ctx.stroke(path);
    path.lineTo(356,143);path.lineTo(44,143);path.closePath();
    ctx.fillStyle="rgba(8,121,111,.09)";ctx.fill(path);
    const step=Math.min(...points.slice(1).map((p,i)=>p.x-points[i].x));
    points.forEach(({x,y,item},k)=>{
      ctx.fillStyle="#08796f";ctx.beginPath();ctx.arc(x,y,4.5,0,Math.PI*2);ctx.fill();
      ctx.strokeStyle="white";ctx.lineWidth=1.5;ctx.stroke();
      const end=!k || k===points.length-1;
      if (step>=58 || end) {
        const width=step<58?84:Math.min(84,step-4);
        text(item.text,x,y-14,"#08695f",width);
        text(item.name,x,163,"#38586c",width,12);
      }
    });
  }
  return canvas.toDataURL("image/png").split(",")[1];
}

// Render and export the same snapshot. No additional network or AI requests.
function browserReport(record, meta) {
  const line=value=>typeof value==="string" ? value.replace(/[\s\u0000-\u001f]+/gu," ").trim() : "";
  const title=line(record.topic), summary=line(record.summary);
  const questions=(record.questions||[]).map(line).filter(Boolean);
  const sources=[], facts=[], subjects=new Map(), labels=new Set();
  for (const [index,f] of record.findings.entries()) {
    const u=chatWebUrl(f?.url);
    if (!u || !line(f.fact)) continue;
    let source=sources.find(s=>s.url===u.href);
    if (!source) {
      source={index,n:sources.length+1,url:u.href,title:line(f.title)||u.host,date:line(f.date)};
      sources.push(source);
    }
    const subject=line(f.subject);
    const fact={text:line(f.fact),source,subject};
    facts.push(fact);
    if (!subject || !Array.isArray(f.criteria)) continue;
    for (const entry of f.criteria) {
      const key=line(entry?.label), value=line(entry?.value);
      if (!key || !value) continue;
      labels.add(key);
      if (!subjects.has(subject)) subjects.set(subject,new Map());
      const cells=subjects.get(subject);
      if (!cells.has(key)) cells.set(key,[]);
      const values=cells.get(key);
      if (!values.some(x=>x.source===source && x.text===value)) values.push({text:value,source});
      fact.hasCells=true;
    }
  }
  // Keep conflicting values and their references side by side. Never infer missing cells.
  const axis=[...labels];
  const structured=subjects.size>0;
  const charts=browserReportCharts(subjects,axis);
  const trend=charts.find(c=>c.type==="line");
  const ordered=trend?trend.items.map(i=>i.name):[...subjects.keys()];
  if (trend) {
    const rank=new Map(ordered.map((name,i)=>[name,i]));
    facts.sort((a,b)=>(rank.get(a.subject)??Infinity)-(rank.get(b.subject)??Infinity));
  }
  const scale=[charts.some(c=>c.type==="line")?tr("折れ線は観測時点の間隔に合わせ、縦軸は0から始まります。"):"",
    charts.some(c=>c.type==="pie")?tr("円グラフは合計100%の内訳です。"):"",
    charts.some(c=>c.type==="bar")?tr("棒の長さは項目ごとに、0から最大値までを示します。"):""].filter(Boolean).join(" ");
  const plot=c=>c.png ||= browserReportPlot(c);
  const evidence=facts.map(f=>({from:"["+f.source.n+"] "+f.source.title,to:f.text,index:f.source.index}));
  const missing=tr("未確認");
  const plain=text=>[{text}];
  const columns=structured ? [tr("対象"),...axis] : [tr("資料名"),tr("要点"),tr("資料の日付")];
  const rows=structured ? ordered.map(name=>[
    plain(name),...axis.map(key=>subjects.get(name).get(key)||[])
  ]) : facts.map(f=>[plain(f.subject||f.source.title),[f],plain(f.source.date||missing)]);
  const extra=structured?facts.filter(x=>!x.hasCells):[];
  const needsHint=!structured || rows.some(row=>row.some(cell=>!cell.length));
  const paired=charts.length===1 && charts[0].type!=="bar" && columns.length===2 &&
    charts[0].items.every(i=>i.name.length<=15 && i.text.length<=15);
  const heading=structured?tr("項目別の比較"):tr("出典別の整理");
  const hint=structured?tr("未確認は、今回の出典で値が得られなかった項目です。"):
    tr("共通の比較項目がないため、出典ごとに要点を並べています。");
  const cite=s=>`<button type="button" class="wr-cite" data-investigate="source" data-index="${s.index}" title="${esc(s.title)}" aria-label="${esc(tr("出典：{0}",{0:s.title}))}">[${s.n}]</button>`;
  const content=x=>esc(x.text)+(x.source?" "+cite(x.source):"");
  const cell=values=>values.length ? values.map(content).join("<br>") : `<span class="sub">${missing}</span>`;
  function table() {
    return `<div class="wr-scroll" tabindex="0" role="region" aria-label="${heading}"><table>
      <thead><tr>${columns.map(h=>`<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map(row=>`<tr><th scope="row">${cell(row[0])}</th>${row.slice(1).map(c=>`<td>${cell(c)}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></div>`;
  }
  const label=full=>full?tr("調査報告書"):tr("比較表");
  const byline=[meta,tr("出典 {0}件",{0:sources.length})].join("  ·  ");
  const number=i=>String(i).padStart(2,"0");
  function chartHtml() {
    const figures=charts.map(c=>{
      const caption=`<figcaption>${esc(c.title)}</figcaption>`;
      if (c.type!=="bar") {
        const alt=c.items.map((i,j)=>i.name+" "+browserReportValue(c,j,false)).join(", ");
        return `<figure data-chart="${c.type}">${caption}<img class="wr-plot${c.series?" wr-lines":""}" alt="${esc(alt)}" src="data:image/png;base64,${plot(c)}"></figure>`;
      }
      return `<figure data-chart="bar">${caption}
        ${c.items.map(i=>`<div><span>${esc(i.name)}</span><strong>${esc(i.text)} ${i.refs.map(n=>cite(sources[n-1])).join(" ")}</strong>
          <i aria-hidden="true"><i style="width:${i.percent}%"></i></i></div>`).join("")}</figure>`;
    });
    return `<div class="wr-charts">${figures.join("")}</div><small class="wr-scale">${scale}</small>`;
  }
  function diagramHtml() {
    return `<div class="wr-evidence">${evidence.map(e=>`<div>
      <button type="button" data-investigate="source" data-index="${e.index}">${esc(e.from)}</button>
      <span aria-hidden="true">→</span><p>${esc(e.to)}</p></div>`).join("")}</div>`;
  }
  function html(full) {
    const notes=full?facts:extra;
    let index=0;
    const section=(name,body)=>`<section><h4><span>${number(++index)}</span>${name}</h4>${body}</section>`;
    return `<article class="wr-document">
      <header><b>DayShirube　/　${label(full)}</b><h3>${esc(title)}</h3><small>${esc(byline)}</small></header>
      ${full && summary?`<section class="wr-lead"><b>${tr("結論")}</b><p>${esc(summary)}</p></section>`:""}
      ${section(heading,full && paired?`<div class="wr-pair">${chartHtml()}${table()}</div>`:
        (full && charts.length?chartHtml():"")+table()+(needsHint?`<small>${hint}</small>`:""))}
      ${notes.length?section(full?tr("根拠"):tr("その他の調査結果"),full?diagramHtml():`<ul>${notes.map(x=>`<li>${content(x)}</li>`).join("")}</ul>`):""}
      ${full && questions.length?section(tr("次に確認すること"),`<ul>${questions.map(q=>`<li>${esc(q)}</li>`).join("")}</ul>`):""}
      ${section(tr("出典"),sources.map(s=>`<button type="button" class="wr-link" data-investigate="source" data-index="${s.index}"><span>[${s.n}] ${esc(s.title)}</span><small>${esc([new URL(s.url).hostname,s.date].filter(Boolean).join(" · "))}</small></button>`).join(""))}
      <small>${tr("AIがまとめた内容です。重要な情報は出典で確認してください。")}</small>
    </article>`;
  }
  // Untrusted text must not create active markup, extra rows or table columns.
  const md=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/[\\`*_{}[\]()#+!|~]/g,"\\$&");
  const ref=s=>"["+s.n+"]";
  const textCell=(values,escape)=>values.length ? values.map(x=>escape(x.text)+(x.source?" "+ref(x.source):"")).join(" / ") : missing;
  const name=full=>label(full)+"｜"+title;
  function markdown(full) {
    const out=["# "+md(name(full)),md(meta)];
    if (full && summary) out.push("## "+tr("結論"),md(summary));
    const row=items=>"| "+items.join(" | ")+" |";
    out.push("## "+heading,[row(columns.map(md)),row(columns.map(()=>"---")),
      ...rows.map(r=>row(r.map(c=>textCell(c,md))))].join("\n"),hint);
    const notes=full?facts:extra;
    if (notes.length) out.push("## "+(full?tr("根拠"):tr("その他の調査結果")),
      notes.map(x=>"- "+md(x.text)+" "+ref(x.source)).join("\n"));
    if (full && questions.length) out.push("## "+tr("次に確認すること"),questions.map(q=>"- "+md(q)).join("\n"));
    out.push("## "+tr("出典"),sources.map(s=>{
      const url=s.url.replace(/[()|<>]/g,c=>"%"+c.charCodeAt(0).toString(16));
      return "- "+ref(s)+" ["+md(tr("出典：{0}",{0:s.title}))+"]("+url+")"+(s.date?" · "+md(s.date):"");
    }).join("\n"),tr("AIがまとめた内容です。重要な情報は出典で確認してください。"));
    return out.join("\n\n")+"\n";
  }
  function delimited(sep) {
    const links=items=>[...new Set(items.map(x=>x.source).filter(Boolean))]
      .map(s=>ref(s)+" "+s.title+" "+s.url).join(" / ");
    const grid=[[...columns,...(extra.length?[tr("補足")]:[]),tr("出典")],
      ...rows.map(row=>[...row.map(c=>textCell(c,x=>x)),...(extra.length?[""]:[]),links(row.flat())]),
      ...extra.map(f=>[f.subject||f.source.title,...axis.map(()=>missing),f.text,links([f])])];
    const quote=value=>{
      const safe=/^[\s\uFEFF]*[=+@\-＝＋＠－]/u.test(value)?"'"+value:value;
      return sep===","?'"'+safe.replace(/"/g,'""')+'"':safe;
    };
    return grid.map(row=>row.map(quote).join(sep)).join("\r\n");
  }
  // Both paginated formats use the same rows and reference numbers as the preview.
  function pages(full) {
    const blocks=[{kind:"title",text:title,label:label(full)}];
    let index=0;
    const add=(kind,text)=>blocks.push(kind==="heading"?{kind,text,number:number(++index)}:{kind,text});
    add("note",byline);
    if (full && summary) {
      blocks.push({kind:"body",role:"summary",label:tr("結論"),text:summary});
    }
    add("heading",heading);
    if (full && charts.length) {
      blocks.push({kind:"charts",scale,paired,charts:charts.map(c=>({title:c.title,type:c.type,png:c.type==="bar"?undefined:plot(c),
        items:c.items.map((i,j)=>({name:i.name,percent:i.percent,text:browserReportValue(c,j,true)}))}))});
    }
    const grid=[columns,...rows.map(row=>row.map(c=>textCell(c,x=>x)))];
    // Repeat the subject in every group if the model returned unrelated sets of criteria.
    for (let i=1;i<columns.length;i+=5) {
      blocks.push({kind:"table",rows:grid.map(row=>[row[0],...row.slice(i,i+5)])});
    }
    if (needsHint && (!full || !paired)) add("note",hint);
    const notes=full?facts:extra;
    if (notes.length) {
      add("heading",full?tr("根拠"):tr("その他の調査結果"));
      if (full) {
        for (const {from,to} of evidence) blocks.push({kind:"evidence",from,to});
      } else {
        for (const f of notes) add("body",ref(f.source)+" "+f.text);
      }
    }
    if (full && questions.length) {
      add("heading",tr("次に確認すること"));
      for (const q of questions) add("body","• "+q);
    }
    add("heading",tr("出典"));
    for (const s of sources) blocks.push({kind:"source",text:ref(s)+" "+[s.title,s.date].filter(Boolean).join(" · "),url:s.url});
    add("note",tr("AIがまとめた内容です。重要な情報は出典で確認してください。"));
    return blocks;
  }
  async function office(full,format) {
    if (format==="excel" || format==="powerpoint") {
      const grid=rows.map(row=>row.map((cell,i)=>{
        const measure=structured && i && browserReportMeasure(cell);
        return measure || textCell(cell,x=>x);
      }));
      const data={title,byline,columns,grid,charts,sources,facts,
        summary:full?summary:"",questions:full?questions:[]};
      if (format==="powerpoint") {
        const table=rows.map(row=>row.map(cell=>textCell(cell,x=>x)));
        return saveFile(full,await browserReportPowerPoint(data,table,full),".pptx");
      }
      return saveFile(full,await browserReportExcel(data),".xlsx");
    }
    const blocks=pages(full);
    if (format==="pdf") {
      const {pdf}=await api("/api/browser-research",{action:"pdf",blocks});
      const bytes=Uint8Array.from(atob(pdf),c=>c.charCodeAt(0));
      saveFile(full,new Blob([bytes],{type:"application/pdf"}),".pdf");
    } else {
      saveFile(full,await browserReportWord(blocks),".docx");
    }
  }
  function download(full) {
    const blob=new Blob([full?markdown(true):"\uFEFF"+delimited(",")],
      {type:(full?"text/markdown":"text/csv")+";charset=utf-8"});
    saveFile(full,blob,full?".md":".csv");
  }
  function saveFile(full,blob,extension) {
    const link=document.createElement("a");
    link.download=name(full).replace(/[\\/:*?"<>|]/g,"_").slice(0,68)+extension;
    link.href=URL.createObjectURL(blob);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  return {name,html,markdown,delimited,download,office};
}

// Native headings, links and editable tables share the print palette.
async function browserReportWord(blocks) {
  const W=await loadDocx(), font=wordFont();
  const children=[];
  const ink="18374B", teal="087769", muted="52677A";
  const run=(text,opts={})=>new W.TextRun({font,text,size:21,color:ink,...opts});
  const link=(text,url)=>new W.ExternalHyperlink({link:url,
    children:[run(text,{color:teal,bold:true})]});
  const rule=(color,size=5,space=0)=>({style:W.BorderStyle.SINGLE,size,color,space});
  const width=10000;
  const none={style:W.BorderStyle.NONE,size:0,color:"FFFFFF"};
  const borders={top:none,bottom:none,left:none,right:none,insideVertical:none,insideHorizontal:rule("D9E5E8")};
  // Only the bar is an image. Keep all names, values and references editable.
  function bar(item,px,color) {
    const canvas=document.createElement("canvas");
    canvas.width=px*3; canvas.height=21;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#E5EDF1";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle=color;
    ctx.fillRect(0,0,canvas.width*item.percent/100,canvas.height);
    const data=Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]),c=>c.charCodeAt(0));
    return new W.ImageRun({type:"png",data,transformation:{width:px,height:7},
      altText:{title:item.name,description:item.text,name:item.name}});
  }
  const figureCell=(size,fill,content)=>new W.TableCell({
    width:{type:W.WidthType.DXA,size},shading:{fill},verticalAlign:W.VerticalAlign.CENTER,
    margins:{left:120,right:120,top:70,bottom:70},children:content
  });
  function figureRow(cells,sizes) {
    return new W.Table({width:{size:width,type:W.WidthType.DXA},columnWidths:sizes,
      layout:W.TableLayoutType.FIXED,borders,rows:[new W.TableRow({cantSplit:true,children:cells})]});
  }
  for (const b of blocks) {
    if (b.kind==="charts") {
      const col=width/b.charts.length;
      const px=Math.floor((col-320)/15);
      const cells=b.charts.map((chart,k)=>{
        const content=[new W.Paragraph({spacing:{after:60},children:[run(chart.title,{bold:true,size:20})]})];
        if (chart.png) {
          const data=Uint8Array.from(atob(chart.png),c=>c.charCodeAt(0));
          const w=Math.min(px,440);
          const image=new W.ImageRun({type:"png",data,transformation:{width:w,height:Math.round(w*.45)},
            altText:{title:chart.title,description:chart.items.map(i=>i.name+" "+i.text).join(", "),name:chart.title}});
          content.push(new W.Paragraph({alignment:W.AlignmentType.CENTER,children:[image]}));
          return figureCell(col,"F6F9FA",content);
        }
        for (const item of chart.items) {
          content.push(new W.Paragraph({spacing:{before:40,after:0},keepNext:true,
            children:[run(item.name+"  ",{size:18}),run(item.text,{bold:true,size:18})]}),
            new W.Paragraph({spacing:{before:0,after:40},children:[bar(item,px,k?"#467DB8":"#128878")]}));
        }
        return figureCell(col,"F6F9FA",content);
      });
      children.push(figureRow(cells,cells.map(()=>col)),
        new W.Paragraph({spacing:{before:40,after:100},children:[run(b.scale,{color:muted,size:16})]}));
    } else if (b.kind==="evidence") {
      const sizes=[3700,500,5800];
      const cells=[b.from,"→",b.to].map((text,k)=>figureCell(sizes[k],["EAF6F3","FFFFFF","F2F6F8"][k],[
        new W.Paragraph({spacing:{after:0,before:0,line:280},
          children:[run(text,{size:19,color:k===2?ink:teal,bold:k!==2})]})
      ]));
      children.push(figureRow(cells,sizes));
    } else if (b.kind==="table") {
      const n=b.rows[0].length, col=Math.floor(width/n);
      const rows=b.rows.map((row,i)=>new W.TableRow({
        tableHeader:i===0,
        children:row.map((value,j)=>new W.TableCell({
          width:{size:col,type:W.WidthType.DXA},
          margins:{top:110,bottom:110,left:130,right:130},
          shading:{fill:!i?ink:i%2?"FFFFFF":"F2F6F8"},
          children:[new W.Paragraph({spacing:{after:0,before:0,line:280},
            children:[run(value,{color:i?ink:"FFFFFF",bold:!i||!j,size:19})]})]
        }))
      }));
      children.push(new W.Table({rows,borders,columnWidths:Array(n).fill(col),layout:W.TableLayoutType.FIXED,
        width:{size:width,type:W.WidthType.DXA}}));
    } else if (b.kind==="title") {
      children.push(new W.Paragraph({border:{top:rule(teal,20,8)},keepNext:true,spacing:{after:100},
        children:[run("DayShirube　/　"+b.label,{color:teal,bold:true,size:19})]}),
        new W.Paragraph({heading:W.HeadingLevel.HEADING_1,keepNext:true,spacing:{before:0,after:80},
          children:[run(b.text,{size:38,bold:true})]}));
    } else if (b.kind==="heading") {
      children.push(new W.Paragraph({heading:W.HeadingLevel.HEADING_2,keepNext:true,
        spacing:{before:280,after:160},border:{bottom:rule("CDDDE3",5,3)},
        children:[run(b.number+"　",{size:20,color:teal,bold:true}),run(b.text,{size:25,bold:true})]}));
    } else if (b.role==="summary") {
      const size={size:width,type:W.WidthType.DXA};
      const sentences=b.text.split(/(?<=。)(?=[^」』）])/u);
      const lines=sentences.length===2?sentences:[b.text];
      const lead=new W.Paragraph({keepLines:true,spacing:{before:0,after:0,line:350},
        children:[run(b.label,{bold:true,color:teal,size:19}),...lines.map(s=>run(s,{break:1,size:23}))]});
      const cell=new W.TableCell({width:size,shading:{fill:"EAF6F3"},
        margins:{left:230,right:230,top:120,bottom:150},children:[lead]});
      children.push(new W.Table({width:size,columnWidths:[width],borders:{...borders,left:rule(teal,22)},
        rows:[new W.TableRow({children:[cell]})]}));
    } else if (b.kind==="source") {
      children.push(new W.Paragraph({keepNext:true,spacing:{after:20},children:[link(b.text,b.url)]}),
        new W.Paragraph({spacing:{after:100},children:[run(b.url,{size:17,color:muted})]}));
    } else {
      children.push(new W.Paragraph({spacing:{before:70,after:80,line:320},
        children:[run(b.text,b.kind==="note"?{size:18,color:muted}:{})]}));
    }
  }
  const footer=new W.Footer({children:[new W.Paragraph({
    tabStops:[{type:W.TabStopType.RIGHT,position:width}],
    children:[run("DayShirube",{color:muted,size:18,bold:true}),
      new W.TextRun({font,size:18,color:muted,children:[new W.Tab(),W.PageNumber.CURRENT]})]
  })]});
  return W.Packer.toBlob(new W.Document({creator:"DayShirube",title:blocks[0].text,
    sections:[{footers:{default:footer},properties:{page:{size:{width:11906,height:16838},
      margin:{top:1020,bottom:1150,left:950,right:950,footer:560}}},children}]}));
}
