// Run against python3 tests/code-viewer-server.py --browser-pack.
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');
(async()=>{
  const browser = await launch();
  try {
    const p=await browser.newPage({viewport:{width:1280,height:800}});
    p.setDefaultTimeout(30000);
    const errors=[];
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    await p.route('**/api/web?*', r=>r.fulfill({json:r.request().url().includes('?q=') ?
      {results:[{url:'https://example.org/a',title:'Sample'}]} :
      {frame_ok:false,html:'<title>Sample</title><article>Sample page</article>'}}));
    const open=async()=>{
      await p.goto((process.argv[4] || 'http://127.0.0.1:8976')+'/#/browser');
      await p.waitForSelector('.wb-query');
      await p.evaluate(()=>{ if(!TASKS.length) TASKS.push({id:'TEST-1',title:'Demo',project:{name:'Test'}}); });
    };
    const click=a=>p.locator('.wb [data-wb="'+a+'"]').first().click();
    const search=async q=>{await p.fill('.wb-query',q);await p.press('.wb-query','Enter')};
    await open();
    let webCalls=0;
    p.on("request",r=>{ if(new URL(r.url()).pathname==="/api/web") webCalls++; });
    await p.route("**/api/search?*",r=>r.fulfill({json:{groups:[{key:"memo",hits:[{id:"note",title:"Example note"}]}]}}));
    await click("local");
    await search("Example");
    await p.waitForSelector(".wb-local-results .sa-row");
    assert.equal(webCalls,0);
    await click("web");
    assert.equal(await p.inputValue(".wb-query"),"Example");
    await search("TEST-1");
    await p.waitForSelector(".wb-local-results .sa-row");
    assert.equal(webCalls,0);
    await click("web");
    await click("search-web");
    await p.waitForSelector(".wb .chp-result a");
    assert.equal(webCalls,1);
    await click("close");
    await search('research');
    await p.click('.wb .chp-result a');
    await p.waitForSelector('.wb .chp-reader');
    await click('add'); await search('https://example.org/b');
    await p.waitForSelector('.wb .chp-reader');
    await click('panel'); await click('メモ');
    await p.fill('.wb-side textarea','Before selecting');
    await p.selectOption('.wb-side select',{index:1});
    assert.equal(await p.inputValue('.wb-side textarea'),'Before selecting');
    await p.check('.wb-side input[type=checkbox] >> nth=0');
    await p.fill('.wb-side textarea','Next step');
    if(process.env.WB_SHOT) await p.screenshot({path:process.env.WB_SHOT});
    await click('save');
    await p.reload(); await open(); await click('resume');
    await p.waitForSelector('.wb .chp-reader');
    assert.equal(await p.inputValue('.wb-side textarea'),'Next step');
    assert.equal(await p.locator('.wb-side input:checked').count(),2);
    await click('AI'); await p.click('.wb-more summary'); await click('compare');
    await p.waitForFunction(()=>document.querySelector('.chat-input')?.value.includes('example.org/b'));
    await p.addInitScript(()=>{
      window.posts=[];
      window.webkit={messageHandlers:{dsWeb:{postMessage:m=>window.posts.push(m)}}};
    });
    await p.goto((process.argv[4] || 'http://127.0.0.1:8976')+'/#/browser');
    await p.reload();
    await search('test');
    await p.waitForFunction(()=>window.posts.some(m=>m.op==='show' && m.url.includes('google.com/search')));
    await p.evaluate(()=>DayShirubeHost.webEvent({id:document.querySelector('.wb [data-wid]').dataset.wid,url:'https://example.org/d',title:'Native',canBack:true}));
    assert.equal(await p.inputValue('.wb [data-web-addr] input'),'https://example.org/d');
    await click('panel');
    await p.waitForFunction(()=>window.posts.filter(m=>m.op==='show').at(-1).rect.w < document.querySelector('.wb').offsetWidth-200);
    await click('settings'); await click('toggle');
    assert.equal(await p.locator('.wb-side:visible').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
