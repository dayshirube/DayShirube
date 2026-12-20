// Run against the browser-pack fixture with the dedicated Chromium.
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');
(async()=>{
  const browser=await launch();
  try {
    const p=await browser.newPage({viewport:{width:1280,height:820}});
    p.setDefaultTimeout(8000);
    const errors=[],requests=[];
    p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    const lib={bookmarks:[{title:"Docs",url:"https://example.org/docs"}],history:[]};
    await p.route('**/api/web-library',r=>r.fulfill({json:lib}));
    await p.route('**/api/browser-icon?*',r=>r.fulfill({json:{icon:''}}));
    await p.route('**/api/web?*',r=>{
      const path=new URL(new URL(r.request().url()).searchParams.get("url")).pathname;
      requests.push(path);
      return r.fulfill({json:{frame_ok:path==="/frame",html:'<title>'+path+'</title><article>'+'<p>Long article</p>'.repeat(160)+'</article>'}});
    });
    await p.route('https://example.org/frame',r=>r.fulfill({contentType:'text/html',body:'<input id="draft">'}));
    const click=a=>p.locator('.wb [data-wb="'+a+'"]').first().click();
    const open=async path=>{
      await p.fill('.wb-query','https://example.org/'+path);
      await p.press('.wb-query','Enter');
    };
    const tabs=p.locator('.wb-tab'), reader=p.locator('.wb-page .chp-reader');
    await p.goto((process.argv[4]||'http://127.0.0.1:8976')+'/#/browser');
    await click('edit-folder');
    await p.fill('.ds-modal [name=folder]','Team');
    await p.check('.ds-modal [name=urls]');
    await p.click('.ds-modal [data-r="1"]');
    await click('folder');
    assert.equal(await p.locator('[data-wb=folder]').textContent(),'Team');
    await click('folder'); await click('visit');
    await reader.evaluate(x=>x.scrollTop=1600);
    await p.keyboard.press('Control+t');
    await open('frame');
    const input=()=>p.frameLocator('.wb-page iframe').locator('#draft');
    await input().fill('retained');
    await click('tab');
    assert.equal(await reader.evaluate(x=>x.scrollTop),1600);
    await tabs.first().dragTo(tabs.last());
    assert.equal(await tabs.first().getAttribute('title'),'/frame');
    await click('tab');
    assert.equal(await input().inputValue(),'retained');
    await p.keyboard.press('Control+w');
    assert.equal(await tabs.count(),1);
    await p.keyboard.press('Control+Shift+t');
    await input().waitFor();
    assert.equal(await tabs.count(),2);
    await click('add'); await open('private?access_token=sample');
    await reader.waitFor();
    const count=requests.length;
    await p.reload(); await p.waitForSelector('.wb-query');
    assert.equal(await p.locator('.wb-lazy').count(),2);
    assert.equal(requests.length,count);
    await p.locator('.wb-lazy',{hasText:'/docs'}).click();
    assert.equal(await reader.evaluate(x=>x.scrollTop),1600);
    await p.keyboard.press('Control+l');
    assert.equal(await p.locator('[data-web-addr] input:focus').count(),1);
    await click('settings'); await click('remember');
    await p.reload(); await p.waitForSelector('.wb-query');
    assert.equal(await tabs.count(),1);
    await click('folder'); await click('delete-folder');
    await p.click('dialog[open] button[value=ok],.ds-modal [data-r="1"]');
    await p.waitForSelector("[data-wb=folder]",{state:"detached"});
    await p.waitForSelector('[data-wb=visit]');
    assert.equal(await p.locator('[data-wb=folder]').count(),0);
    // Several bookmarks can share a host. Use the display name for the fallback.
    assert.equal(await p.locator('.wb-sites .wb-letter').first().innerText(),'D');
    for (let i=0;i<5;i++) await click('add');
    await p.setViewportSize({width:390,height:820});
    await p.waitForFunction(()=>{
      const query=document.querySelector('.wb-query');
      const current=document.querySelector('.wb-tab.current').getBoundingClientRect();
      const bar=document.querySelector('.wb-tabs').getBoundingClientRect();
      const add=document.querySelector('[data-wb=add]').getBoundingClientRect();
      return query.placeholder!==query.getAttribute('aria-label') &&
        current.left>=bar.left-1 && current.right<=add.left+1;
    });
    await p.setViewportSize({width:1280,height:820});
    await p.waitForFunction(()=>{
      const query=document.querySelector('.wb-query');
      return query.placeholder===query.getAttribute('aria-label');
    });
    // The decorative panorama should never capture clicks or obscure the search controls.
    for (const [width,theme] of [[1280,'light'],[850,'dark'],[390,'light'],[390,'dark']]) {
      await p.setViewportSize({width,height:720});
      await p.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await p.locator('.wb-query').scrollIntoViewIfNeeded();
      assert(await p.locator('.wb-home').evaluate(home=>{
        const scene=home.querySelector('.wb-scene'), bounds=scene.getBoundingClientRect();
        return scene.getAttribute('aria-hidden')==='true' && getComputedStyle(scene).pointerEvents==='none'
          && getComputedStyle(scene.querySelector('.wb-ridges')).stroke==='none'
          && [...home.querySelectorAll('.wb-scope button,.wb-form input,.wb-form button')].every(el=>{
            const r=el.getBoundingClientRect();
            return r.left>=bounds.left && r.right<=bounds.right && r.bottom<=bounds.bottom &&
              el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          });
      }),theme+' '+width);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: tabs, scroll, frame state, shortcuts, session, folders');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
