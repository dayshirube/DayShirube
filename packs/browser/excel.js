// Native Excel charts use the visible data cells. No provider calls or server-side file access.
async function browserReportPackage() {
  const Zip=await officeScript("vendor/jszip.min.js");
  const zip=new Zip();
  const ss="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const drawing="http://schemas.openxmlformats.org/drawingml/2006";
  const rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pkg="http://schemas.openxmlformats.org/package/2006";
  const mime="application/vnd.openxmlformats-officedocument.";
  const xml=s=>String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu,"")
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  const str=s=>xml(String(s).replace(/_x[0-9a-f]{4}_/gi,m=>"_x005F_"+m.slice(1)));
  const col=i=>i<26?String.fromCharCode(65+i):col(Math.floor(i/26)-1)+col(i%26);
  const parts=[];
  function write(path,body,type) {
    zip.file(path,'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+body);
    if (type) parts.push(`<Override PartName="/${path}" ContentType="${mime+type}+xml"/>`);
  }
  function relationships(path,list) {
    const tags=list.map(([type,target],i)=>`<Relationship Id="rId${i+1}" Type="${rel}/${type}" Target="${xml(target)}"${type==="hyperlink"?' TargetMode="External"':""}/>`);
    write(path,`<Relationships xmlns="${pkg}/relationships">${tags.join("")}</Relationships>`);
  }
  function finish(type,defaults="") {
    write("[Content_Types].xml",`<Types xmlns="${pkg}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>${defaults}${parts.join("")}</Types>`);
    return zip.generateAsync({type:"blob",compression:"DEFLATE",mimeType:mime+type});
  }
  return {zip,ss,drawing,rel,mime,xml,str,col,write,relationships,finish};
}

// For PowerPoint, emit cached charts separately from the editable embedded workbook.
async function browserReportExcel({title,byline,summary,columns,grid,charts,sources,facts,questions},embedded=false) {
  const {ss,drawing,rel,xml,str,col,write,relationships,finish}=await browserReportPackage();
  const names=[tr("比較表"),tr("根拠")];
  relationships("_rels/.rels",[["officeDocument","xl/workbook.xml"]]);
  relationships("xl/_rels/workbook.xml.rels",[["worksheet","worksheets/sheet1.xml"],["worksheet","worksheets/sheet2.xml"],["styles","styles.xml"]]);
  write("xl/workbook.xml",`<workbook xmlns="${ss}" xmlns:r="${rel}"><sheets>${names.map((n,i)=>
    `<sheet name="${xml(n)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join("")}</sheets></workbook>`,"spreadsheetml.sheet.main");

  // Styles 0–5: body, title, metadata, summary, header, source link.
  const styles=[[0,0],[1,2],[2,0],[0,3],[3,4],[4,0]];
  const formats=[];
  function numericStyle(format) {
    let i=formats.indexOf(format);
    if (i<0) {
      i=formats.push(format)-1;
      styles.push([0,3,164+i]);
    }
    return 6+i;
  }
  function writeStyles() {
    const fonts=[["18374B",11],["FFFFFF",15,"<b/>"],["52677A",10],["FFFFFF",11,"<b/>"],["087769",11,"<u/>"]]
      .map(([color,size,extra=""])=>`<font>${extra}<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/></font>`);
    const fills=["18374B","EAF6F3","087769"].map(color=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`);
    const xfs=styles.map(([font,fill,num=0])=>`<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1" applyNumberFormat="1"><alignment vertical="center" horizontal="${num?"right":"left"}" indent="1" wrapText="1"/></xf>`);
    write("xl/styles.xml",`<styleSheet xmlns="${ss}">
      <numFmts count="${formats.length}">${formats.map((f,i)=>`<numFmt numFmtId="${164+i}" formatCode="${xml(f)}"/>`).join("")}</numFmts>
      <fonts count="5">${fonts.join("")}</fonts>
      <fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.join("")}</fills>
      <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>`,"spreadsheetml.styles");
  }
  function sheet(widths) {
    const rows=[],merges=[],links=[];
    const width=widths.reduce((a,b)=>a+b);
    function add(values,style=0,merge=false) {
      const n=rows.length+1;
      let height=style===1?34:24;
      const cells=values.map((v,i)=>{
        const address=col(i)+n;
        if (typeof v==="object") return `<c r="${address}" s="${numericStyle(v.format)}"><v>${v.number}</v></c>`;
        const chars=String(v).replace(/[^\x00-\x7f]/gu,"xx").length;
        const lines=Math.ceil(chars*(style===1?1.6:1.15)/(merge?width:widths[i]));
        height=Math.max(height,Math.min(408,lines*(style===1?24:17)+8));
        // Inline strings keep untrusted findings literal, even with a leading formula character.
        return `<c r="${address}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${str(v)}</t></is></c>`;
      });
      if (merge) merges.push(`<mergeCell ref="A${n}:${col(widths.length-1)}${n}"/>`);
      rows.push(`<row r="${n}" ht="${height}" customHeight="1">${cells.join("")}</row>`);
      return n;
    }
    function save(index,freeze,hasCharts=false) {
      const cols=widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`);
      const file="sheet"+index+".xml";
      const refs=links.map(l=>["hyperlink",l.url]);
      if (hasCharts) refs.push(["drawing","../drawings/drawing1.xml"]);
      if (refs.length) relationships("xl/worksheets/_rels/"+file+".rels",refs);
      write("xl/worksheets/"+file,`<worksheet xmlns="${ss}" xmlns:r="${rel}">
        <sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="${freeze}" topLeftCell="A${freeze+1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
        <sheetFormatPr defaultRowHeight="15"/><cols>${cols.join("")}</cols><sheetData>${rows.join("")}</sheetData>
        <mergeCells count="${merges.length}">${merges.join("")}</mergeCells>
        ${links.length?`<hyperlinks>${links.map((l,i)=>`<hyperlink ref="${l.cell}" r:id="rId${i+1}"/>`).join("")}</hyperlinks>`:""}
        ${hasCharts?'<drawing r:id="rId1"/>':""}</worksheet>`,"spreadsheetml.worksheet");
    }
    return {add,save,links};
  }

  // Preserve numeric cells even when a column has too few observations for a chart.
  for (const row of grid) {
    row.forEach((item,i)=>{
      if (typeof item==="string") return;
      const pct=item.unit==="%";
      const places=item.text.normalize("NFKC").match(/\.(\d+)/)?.[1].length||0;
      const decimals=places?"."+"0".repeat(places):"";
      const refs=item.refs.map(n=>"["+n+"]").join(" ");
      const suffix=pct?`%" ${refs}"`:`"${item.unit} ${refs}"`;
      row[i]={number:pct?item.value/100:item.value,format:`#,##0${decimals}${suffix}`};
    });
  }
  const main=sheet(columns.map((_,i)=>i===0?28:Math.max(22,Math.ceil(75/(columns.length-1)))));
  main.add([title],1,true);
  main.add(["DayShirube   /   "+byline],2,true);
  if (summary) main.add([summary],3,true);
  const header=main.add(columns,4);
  const palette=["08796F","3568A3","B65924","72539C","A6385B","546571"];
  const color=c=>`<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
  const qualified="'"+names[0].replace(/'/g,"''")+"'!";
  const range=i=>qualified+"$"+col(i)+"$"+(header+1)+":$"+col(i)+"$"+(header+grid.length);
  function reference(kind,formula,values,format="General") {
    const points=values.map((v,i)=>`<c:pt idx="${i}"><c:v>${xml(v)}</c:v></c:pt>`);
    return `<c:${kind}Ref><c:f>${xml(formula)}</c:f><c:${kind}Cache>${kind==="num"?`<c:formatCode>${xml(format)}</c:formatCode>`:""}<c:ptCount val="${values.length}"/>${points.join("")}</c:${kind}Cache></c:${kind}Ref>`;
  }
  function chartXml(chart) {
    const pie=chart.type==="pie", line=chart.type==="line";
    const element=chart.type+"Chart", pct=chart.unit==="%";
    const fmt=pct?"0%":"General";
    const categories=reference("str",range(0),chart.items.map(i=>i.name));
    const series=chart.series||[chart];
    const body=series.map((s,k)=>{
      const column=columns.indexOf(s.title,1);
      const values=grid.map(row=>row[column].number);
      const fill=color(palette[k]);
      const marker=["circle","square","triangle","diamond","star"][k];
      const shape=line?`<c:spPr><a:ln w="28575">${fill}<a:prstDash val="${["solid","dash","dot","dashDot","lgDash"][k]}"/></a:ln></c:spPr>
        <c:marker><c:symbol val="${marker}"/><c:size val="6"/><c:spPr>${fill}<a:ln>${fill}</a:ln></c:spPr></c:marker>`:
        pie?values.map((_,i)=>`<c:dPt><c:idx val="${i}"/><c:spPr>${color(palette[i])}</c:spPr></c:dPt>`).join(""):
        `<c:spPr>${fill}</c:spPr>`;
      return `<c:ser><c:idx val="${k}"/><c:order val="${k}"/>
        <c:tx>${reference("str",qualified+"$"+col(column)+"$"+header,[s.title])}</c:tx>${shape}
        <c:cat>${categories}</c:cat><c:val>${reference("num",range(column),values,fmt)}</c:val>
        ${line?'<c:smooth val="0"/>':""}</c:ser>`;
    }).join("");
    const axisFont=embedded?`<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400">${color("18374B")}</a:defRPr></a:pPr></a:p></c:txPr>`:"";
    const axes=pie?"":`<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="${line?"minMax":"maxMin"}"/></c:scaling>
      <c:delete val="0"/><c:axPos val="${line?"b":"l"}"/><c:tickLblPos val="nextTo"/>${axisFont}<c:crossAx val="2"/></c:catAx>
      <c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling>
      <c:delete val="0"/><c:axPos val="${line?"l":"b"}"/><c:majorGridlines/><c:numFmt formatCode="${fmt}" sourceLinked="0"/>
      <c:tickLblPos val="nextTo"/>${axisFont}<c:crossAx val="1"/><c:crosses val="${line?"autoZero":"max"}"/></c:valAx>`;
    const options=pie?'<c:varyColors val="1"/>':line?'<c:grouping val="standard"/>':'<c:barDir val="bar"/><c:grouping val="clustered"/>';
    const labels=pie?`<c:dLbls><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${embedded?1800:1200}" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:defRPr></a:pPr></a:p></c:txPr><c:dLblPos val="ctr"/><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showPercent val="1"/></c:dLbls>`:
      '<c:axId val="1"/><c:axId val="2"/>';
    const uneven=line && chart.items.slice(1).some((item,i)=>
      item.time-chart.items[i].time!==chart.items[1].time-chart.items[0].time);
    const caption=(chart.series?chart.title:chart.title+" ("+chart.unit+")")+
      (uneven?"  ·  "+tr("横軸は観測順に等間隔"):"");
    const chartTitle=embedded?'<c:autoTitleDeleted val="1"/>':`<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1300" b="1">${color("18374B")}</a:rPr><a:t>${xml(caption)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
    return `<c:chartSpace xmlns:c="${drawing}/chart" xmlns:a="${drawing}/main"><c:chart>
      ${chartTitle}
      <c:plotArea><c:layout/><c:${element}>${options}${body}${labels}</c:${element}>${axes}</c:plotArea>
      ${pie||chart.series?`<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${axisFont}</c:legend>`:""}
      <c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>
      ${embedded?`<c:externalData xmlns:r="${rel}" r:id="rId1"><c:autoUpdate val="0"/></c:externalData>`:""}</c:chartSpace>`;
  }

  if (!embedded && charts.length) {
    const anchors=charts.map((chart,i)=>{
      const id=i+1;
      write("xl/charts/chart"+id+".xml",chartXml(chart),"drawingml.chart");
      const row=header+grid.length+1+i*17;
      return `<xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
        <xdr:to><xdr:col>${Math.min(columns.length,6)}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row+16}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>
        <xdr:graphicFrame macro=""><xdr:nvGraphicFramePr>
        <xdr:cNvPr id="${id}" name="Chart ${id}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>
        <xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>
        <a:graphic><a:graphicData uri="${drawing}/chart"><c:chart xmlns:c="${drawing}/chart" r:id="rId${id}"/></a:graphicData></a:graphic>
        </xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
    });
    write("xl/drawings/drawing1.xml",`<xdr:wsDr xmlns:xdr="${drawing}/spreadsheetDrawing" xmlns:a="${drawing}/main" xmlns:r="${rel}">${anchors.join("")}</xdr:wsDr>`,"drawing");
    relationships("xl/drawings/_rels/drawing1.xml.rels",charts.map((_,i)=>["chart","../charts/chart"+(i+1)+".xml"]));
  }
  for (const row of grid) main.add(row);
  if (embedded) main.add([tr("出典")+"  "+sources.map(s=>"["+s.n+"] "+s.title).join("  /  ")],2,true);
  main.save(1,header,!embedded && charts.length>0);
  const evidence=sheet([25,62,30]);
  evidence.add([tr("根拠")+"   /   "+title],1,true);
  evidence.add([tr("対象"),tr("要点"),tr("出典")],4);
  for (const f of facts) evidence.add([f.subject,f.text,"["+f.source.n+"]"]);
  if (questions.length) {
    evidence.add([tr("次に確認すること")],4,true);
    for (const q of questions) evidence.add([q],0,true);
  }
  evidence.add([tr("出典"),tr("資料名"),tr("資料の日付")],4);
  for (const s of sources) {
    evidence.add(["["+s.n+"]",s.title,s.date]);
    const n=evidence.add([s.url],5,true);
    evidence.links.push({cell:"A"+n,url:s.url});
  }
  evidence.save(2,2);
  writeStyles();
  const blob=await finish("spreadsheetml.sheet");
  return embedded?{blob,plots:charts.map(chartXml)}:blob;
}
