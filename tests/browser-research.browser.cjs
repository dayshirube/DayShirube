// Run against the browser-pack fixture with --chat-agents. No live AI calls.
const assert=require('node:assert/strict');
const launch=require('./browser-launch.cjs');
(async()=>{
  const browser=await launch();
  try {
    const p=await browser.newPage({viewport:{width:1320,height:1030}});
    const errors=[], sent=[];
    p.setDefaultTimeout(9500);
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    const base=process.argv[4]||'http://127.0.0.1:8976';
    const click=a=>p.locator('.wb [data-wb="'+a+'"]').first().click();
    const seed=()=>p.evaluate(()=>{
      const t={id:'DEMO-8',project:{name:'Demo',id:'DEMO',links:[],color:'#20858b'},status:'doing',kids:[],title:'プランの条件を比較する',
        links:[{title:'基本プラン',url:'https://example.org/base'},{title:'チームプラン',url:'https://example.org/team'},
          {title:'要件メモ',url:'file:///demo/brief.md'}]};
      BY_ID[t.id]=t;TASKS.push(t);
    });
    await p.route('**/api/chat/send*',r=>{sent.push(1);return r.abort()});
    await p.route('**/api/browser-icon?*',r=>r.fulfill({json:{icon:''}}));
    await p.route('**/api/web-library',r=>r.fulfill({json:{history:[],bookmarks:[{url:'https://example.org/base',title:'基本プラン'}]}}));
    await p.route('**/api/search?*',r=>r.fulfill({json:{groups:[{key:'memo',hits:[{id:'memo',title:'打ち合わせの記録'}]}]}}));
    await p.route('**/api/web?*',r=>{
      const path=new URL(new URL(r.request().url()).searchParams.get('url')).pathname;
      const name=path==='/team'?'チームプラン':'基本プラン';
      return r.fulfill({json:{frame_ok:false,html:'<title>'+name+'</title><article><h2>利用条件</h2><p>月ごとに契約できます。</p><p>お試し期間は14日間です。</p><h2>対象人数</h2><p>'+(path==='/team'?'最大10人':'1人')+'</p><script>ignored</script><p hidden>invisible</p></article>'}});
    });
    await p.goto(base+'/#/today');
    await p.waitForFunction(()=>typeof VIEWS!=='undefined' && !!VIEWS.browser?.workButton);
    await seed();
    await p.evaluate(()=>openTask('DEMO-8'));
    await p.click('[data-browser-work="DEMO-8"]');
    await p.waitForSelector('.wb-page .chp-reader');
    assert.equal(await p.locator('.wb-tab').count(),2);
    await p.click('.wb-hits [data-wb=ref]');
    await p.waitForSelector('.wb-set [data-sa-memo]');
    await click('メモ');
    await p.fill('.wb-side textarea','月ごとの契約が可能\n年払いの割引はある？\n次は更新条件を確認');
    assert.equal(await p.locator('.wb-outline ul').first().locator('li').count(),2);
    await click('save');
    await p.waitForFunction(()=>!!JSON.parse(localStorage.getItem('browser.tasks.v1:'+D.root)||'{}')['DEMO-8']);
    assert(await p.evaluate(()=>VIEWS.browser.workButton(BY_ID["DEMO-8"],true).includes("DEMO-8")));
    await p.reload(); await p.waitForSelector('.wb-query');
    await seed();
    assert.match(await p.locator('.wb-job [data-value=DEMO-8]').first().innerText(),/年払い/);
    await click('resume');
    await p.waitForSelector('.wb-page .chp-reader');
    assert.equal(await p.locator('.wb-set .sa-row').count(),2);
    assert.equal(await p.locator('.wb-side input:checked').count(),2);
    if(process.env.WB_RESEARCH) {
      await p.mouse.move(700,380);
      await p.locator('.wb').screenshot({path:process.env.WB_RESEARCH+'.png'});
      await p.setViewportSize({width:390,height:844});
      await p.locator('.wb').screenshot({path:process.env.WB_RESEARCH+'-small.png'});
      await p.setViewportSize({width:1320,height:1030});
    }
    await click('AI');
    if(process.env.WB_RESEARCH) await p.locator('.wb').screenshot({path:process.env.WB_RESEARCH+'-ai.png'});
    await p.waitForFunction(()=>[...WEBS.values()].every(w=>w.read?.html));
    await p.click('.wb-more summary');
    await click('compare');
    await p.waitForFunction(()=>document.querySelector('.chat-input')?.value.includes('example.org/team'));
    const draft=await p.inputValue('.chat-input');
    for(const s of ['最大10人','1人','example.org/base','年払い']) assert(draft.includes(s),s);
    for(const s of ['invisible','ignored','brief.md']) assert(!draft.includes(s),s);
    // Exercise the Mac host protocol without opening a real site or sending a prompt.
    await p.addInitScript(()=>{
      window.requests=[];window.drafts=[];
      window.webkit={messageHandlers:{dsWeb:{postMessage:m=>{
        window.requests.push(m);
        if (m.op!=="extract") return;
        const url=WEBS.get(m.id).url;
        const payload={url:window.mismatch?"https://example.org/other":url,text:"Native "+new URL(url).pathname};
        setTimeout(()=>DayShirubeHost.webExtract(payload,m.mode),5);
      }}}};
    });
    await p.goto(base+'/#/browser'); await p.reload();
    await p.waitForSelector('.wb-query'); await seed();
    await p.evaluate(()=>{chatOpenDraft=async draft=>window.drafts.push(draft)});
    await click('resume'); await click('AI');
    await p.waitForFunction(()=>window.requests.some(m=>m.op==="browserLoad"));
    await p.click(".wb-more summary");
    for (const action of ['report','analyze','organize','summary','urls']) {
      const count=await p.evaluate(()=>window.drafts.length);
      await click(action);
      await p.waitForFunction(n=>window.drafts.length===n+1,count);
      const text=await p.evaluate(()=>window.drafts.at(-1));
      assert.equal(text.includes('Native /base'),action!=='urls');
      assert.equal(text.includes('Native /team'),action!=='urls');
      assert(text.includes('example.org/team'));
    }
    await p.uncheck('.wb-targets input >> nth=0');
    await click('summary');
    await p.waitForFunction(()=>window.drafts.length===6);
    assert(!(await p.evaluate(()=>window.drafts.at(-1))).includes('example.org/base'));
    await p.evaluate(()=>window.mismatch=true);
    await click('analyze');
    await p.click('dialog[open] button[value=cancel]');
    assert.equal(await p.evaluate(()=>window.drafts.length),6);
    assert.deepEqual(sent,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS: task to work set, source selection, notes, resume and multi-page chat draft');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
