// Local PresentationML export. Use typed Office parts only, never markup from research results.
async function browserReportPowerPoint(data,table,full) {
  const {zip,xml,drawing,rel,mime,write,relationships,finish}=await browserReportPackage();
  const {title,byline,summary,columns,charts,sources,facts,questions}=data;
  const ns="http://schemas.openxmlformats.org/presentationml/2006/main";
  const attrs=`xmlns:p="${ns}" xmlns:a="${drawing}/main" xmlns:r="${rel}"`;
  const slides=[];
  const ink="18374B", teal="087769", muted="52677A", white="FFFFFF";
  const fill=c=>`<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
  const pt=n=>Math.round(n*12700);
  const offset=(x,y,w,h)=>`<a:off x="${pt(x)}" y="${pt(y)}"/><a:ext cx="${pt(w)}" cy="${pt(h)}"/>`;
  const group='<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
  const ctx=document.createElement("canvas").getContext("2d");
  function lines(value,size,width) {
    ctx.font=size+"px sans-serif";
    const result=[];
    let line="",w=0;
    for (const ch of value) {
      const advance=ctx.measureText(ch).width;
      if (line && w+advance>width*.91) {
        result.push(line);
        line="";
        w=0;
      }
      line+=ch;
      w+=advance;
    }
    return [...result,line];
  }
  function paragraphs(values,size,color,bold,link) {
    if (!values.length) return "<a:p/>";
    const font=`<a:latin typeface="Calibri"/><a:ea typeface="Yu Gothic"/>`;
    const click=link?`<a:hlinkClick r:id="rId${link}"/>`:"";
    return values.map(v=>`<a:p><a:pPr><a:lnSpc><a:spcPts val="${Math.round(size*138)}"/></a:lnSpc></a:pPr>
      <a:r><a:rPr sz="${size*100}" b="${bold?1:0}">${fill(color)}${font}${click}</a:rPr><a:t>${xml(v)}</a:t></a:r></a:p>`).join("");
  }
  function page(section) {
    const shapes=[],refs=[["slideLayout","../slideLayouts/slideLayout1.xml"]];
    const number=slides.push({shapes,refs});
    function text(value,x,y,w,h,size,color=ink,bold=false,url="") {
      const id=shapes.length+2;
      const link=url?refs.push(["hyperlink",url]):0;
      const body=paragraphs(Array.isArray(value)?value:[value],size,color,bold,link);
      shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr><a:xfrm>${offset(x,y,w,h)}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
        <p:txBody><a:bodyPr lIns="0" rIns="0" tIns="0" bIns="0" anchor="ctr" wrap="square"><a:normAutofit/></a:bodyPr>
        <a:lstStyle/>${body}</p:txBody></p:sp>`);
    }
    function frame(name,x,y,w,h,uri,content) {
      const id=shapes.length+2;
      shapes.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm>${offset(x,y,w,h)}</p:xfrm><a:graphic><a:graphicData uri="${drawing}/${uri}">${content}</a:graphicData></a:graphic></p:graphicFrame>`);
    }
    text("DayShirube    /    "+section,44,18,850,24,13,teal,true);
    text(String(number).padStart(2,"0"),890,497,45,22,12,muted);
    return {text,frame,refs};
  }
  // Repeat the section title on continuation pages. Keep links on each fragment.
  function listing(heading,items,previous) {
    let slide,y=500;
    const required=items.reduce((h,[value])=>h+lines(value,18,862).length*25+22,59);
    if (items.length && previous && previous.y+required<=490) {
      ({slide,y}=previous);
      slide.text(heading,44,y,872,42,23,ink,true);
      y+=54;
    }
    for (const [value,url] of items) {
      const rest=lines(value,18,862);
      while (rest.length) {
        if (y+Math.min(14,rest.length)*25>477) {
          slide=page(full?tr("調査報告書"):tr("比較表"));
          slide.text(heading,44,49,872,49,29,ink,true);
          y=116;
        }
        const part=rest.splice(0,14);
        slide.text(part,44,y,872,part.length*25+5,18,url?teal:ink,false,url);
        y+=part.length*25+22;
      }
    }
    return slide?{slide,y}:previous;
  }
  const cover=page(full?tr("調査報告書"):tr("比較表"));
  let size=33,heading=lines(title,size,870);
  while (size>16 && heading.length*size*1.4>345) {
    size--;
    heading=lines(title,size,870);
  }
  const titleH=heading.length*size*1.4+6;
  const intro=summary?summary.split(/(?<=[。！？])|(?<=[.!?])\s+/u).filter(Boolean).flatMap(s=>lines(s,21,860)):[];
  const fits=intro.length>0 && titleH+intro.length*30<336;
  const top=Math.max(50,(460-titleH-(fits?intro.length*30+28:0))/2);
  cover.text(heading,44,top,872,titleH,size,ink,true);
  if (fits) cover.text(intro,44,top+titleH+28,872,intro.length*30+6,21,teal);
  cover.text(byline,44,451,865,35,14,muted);
  if (summary && !fits) listing(tr("結論"),[[summary]]);

  if (charts.length) {
    const {blob,plots}=await browserReportExcel(data,true);
    const bytes=await blob.arrayBuffer();
    charts.forEach((chart,i)=>{
      const id=i+1;
      const slide=page(tr("項目別の比較"));
      const label=chart.series?chart.title:chart.title+" ("+chart.unit+")";
      const size=lines(label,26,870).length===1?26:18;
      const heading=lines(label,size,870);
      slide.text(heading.length<=2?heading:tr("項目別の比較")+" ("+chart.unit+")",44,45,872,60,size,ink,true);
      const target="chart"+id+".xml";
      const rid=slide.refs.push(["chart","../charts/"+target]);
      slide.frame("Chart "+id,44,112,872,353,"chart",`<c:chart xmlns:c="${drawing}/chart" r:id="rId${rid}"/>`);
      const nums=(chart.series||[chart]).flatMap(s=>s.items.flatMap(item=>item.refs));
      const refs=[...new Set(nums)].sort((a,b)=>a-b).map(n=>"["+n+"]").join(" ");
      const uneven=chart.type==="line" && chart.items.slice(1).some((item,j)=>
        item.time-chart.items[j].time!==chart.items[1].time-chart.items[0].time);
      slide.text(tr("出典")+"  "+refs+(uneven?"    "+tr("横軸は観測順に等間隔"):""),44,490,830,29,13,muted);
      write("ppt/charts/"+target,plots[i],"drawingml.chart");
      const book="data"+id+".xlsx";
      zip.file("ppt/embeddings/"+book,bytes);
      relationships("ppt/charts/_rels/"+target+".rels",[["package","../embeddings/"+book]]);
    });
  }

  // Split both wide tables and tall cells. Keep row labels and headers with every fragment.
  for (let start=1;start<columns.length;start+=4) {
    const select=row=>[row[0],...row.slice(start,start+4)];
    const labels=select(columns);
    const widths=labels.map((_,i)=>i?702/(labels.length-1):170);
    const compact=[labels,...table.map(select)].some(row=>row.some((v,i)=>lines(v,17,widths[i]-18).length>1));
    const font=compact?14:17;
    const wrap=row=>row.map((v,i)=>lines(v,font,widths[i]-18));
    const header=wrap(labels);
    const depth=row=>Math.max(...row.map(c=>c.length));
    const height=row=>compact?depth(row)*20+14:Math.min(65,Math.floor(350/(table.length+1)));
    const headH=height(header);
    let batch=[],used=headH;
    function flush() {
      if (!batch.length) return;
      const slide=page(full?tr("調査報告書"):tr("比較表"));
      slide.text(tr("項目別の比較"),44,49,872,49,29,ink,true);
      const cols=widths.map(w=>`<a:gridCol w="${pt(w)}"/>`).join("");
      const rows=[header,...batch].map((row,i)=>{
        const cells=row.map((v,j)=>{
          const bg=i===0?ink:i%2?"EDF5F6":"F9FBFC";
          return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paragraphs(v,font,i?ink:white,!i||!j)}</a:txBody>
            <a:tcPr marL="91440" marR="91440" marT="50800" marB="50800" anchor="ctr">${fill(bg)}</a:tcPr></a:tc>`;
        });
        return `<a:tr h="${pt(height(row))}">${cells.join("")}</a:tr>`;
      });
      slide.frame("Table",44,116,872,used,"table",`<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${cols}</a:tblGrid>${rows.join("")}</a:tbl>`);
      batch=[];used=headH;
    }
    for (const row of table) {
      const cells=wrap(select(row));
      const step=Math.max(1,Math.floor((363-headH-14)/20));
      for (let offset=0;offset<depth(cells);offset+=step) {
        const slice=cells.map(c=>c.slice(offset,offset+step));
        if (offset && cells[0].length<=step) slice[0]=cells[0];
        if (used+height(slice)>363) flush();
        batch.push(slice);
        used+=height(slice);
      }
    }
    flush();
  }
  let last;
  if (full) {
    last=listing(tr("根拠"),facts.map(f=>["["+f.source.n+"]  "+f.text]));
    last=listing(tr("次に確認すること"),questions.map(q=>[q]),last);
  }
  listing(tr("出典"),sources.map(s=>["["+s.n+"]  "+[s.title,s.date,new URL(s.url).hostname].filter(Boolean).join("  ·  "),s.url]),last);

  const presentation="presentationml.";
  const tree=body=>`<p:cSld><p:spTree>${group}${body}</p:spTree></p:cSld>`;
  const ids=slides.map(({shapes,refs},i)=>{
    const file="slide"+(i+1)+".xml";
    write("ppt/slides/"+file,`<p:sld ${attrs}>${tree(shapes.join(""))}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,presentation+"slide");
    relationships("ppt/slides/_rels/"+file+".rels",refs);
    return `<p:sldId id="${256+i}" r:id="rId${i+2}"/>`;
  });
  relationships("_rels/.rels",[["officeDocument","ppt/presentation.xml"]]);
  relationships("ppt/_rels/presentation.xml.rels",[["slideMaster","slideMasters/slideMaster1.xml"],
    ...slides.map((_,i)=>["slide","slides/slide"+(i+1)+".xml"])]);
  write("ppt/presentation.xml",`<p:presentation ${attrs}>
    <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
    <p:sldIdLst>${ids.join("")}</p:sldIdLst><p:sldSz cx="${pt(960)}" cy="${pt(540)}"/>
    <p:notesSz cx="${pt(540)}" cy="${pt(720)}"/></p:presentation>`,presentation+"presentation.main");
  relationships("ppt/slideMasters/_rels/slideMaster1.xml.rels",[["slideLayout","../slideLayouts/slideLayout1.xml"],["theme","../theme/theme1.xml"]]);
  relationships("ppt/slideLayouts/_rels/slideLayout1.xml.rels",[["slideMaster","../slideMasters/slideMaster1.xml"]]);
  write("ppt/slideMasters/slideMaster1.xml",`<p:sldMaster ${attrs}>${tree("")}
    <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
    <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
    </p:sldMaster>`,presentation+"slideMaster");
  write("ppt/slideLayouts/slideLayout1.xml",`<p:sldLayout ${attrs} type="blank" preserve="1">${tree("")}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,presentation+"slideLayout");
  const palette={dk1:ink,lt1:white,dk2:muted,lt2:"EDF5F6",accent1:teal,accent2:"3568A3",accent3:"B65924",
    accent4:"72539C",accent5:"A6385B",accent6:"546571",hlink:teal,folHlink:"72539C"};
  const colors=Object.entries(palette).map(([k,v])=>`<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join("");
  const fonts='<a:latin typeface="Calibri"/><a:ea typeface="Yu Gothic"/><a:cs typeface="Arial"/>';
  const paint='<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  write("ppt/theme/theme1.xml",`<a:theme xmlns:a="${drawing}/main" name="DayShirube"><a:themeElements>
    <a:clrScheme name="DayShirube">${colors}</a:clrScheme>
    <a:fontScheme name="Office"><a:majorFont>${fonts}</a:majorFont><a:minorFont>${fonts}</a:minorFont></a:fontScheme>
    <a:fmtScheme name="Office"><a:fillStyleLst>${paint.repeat(3)}</a:fillStyleLst>
    <a:lnStyleLst>${[1,2,3].map(w=>`<a:ln w="${pt(w)}">${paint}</a:ln>`).join("")}</a:lnStyleLst>
    <a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>
    <a:bgFillStyleLst>${paint.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>
    </a:themeElements></a:theme>`,"theme");
  return finish(presentation+"presentation",`<Default Extension="xlsx" ContentType="${mime}spreadsheetml.sheet"/>`);
}
