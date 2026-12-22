// Isolated browser-pack fixture only. All research records are fictional.
// Outside: a real port
const launch=require('./browser-launch.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
(async()=>{
  const browser=await launch();
  try {
    const p=await browser.newPage({viewport:{width:1280,height:1024}});
    p.setDefaultTimeout(7000);
    const errors=[],requests=[];
    p.on('pageerror',e=>errors.push(e.message));
    let failPdf=true;
    const pdfs=[];
    await p.route('**/api/browser-research',r=>{
      const data=r.request().postDataJSON();
      if(data.action!=='pdf'){requests.push(data.action);return r.abort()}
      if(failPdf){failPdf=false;return r.fulfill({status:400,json:{error:'PDF unavailable'}})}
      pdfs.push(data.blocks);
      // Opt in only on an isolated server configured with a test Chromium.
      if(process.env.WB_REPORT_PDF) return r.continue();
      return r.fulfill({json:{pdf:Buffer.from('%PDF-test').toString('base64')}});
    });
    await p.route('**/api/browser-icon?*',r=>r.fulfill({json:{icon:''}}));
    await p.route('**/api/web-library',r=>r.fulfill({json:{bookmarks:[],history:[]}}));
    await p.route('**/api/web?*',r=>r.fulfill({json:{frame_ok:false,html:'<article>Example</article>'}}));
    const record={id:'demo',topic:'チーム向け会議サービスの料金と録画条件',agent:'codex',focus:'compare',at:new Date(2026,11,20,10,15).getTime(),
      summary:'50人までの定例会なら青空会議が低価格です。100人で使う場合は若葉ミーティングが候補です。',
      findings:[
        {title:'青空会議｜料金プラン',url:'https://example.org/ao',date:'2026-11-01',fact:'青空会議の基本料金には録画の30日保存が含まれます。',subject:'青空会議',
          criteria:[{label:'月額料金',value:'1,200円'},{label:'参加上限',value:'50人'},{label:'録画の保存期間',value:'30日'}]},
        {title:'若葉ミーティング｜法人向けプラン',url:'https://example.org/green',date:'2026-10-05',fact:'若葉ミーティングは標準プランで100人まで参加できます。',subject:'若葉ミーティング',
          criteria:[{label:'月額料金',value:'1,800円'},{label:'参加上限',value:'100人'}]}],
      questions:['若葉ミーティングの録画保存期間と追加料金は？']};
    const legacy={...record,id:'old',findings:[
      {title:'資料 | 旧版',fact:'=1+2\n<script>|"X"',date:'',url:'https://example.org/old(1)'},
      {title:'unsafe',fact:'unsafe',url:'javascript:alert(1)'}]};
    const mixed={...record,id:'mixed',findings:[...record.findings,
      {...record.findings[0],url:'https://example.org/b',criteria:[{label:'参加上限',value:'60人'}]},
      {...record.findings[1],criteria:[],fact:'注意事項'}]};
    const el=a=>p.locator('[data-investigate="'+a+'"]').first();
    const click=a=>el(a).click();
    const dlg=p.locator('dialog.wb-investigate');
    const history=async i=>{await dlg.locator('summary').click();await dlg.locator('[data-investigate=history]').nth(i).click()};
    async function download(ext) {
      const [file]=await Promise.all([p.waitForEvent('download'),click('doc-file')]);
      assert(file.suggestedFilename().endsWith(ext));
      return fs.readFileSync(await file.path(),'utf8');
    }
    async function excel(name,types) {
      const [file]=await Promise.all([p.waitForEvent('download'),click('doc-excel')]);
      assert(file.suggestedFilename().endsWith('.xlsx'));
      const bytes=fs.readFileSync(await file.path());
      const result=await p.evaluate(async data=>{
        const zip=await (await officeScript('vendor/jszip.min.js')).loadAsync(data,{base64:true,checkCRC32:true});
        const docs={};
        for(const path of Object.keys(zip.files).filter(s=>/\.(xml|rels)$/.test(s))) {
          const doc=new DOMParser().parseFromString(await zip.file(path).async('string'),'application/xml');
          if(doc.querySelector('parsererror')) throw Error(path);
          docs[path]=doc;
        }
        const sheet=docs['xl/worksheets/sheet1.xml'];
        const nodes=(doc,tag)=>Array.from(doc.getElementsByTagNameNS('*',tag));
        const charts=Object.keys(docs).filter(s=>/^xl\/charts\/chart\d+.xml$/.test(s)).sort().map(path=>{
          const doc=docs[path];
          const type=nodes(doc,'plotArea')[0].children[1].localName;
          const series=nodes(doc,'val').map(val=>{
            const ref=nodes(val,'f')[0].textContent;
            const [,col,start,end]=ref.match(/!\$([A-Z]+)\$(\d+):\$\1\$(\d+)$/);
            const cells=Array.from({length:end-start+1},(_,i)=>sheet.querySelector('c[r="'+col+(Number(start)+i)+'"] v')?.textContent);
            const cache=nodes(val,'pt').map(pt=>pt.textContent);
            if(cells.join(',')!==cache.join(',')) throw Error('Cache mismatch '+ref);
            return cells.map(Number);
          });
          return {type,series};
        });
        return {charts,text:sheet.documentElement.textContent,links:nodes(docs['xl/worksheets/sheet2.xml'],'hyperlink').length,
          formulas:nodes(sheet,'f').length+nodes(docs['xl/worksheets/sheet2.xml'],'f').length};
      },bytes.toString('base64'));
      assert.equal(result.formulas,0);
      assert(result.links>0);
      assert.deepEqual(result.charts.map(c=>c.type),types);
      if(process.env.WB_REPORT_PDF) fs.writeFileSync(process.env.WB_REPORT_PDF+'/'+name+'.xlsx',bytes);
      return result;
    }
    async function powerpoint(name,expected) {
      const [file]=await Promise.all([p.waitForEvent('download',{timeout:15000}),click('doc-powerpoint')]);
      assert(file.suggestedFilename().endsWith('.pptx'));
      const bytes=fs.readFileSync(await file.path());
      const result=await p.evaluate(async data=>{
        const Zip=await officeScript('vendor/jszip.min.js');
        const zip=await Zip.loadAsync(data,{base64:true,checkCRC32:true});
        const nodes=(doc,name)=>Array.from(doc.getElementsByTagNameNS('*',name));
        const charts=[],urls=[],slides=[],tables=[];
        for(const file of Object.values(zip.files)) {
          if(!/\.(xml|rels)$/.test(file.name)) continue;
          const doc=new DOMParser().parseFromString(await file.async('string'),'application/xml');
          if(doc.querySelector('parsererror')) throw Error(file.name);
          if(file.name.startsWith('ppt/slides/slide')) slides.push(nodes(doc,'t').map(t=>t.textContent).join(''));
          for(const t of nodes(doc,'tbl')) {
            if(t.parentNode.getAttribute('uri')!=='http://schemas.openxmlformats.org/drawingml/2006/table') throw Error('Invalid PowerPoint table');
            tables.push(nodes(t,'t').map(v=>v.textContent).join(''));
          }
          for(const r of nodes(doc,'Relationship')) {
            if(r.getAttribute('TargetMode')==='External') urls.push(r.getAttribute('Target'));
          }
          if(!file.name.startsWith('ppt/charts/chart')) continue;
          if(!nodes(doc,'externalData').length) throw Error('Chart workbook missing');
          const book=file.name.replace('charts/chart','embeddings/data').replace('.xml','.xlsx');
          const xlsx=await Zip.loadAsync(await zip.file(book).async('uint8array'),{checkCRC32:true});
          const cells=new DOMParser().parseFromString(await xlsx.file('xl/worksheets/sheet1.xml').async('string'),'application/xml');
          const series=nodes(doc,'val').map(val=>{
            const [,col,start,end]=nodes(val,'f')[0].textContent.match(/!\$([A-Z]+)\$(\d+):\$\1\$(\d+)$/);
            const values=Array.from({length:end-start+1},(_,i)=>cells.querySelector('c[r="'+col+(Number(start)+i)+'"] v')?.textContent);
            if(values.join(',')!==nodes(val,'pt').map(pt=>pt.textContent).join(',')) throw Error('Broken chart data');
            return values.map(Number);
          });
          charts.push({type:nodes(doc,'plotArea')[0].children[1].localName,series});
        }
        return {charts,urls,slides,tables};
      },bytes.toString('base64'));
      assert.deepEqual(result.charts,expected.charts);
      assert.equal(result.urls.length,expected.links);
      assert(result.urls.every(u=>u.startsWith('https://example.org/')));
      assert(result.slides.length>=3);
      assert(result.tables.length>0);
      if(name==='multi') assert(result.tables[0].includes('216件 [1]'));
      if(name==='mixed') assert(result.tables.join('').includes('50人 [1] / 60人 [3]'));
      if(name==='legacy') assert(result.slides.join('').includes('<script>') && !result.slides.join('').includes('unsafe'));
      if(name==='long') assert(result.slides.join('').includes('終端5'));
      if(process.env.WB_REPORT_PDF) fs.writeFileSync(process.env.WB_REPORT_PDF+'/'+name+'.pptx',bytes);
      return result;
    }
    async function office(name,sample=record) {
      const types={table:['barChart','barChart'],report:['barChart','barChart'],legacy:[],long:[],
        line:['lineChart'],multi:['lineChart'],pie:['pieChart']};
      const x=await excel(name,types[name]);
      const deck=await powerpoint(name,x);
      assert.equal(deck.slides[0].includes(sample.summary),name!=='table');
      if(name==='multi') assert.deepEqual(x.charts[0].series,[[120,165,144,216],[150,138,170,156],[48,82,60,108]]);
      if(name==='pie') assert.deepEqual(x.charts[0].series,[[.5,.3,.2]]);
      if(name==='legacy') assert(x.text.includes('=1+2 <script>') && !x.text.includes('unsafe'));
      if(name==='table') assert(!x.text.includes(record.summary) && x.text.includes('未確認'));
      for(const [action,ext,magic] of [['word','.docx','PK'],['pdf','.pdf','%PDF-']]) {
        const [file]=await Promise.all([p.waitForEvent('download',{timeout:15000}),click('doc-'+action)]);
        assert(file.suggestedFilename().endsWith(ext));
        const bytes=fs.readFileSync(await file.path());
        assert.equal(bytes.subarray(0,magic.length).toString(),magic);
        if(action==='word') {
          const content=await p.evaluate(async data=>{
            const preview=await officeScript('vendor/docx-preview.min.js');
            const box=document.createElement('div');
            await preview.renderAsync(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer,box);
            return {text:box.textContent,table:!!box.querySelector('table'),links:box.querySelectorAll('a').length,
              bars:box.querySelectorAll('img').length};
          },bytes.toString('base64'));
          assert(content.table && content.links>0);
          if(name==='long') assert(content.text.includes('終端5') && !content.text.includes('未確認'));
          else if(sample===record) assert(content.text.includes('未確認'));
          assert.equal(content.text.includes(sample.summary),name!=='table');
          assert.equal(content.bars,name==='report'?4:sample!==record?1:0);
          assert.equal(content.text.includes('→'),name!=='table');
        }
        if(process.env.WB_REPORT_PDF) fs.writeFileSync(process.env.WB_REPORT_PDF+'/'+name+ext,bytes);
      }
      return pdfs.at(-1);
    }
    await p.goto(process.argv[4]+'/#/browser');
    await p.waitForSelector('.wb-query');
    const long={...record,id:'long',findings:Array.from({length:6},(_,i)=>({...record.findings[0],
      subject:'対象'+(i+1),fact:'長い説明文。'.repeat(80)+'終端'+i,
      criteria:Array.from({length:5},(_,j)=>({label:'条件'+j,value:'日本語の長い比較項目です。'.repeat(10)}))}))};
    const trend={...record,id:'trend',topic:'貸し会議室の月別予約件数（サンプル）',
      summary:'9月から12月にかけて予約は120件から216件に増加しました。11月に一度減少し、12月に最多となりました。',
      findings:[['2025年12月','216件'],['2025年9月','120件'],['2025年10月','165件'],['2025年11月','144件']]
        .map(([subject,value])=>({subject,criteria:[{label:'予約件数',value}],fact:subject+'の予約は'+value+'でした。',
          title:'月次予約集計（架空）',url:'https://example.org/monthly',date:'2026-01-10'})),
      questions:['12月の増加はどの予約経路によるものか？']};
    const pie={...record,id:'pie',topic:'貸し会議室の予約経路（サンプル）',
      summary:'公式サイト経由の予約が全体の半分を占め、予約サイトと電話の合計に並びました。',
      findings:[['公式サイト','50%'],['予約サイト','30%'],['電話','20%']]
        .map(([subject,value])=>({subject,criteria:[{label:'予約経路の構成比',value}],fact:subject+'からの予約は全体の'+value+'でした。',
          title:'予約経路別集計（架空）',url:'https://example.org/channels',date:'2026-01-10'})),
      questions:['経路別のキャンセル率に違いはあるか？']};
    const multi={...trend,id:'multi',topic:'貸し会議室の拠点別予約件数（サンプル）',
      summary:'中央は10月に駅前を抜き、12月には216件に達しました。港は11月から12月にかけて48件増えました。',
      findings:trend.findings.map((f,i)=>{
        const criteria=['中央','駅前','港'].map((label,j)=>({label,value:[[216,120,165,144],[156,150,138,170],[108,48,82,60]][j][i]+'件'}));
        return {...f,criteria,fact:f.subject+'は'+criteria.map(c=>c.label+c.value).join('、')+'でした。'};
      }),questions:['12月に中央と港の予約が増えた要因は何か？']};
    const five={...multi,id:'five',findings:multi.findings.map((f,i)=>({...f,criteria:[...f.criteria,
      {label:'北口',value:(60+i*30)+'件'},{label:'南口',value:'30件'}]}))};
    await p.evaluate(records=>localStorage.setItem('browser.reports.v1:'+D.root,JSON.stringify({records})),[record,legacy,mixed,long,trend,pie,multi,five]);
    await p.reload();
    await click('show');
    await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:t=>{window.copied=t}}}));
    await history(0);
    await click('view-table');
    const table=dlg.locator('table');
    assert.equal(await table.locator('tbody tr').count(),2);
    assert.equal(await table.locator('td').last().innerText(),'未確認');
    await click('doc-copy');
    assert.match(await p.evaluate(()=>window.copied),/対象\t月額料金\t参加上限\t録画の保存期間\t出典/);
    const csv=await download('.csv');
    assert(csv.startsWith('\uFEFF"対象"') && csv.includes('"1,200円 [1]"') && csv.includes('https://example.org/green'));
    await click('doc-pdf');
    await dlg.getByText('PDF unavailable').waitFor();
    await p.evaluate(async()=>{
      await officeScript('vendor/jszip.min.js');
      await officeScript('vendor/docx-preview.min.js');
    });
    const brief=await office('table');
    assert(!brief.some(b=>b.text===record.summary));
    assert.equal(brief.find(b=>b.kind==='table').rows[2][3],'未確認');
    await click('view-report');
    assert.equal(await dlg.locator('.wr-document header h3').textContent(),record.topic);
    assert.equal(await dlg.locator('.wr-lead p').textContent(),record.summary);
    assert.deepEqual(await dlg.locator('.wr-charts figcaption').allTextContents(),['月額料金','参加上限']);
    assert.equal(await dlg.locator('.wr-evidence button').count(),2);
    assert.equal(await dlg.locator('.wr-evidence p').first().textContent(),record.findings[0].fact);
    assert.deepEqual(await dlg.locator('.wr-document h4 span').allTextContents(),['01','02','03','04']);
    if(process.env.WB_DOC) {
      await p.setViewportSize({width:1280,height:1360});
      await p.mouse.move(30,30);
      await dlg.evaluate(d=>{d.scrollTop=0;document.activeElement.blur()});
      await dlg.screenshot({path:process.env.WB_DOC+'.png',animations:'disabled'});
      const paper=dlg.locator('.wr-document');
      await paper.screenshot({path:process.env.WB_DOC+'-paper.png',animations:'disabled'});
      const theme=await p.evaluate(()=>document.documentElement.getAttribute('data-theme'));
      await p.evaluate(()=>document.documentElement.dataset.theme='dark');
      await paper.screenshot({path:process.env.WB_DOC+'-dark.png',animations:'disabled'});
      await p.evaluate(t=>t===null?document.documentElement.removeAttribute('data-theme'):document.documentElement.dataset.theme=t,theme);
    }
    const full=await office('report');
    assert.equal(full.find(b=>b.role==='summary').text,record.summary);
    assert.deepEqual(full.filter(b=>b.kind==='heading').map(b=>b.number),['01','02','03','04']);
    assert.equal(full.filter(b=>b.kind==='source').length,2);
    assert.equal(full.filter(b=>b.kind==='evidence').length,2);
    assert.equal(full.find(b=>b.kind==='charts').charts[1].items[0].percent,50);
    await click('doc-copy');
    const md=await download('.md');
    assert.equal(await p.evaluate(()=>window.copied),md);
    for(const s of ['## 結論','## 根拠','## 次に確認すること','[出典：青空会議｜料金プラン](https://example.org/ao)','1,800円 [2]']) assert(md.includes(s),s);
    await p.setViewportSize({width:390,height:844});
    if(process.env.WB_DOC) await dlg.screenshot({path:process.env.WB_DOC+'-small.png',animations:'disabled'});
    assert(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    assert(await dlg.locator('.wr-scroll').evaluate(d=>d.scrollWidth>d.clientWidth));
    await p.setViewportSize({width:1280,height:1024});
    await p.route('**/api/memo',r=>r.fulfill({status:400,json:{error:'Save failed'}}),{times:1});
    await click('doc-memo');
    await dlg.getByText('Save failed').waitFor();
    const [response]=await Promise.all([p.waitForResponse('**/api/memo'),click('doc-memo')]);
    const id=(await response.json()).memo.id;
    const saved=await p.evaluate(id=>apiGet('/api/memo?id='+encodeURIComponent(id)),id);
    assert.equal(saved.text.trim(),md.trim());
    await dlg.getByText('メモ帳に保存しました').waitFor();
    await click('view-table');
    assert.equal(await el('doc-memo').innerText(),'メモ帳に保存');
    await click('view-report');
    assert.equal(await el('doc-memo').innerText(),'保存したメモを開く');
    await history(1); await click('view-table');
    assert((await dlg.innerText()).includes('出典別の整理'));
    assert.equal(await dlg.locator('script').count(),0);
    const old=await download('.csv');
    assert(old.includes("'=1+2 <script>|" + '""X""') && !old.includes('unsafe'));
    await click('view-report');
    const oldMd=await download('.md');
    assert(oldMd.includes('&lt;script&gt;\\|') && oldMd.includes('old%281%29') && !oldMd.includes('unsafe'));
    const previous=await office('legacy');
    assert(!JSON.stringify(previous).includes('unsafe'));
    assert(!previous.some(b=>b.kind==='charts'));
    assert.equal(previous.filter(b=>b.kind==='evidence').length,1);
    assert.equal(await dlg.locator('.wr-evidence script').count(),0);
    if(process.env.WB_REPORT_PDF) {
      await history(3); await click('view-report'); await office('long');
    }
    for(const [i,type,sample] of [[4,'line',trend],[5,'pie',pie]]) {
      await history(i); await click('view-report');
      const figure=dlg.locator('figure[data-chart="'+type+'"]');
      if (type==='line') assert.equal(await table.locator('tbody th').first().textContent(),'2025年9月');
      await figure.locator('img').evaluate(img=>img.decode());
      if(process.env.WB_DOC) await dlg.locator('.wr-pair').screenshot({path:process.env.WB_DOC+'-'+type+'.png',animations:'disabled'});
      const blocks=await office(type,sample);
      const plot=blocks.find(b=>b.kind==='charts').charts[0];
      assert.equal(plot.type,type);
      assert.equal(plot.items[0].name,type==='line'?'2025年9月':'公式サイト');
      await p.setViewportSize({width:390,height:844});
      assert(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
      await p.setViewportSize({width:1280,height:1024});
    }
    await history(6); await click('view-report');
    assert.equal(await dlg.locator('figure[data-chart=line]').count(),1);
    const lines=dlg.locator('.wr-lines');
    await lines.evaluate(img=>img.decode());
    assert.match(await lines.getAttribute('alt'),/2025年9月 中央 120件 .*駅前 150件 .*港 48件/);
    assert.deepEqual(await table.locator('tbody tr').first().locator('td').allTextContents(),['120件 [1]','150件 [1]','48件 [1]']);
    if(process.env.WB_DOC) await dlg.locator('.wr-charts').screenshot({path:process.env.WB_DOC+'-multi.png'});
    const block=(await office('multi',multi)).find(b=>b.kind==='charts');
    assert.equal(block.charts.length,1);
    assert.equal(block.charts[0].items[0].text,'中央 120件 [1] / 駅前 150件 [1] / 港 48件 [1]');
    assert.equal(block.charts[0].png, (await lines.getAttribute('src')).split(',')[1]);
    await history(7); await click('view-report');
    await lines.evaluate(img=>img.decode());
    assert.match(await lines.getAttribute('alt'),/北口 90件 .*南口 30件/);
    if(process.env.WB_DOC) await dlg.locator('.wr-charts').screenshot({path:process.env.WB_DOC+'-five.png'});
    await p.setViewportSize({width:390,height:844});
    assert(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    const fiveBook=await excel('five',['lineChart']);
    assert.equal(fiveBook.charts[0].series.length,5);
    await powerpoint('five',fiveBook);
    await p.setViewportSize({width:1280,height:1024});
    await history(2); await click('view-table');
    const mixedBook=await excel('mixed',['barChart']);
    assert(mixedBook.text.includes('50人 [1] / 60人 [3]'));
    await powerpoint('mixed',mixedBook);
    const mixedCsv=await download('.csv');
    assert(mixedCsv.includes('50人 [1] / 60人 [3]') && mixedCsv.includes('注意事項'));
    assert.equal(await dlg.locator('.wr-link').count(),3);
    await click('view-report');
    assert.deepEqual(await dlg.locator('.wr-charts figcaption').allTextContents(),['月額料金']);
    await dlg.locator('.wr-evidence button').nth(2).click();
    await p.waitForSelector('.wb-page .chp-reader');
    assert.equal(await p.inputValue('.wb-page [data-web-addr] input'),'https://example.org/b');
    await p.click('[data-wb=add]');
    await click('show'); await history(0); await click('view-report'); await click('doc-memo');
    await p.waitForFunction(id=>MEMO.cur?.id===id,id);
    assert.deepEqual(requests,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS: comparison, report, clipboard, CSV, Markdown, memo, narrow view, legacy results, conflicts, sources, no AI');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
