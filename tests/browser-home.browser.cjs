// Use tests/code-viewer-server.py --browser-pack. All example data stays in the test context.
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');
(async()=>{
  const browser=await launch();
  try {
    const page=await browser.newPage({viewport:{width:1320,height:840},reducedMotion:'reduce'});
    page.setDefaultTimeout(15000);
    const errors=[], visits=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
    const lib={bookmarks:['Team Calendar','GitHub','Design','Documents','Mail','Analytics'].map((title,i)=>
      ({title,url:'https://'+['calendar','github','design','docs','mail','analytics'][i]+'.example.org/'})),
      history:[{title:'Sample history',url:'https://history.example.org/'}]};
    const icons=[];
    const mark='data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="12"/></svg>').toString('base64');
    await page.route('**/api/browser-icon?*',r=>{
      const host=new URL(r.request().url()).searchParams.get('host');
      icons.push(host);
      return r.fulfill({json:{icon:host==='github.example.org'||host==='history.example.org'?mark:
        host==='calendar.example.org'?'data:image/png;base64,YmFk':''}});
    });
    await page.route('**/api/web-library',r=>{
      const req=r.request();
      if(req.method()==='POST'){
        const b=req.postDataJSON();
        if(b.action==='bookmark') lib.bookmarks.unshift({url:b.url,title:b.title});
      }
      return r.fulfill({json:lib});
    });
    await page.route('**/api/web?*',r=>{visits.push(r.request().url());return r.fulfill({json:{frame_ok:false,html:'<article>Example</article>'}})});
    await page.goto((process.argv[4]||'http://127.0.0.1:8976')+'/#/browser');
    const action=a=>page.locator('.wb [data-wb="'+a+'"]').first();
    await action('go').waitFor();
    await page.evaluate(()=>{
      const tasks=[['DEMO-1','新サービスの料金を比較する'],['DEMO-2','次のリリースの変更点を確認'],['DEMO-3','紹介記事の下調べ']];
      for(const [id,title] of tasks) { BY_ID[id]={id,title,status:'doing',project:{name:'Demo'}}; TASKS.push(BY_ID[id]); }
      D.daily ||= {};
      D.daily[iso(TODAY)]={blocks:[{task:'DEMO-1',start:'10:00',title:'Research'},{task:'DEMO-2',start:'14:30',title:'Release'}]};
      const saved={};
      for(const [id,title] of tasks.filter(([id])=>id!=='DEMO-2')) saved[id]={title,at:id==='DEMO-1'?1:2,
        note:id==='DEMO-1'?'次は年間プランの条件を確認':'事例をもう一つ探す',pages:[{title:'Example',url:'https://example.org/'}]};
      localStorage.setItem('browser.tasks.v1:'+D.root,JSON.stringify(saved));
    });
    await action('add').click();
    assert.equal(await action('resume').getAttribute('data-value'),'DEMO-1');
    assert.equal(await page.locator('.wb-query').evaluate(x=>x===document.activeElement),true);
    await action('bookmark').click();
    await page.fill('.ds-modal input[name=url]','wiki.example.org');
    await page.fill('.ds-modal input[name=title]','Wiki');
    await page.click('.ds-modal [data-r="1"]');
    await page.locator('.wb-sites button',{hasText:'Wiki'}).waitFor();
    await action('pins').click();
    await page.check('.ds-modal [name=site2]');
    await page.click('.ds-modal [data-r="1"]');
    await page.waitForSelector('.wb-mark svg');
    assert.equal((await action('go').getAttribute('data-value')),'https://github.example.org/');
    await action('go').locator('.wb-site-icon').waitFor();
    assert.equal(await action('go').locator('.wb-letter').count(),0);
    assert.equal(await action('go').locator('svg').count(),1);
    assert.equal(await page.locator('.wb-sites .wb-letter').count(),6);
    assert.equal(icons.filter(host=>host==='github.example.org').length,1);
    assert(!icons.includes('history.example.org'));
    await page.mouse.move(0,0);
    await page.locator('#pkStart').evaluateAll(els=>els.forEach(el=>el.hidden=true));
    for(const width of [1320,850,390]){
      await page.setViewportSize({width,height:840});
      const home=page.locator('.wb-home');
      await page.waitForTimeout(250);
      assert.ok(await home.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'overflow '+width);
      await page.locator('.wb-job').last().scrollIntoViewIfNeeded();
      const visible = await page.locator('.wb-job button').last().evaluate(el=>{
        const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      });
      assert(visible,'last job covered at '+width);
      if(process.env.WB_SHOTS && width>980) await home.screenshot({path:process.env.WB_SHOTS+width+'.png'});
    }
    await page.setViewportSize({width:1320,height:840});
    await page.fill('.wb-query','Sample history');
    await page.press('.wb-query','ArrowDown');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.wlOpen),'https://history.example.org/');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.wb-suggest').isVisible(),false);
    assert.equal(visits.length,0);
    await action('start').click();
    assert.equal(await page.inputValue('.wb-side select'),'DEMO-2');
    await action('panel').click();
    await page.fill('.wb-query','Sample history');
    await page.press('.wb-query','ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.wb-page .chp-reader');
    await page.waitForSelector('.wb-tab.current .wb-site-icon');
    assert.equal(visits.length,1);
    await action('add').click();
    assert.equal(await action('go').getAttribute('data-value'),'https://github.example.org/');
    await action('bookmark').click();
    await page.click('.ds-modal .ds-pick-btn');
    await page.locator('.ds-pick-opt',{hasText:'Sample history'}).click();
    await page.click('.ds-modal [data-r="1"]');
    await page.locator('.wb-sites button',{hasText:'Sample history'}).waitFor();
    assert.equal(lib.bookmarks[0].url,'https://history.example.org/');
    assert.deepEqual(errors,[]);
    console.log('PASS');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
