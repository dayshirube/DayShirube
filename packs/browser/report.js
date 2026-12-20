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
  const missing=tr("未確認");
  const plain=text=>[{text}];
  const columns=structured ? [tr("対象"),...axis] : [tr("資料名"),tr("要点"),tr("資料の日付")];
  const rows=structured ? Array.from(subjects,([name,cells])=>[
    plain(name),...axis.map(key=>cells.get(key)||[])
  ]) : facts.map(f=>[plain(f.subject||f.source.title),[f],plain(f.source.date||missing)]);
  const extra=structured?facts.filter(x=>!x.hasCells):[];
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
  function html(full) {
    const notes=full?facts:extra;
    let index=0;
    const section=(name,body)=>`<section><h4><span>${number(++index)}</span>${name}</h4>${body}</section>`;
    return `<article class="wr-document">
      <header><b>DayShirube　/　${label(full)}</b><h3>${esc(title)}</h3><small>${esc(byline)}</small></header>
      ${full && summary?`<section class="wr-lead"><b>${tr("結論")}</b><p>${esc(summary)}</p></section>`:""}
      ${section(heading,table()+`<small>${hint}</small>`)}
      ${notes.length?section(full?tr("根拠"):tr("その他の調査結果"),`<ul>${notes.map(x=>`<li>${content(x)}</li>`).join("")}</ul>`):""}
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
    const grid=[columns,...rows.map(row=>row.map(c=>textCell(c,x=>x)))];
    // Repeat the subject in every group if the model returned unrelated sets of criteria.
    for (let i=1;i<columns.length;i+=5) {
      blocks.push({kind:"table",rows:grid.map(row=>[row[0],...row.slice(i,i+5)])});
    }
    add("note",hint);
    const notes=full?facts:extra;
    if (notes.length) {
      add("heading",full?tr("根拠"):tr("その他の調査結果"));
      for (const f of notes) add("body",ref(f.source)+" "+f.text);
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
  for (const b of blocks) {
    if (b.kind==="table") {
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
