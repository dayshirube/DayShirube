// Run against the browser pack fixture. Never start a real provider.
const launch=require('./browser-launch.cjs');
const assert=require('node:assert/strict');
(async()=>{
  const browser=await launch();
  try {
    const p=await browser.newPage({viewport:{width:1280,height:880}});
    p.setDefaultTimeout(10000);
    const errors=[],starts=[];
    p.on('pageerror',e=>errors.push(e.message));
    const topic='会議ツールの料金と録画条件を比較';
    const report={summary:'少人数では基本プラン、録画の共有が必要ならチームプランが候補です。',
      findings:[
        {title:'基本プランの利用条件',url:'https://example.org/base',fact:'基本プランでは月に5回まで会議を開けます。',date:'2026-11-01'},
        {title:'チームプランの録画機能',url:'https://example.com/team',fact:'チームプランには録画の共有機能が含まれます。',date:''}],
      questions:['録画データは何日間保存できますか？']};
    let ready=false, stops=0;
    await p.route('**/api/browser-research',r=>{
      const b=r.request().postDataJSON();
      if(b.action==='start') {
        starts.push(b);
        if(starts.length===3) return r.fulfill({status:400,json:{error:'Test limit'}});
        ready=false;
      }
      if(b.action==='stop'){stops++;return r.fulfill({json:{state:'stopped',message:'Test stop'}})}
      return r.fulfill({json:{id:'job'+starts.length,state:ready?'done':'running',searches:1,report:ready?report:null}});
    });
    await p.route('**/api/web?*',r=>r.fulfill({json:{frame_ok:false,html:'<article>Example</article>'}}));
    await p.route('**/api/browser-icon?*',r=>r.fulfill({json:{icon:''}}));
    await p.route('**/api/web-library',r=>r.fulfill({json:{bookmarks:[],history:[]}}));
    const el=a=>p.locator('[data-investigate="'+a+'"]').first();
    const click=a=>el(a).click();
    const dlg=p.locator('dialog.wb-investigate');
    const go=()=>dlg.locator('[type=submit]').click();
    await p.goto((process.argv[4]||'http://127.0.0.1:8976')+'/#/browser');
    await p.fill('.wb-query',topic);
    await click('show');
    assert.equal(await dlg.locator('textarea').inputValue(),topic);
    await dlg.locator('select[name=focus]').selectOption('compare');
    assert.equal(starts.length,0);
    await go();
    await el('stop').waitFor();
    assert.deepEqual(starts,[{topic,focus:'compare',agent:'codex',action:'start'}]);
    await click('close');
    await p.reload();
    ready=true;
    await click('show');
    await el('source').waitFor();
    assert.equal(starts.length,1);
    assert.equal(await dlg.locator('[data-investigate=source]').count(),2);
    if(process.env.WB_AUTO){
      await p.mouse.move(600,150);
      await dlg.screenshot({path:process.env.WB_AUTO+'.png'});
      await p.setViewportSize({width:390,height:844});
      assert(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
      await dlg.screenshot({path:process.env.WB_AUTO+'-small.png'});
      await p.setViewportSize({width:1280,height:880});
    }
    await click('source');
    await p.waitForSelector('.wb-page .chp-reader');
    assert.equal(await p.inputValue('.wb-page [data-web-addr] input'),report.findings[0].url);
    await p.click('[data-wb=add]');
    await click('show'); await click('memo');
    assert((await p.inputValue('.wb-side textarea')).includes(report.findings[1].url));
    await p.click('[data-wb=AI]');
    await p.click('.wb-more summary');
    await p.click('.wb-side [data-investigate=show]');
    await click('follow');
    assert((await dlg.locator('textarea').inputValue()).includes(report.questions[0]));
    assert.equal(starts.length,1);
    await go(); await click('stop');
    await dlg.locator('[role=alert]').waitFor();
    assert.equal(stops,1);
    await go();
    await dlg.getByText('Test limit').waitFor();
    await dlg.locator('summary').click(); await click('history');
    await el('source').waitFor();
    await dlg.locator('summary').click(); await click('remove');
    await p.click('dialog.ask-ok button[value=ok]');
    await el('source').waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    console.log('PASS: explicit start, reload, report, sources, notes, follow-up, stop and history');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
