// Standalone fixture. Pass an optional screenshot directory after the browser arguments.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require(process.argv[2]);

(async()=>{
  const browser=await chromium.launch(process.argv[3]==='-'?{}:{executablePath:process.argv[3]});
  try {
    const page=await browser.newPage({colorScheme:'light'});
    const issues=[];
    page.on('pageerror',error=>issues.push(error.message));
    page.setDefaultTimeout(10000);
    const url=pathToFileURL(path.resolve(__dirname,'../docs/competitor-watch.html')).href;
    const shot=async label=>{
      if (process.argv[4]) await page.screenshot({path:path.join(process.argv[4],label+'.png'),fullPage:true});
    };
    const open=async (route,id=route)=>{
      await page.goto(url+'#'+route);
      const target=id==='finance'?'#finance .fin-switch a[aria-current][href="#'+route+'"]':'#'+id;
      await page.waitForSelector(target+':visible');
    };
    const fit=async()=>{
      const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('body, header, main, .card, #mgPlans, #external'))
        .filter(e=>e.clientWidth && e.scrollWidth>e.clientWidth+1).map(e=>[e.id||e.className,e.scrollWidth-e.clientWidth]));
      assert.deepEqual(overflow,[],page.url()+' '+page.viewportSize().width+' '+JSON.stringify(overflow));
    };
    await page.goto(url);
    await page.waitForSelector('#overview:visible');
    for (const width of [1320,1024,861,860,768,761,760,691,690,480,390,360,320]) {
      await page.setViewportSize({width,height:860});
      await open('business');
      await fit();
      await open('overview');
      await fit();
      if ([1320,390].includes(width)) await shot('overview-'+width);
      await open('finance');
      await fit();
      if ([1320,390].includes(width)) await shot('finance-'+width);
      await open('breakeven','finance');
      await fit();
      if ([1320,390].includes(width)) await shot('breakeven-'+width);
      await open('cashflow','finance');
      await fit();
      if ([1320,390].includes(width)) await shot('cashflow-'+width);
      await open('execution');
      await fit();
      await open('comparison');
      await fit();
    }
    for (const scheme of ['dark','light']) {
      await page.emulateMedia({colorScheme:scheme});
      for (const width of [390,1320]) {
        await page.setViewportSize({width,height:880});
        for (const route of ['overview','finance','breakeven','cashflow','comparison','timeline','strategy','strategy-yui','market','swot','impact','impact-compare','impact-scenarios','impact-risk','impact-scatter','impact-monte-carlo','impact-cdf','execution']) {
          await open(route,['breakeven','cashflow'].includes(route)?'finance':route.split('-')[0]);
          await fit();
          assert.equal(await page.locator('header nav [aria-current]').count(),1);
          if (scheme==='dark' && width===1320 && ['overview','finance','breakeven','cashflow','impact-cdf'].includes(route)) await shot('dark-'+route);
        }
      }
    }
    await open('finance');
    assert.match(await page.innerText('.fin-bridge'),/65,760/);
    await page.click('[data-fin-month="0"]');
    assert.match(await page.innerText('.fin-caption'),/741,488/);
    await page.click('#finPeriod .ds-pick-btn');
    await page.click('#finPeriod [data-v="5"]');
    assert.match(await page.innerText('.fin-caption'),/852,000/);
    await page.click('#finHelp');
    await page.click('#close');
    await page.click('.fin-switch a[href="#breakeven"]');
    await page.waitForSelector('#beCount');
    const summary=()=>page.innerText('#beSummary');
    assert.match(await summary(),/499,200円/);
    assert.match(await summary(),/22.0%/);
    await page.click('#beMin');
    assert.match(await page.innerText('#beResult'),/収支均衡/);
    await page.click('[data-drop="30"]');
    assert.match(await page.innerText('#beResult'),/40,000円/);
    await shot('breakeven-loss');
    await page.fill('#beCount','0');
    assert.doesNotMatch(await summary(),/NaN|Infinity/);
    await page.click('#beEdit');
    await page.fill('.ds-modal [name=variable]','640000');
    await page.click('.ds-modal [data-r="1"]');
    await page.waitForSelector('#beMin:disabled');
    assert.match(await page.innerText('#beChart'),/回収できません/);
    await page.click('#beReset');
    await page.click('[data-fin-month="0"]');
    assert.match(await page.innerText('#beResult'),/2,000円/);
    await page.click('#finPeriod .ds-pick-btn');
    await page.click('#finPeriod [data-v="5"]');
    assert.match(await summary(),/22.0%/);
    await page.click('#finHelp');
    await page.waitForSelector('dialog[open]');
    await page.click('#close');
    await page.click('.fin-switch a[href="#cashflow"]');
    await page.waitForSelector('#finEdit');
    assert.equal(await page.locator('.fin-record').count(),13);
    const original=await page.innerText('.fin-tiles');
    await page.click('#finEdit');
    await page.fill('[name=deferred]','101');
    await page.click('.ds-modal [data-r="1"]');
    await page.waitForSelector('.ds-error:visible');
    await page.fill('[name=deferred]','100');
    await page.fill('[name=investment]','1000000');
    await page.click('.ds-modal [data-r="1"]');
    await page.waitForSelector('.ds-modal',{state:'hidden'});
    assert.match(await page.innerText('.fin-options'),/12月末に初めて資金が不足/);
    await page.click('#finReset');
    assert.equal(await page.innerText('.fin-tiles'),original);
    await page.click('#finStrategy .ds-pick-btn');
    await page.click('#finStrategy [data-v="1"]');
    await page.click('.fin-controls a');
    await page.waitForSelector('#impact:visible');
    assert.match(await page.innerText('#models [aria-pressed=true]'),/連携先の追加/);
    await page.click('#duration .ds-pick-btn');
    await page.click('#duration [data-v="3"]');
    await page.click('#singleImpact a[href="#cashflow"]');
    await page.waitForSelector('#finance:visible');
    assert.equal(await page.locator('.fin-record').count(),4);
    await page.click('header a[href="#overview"]');
    await page.click('[data-kpi="2"]');
    await page.click('[data-month="2"]');
    assert.match(await page.innerText('.mg-readout'),/449人/);
    await page.click('.mg-event');
    await page.click('#close');
    await page.click('header a[href="#comparison"]');
    for (const name of ['timeline','strategy','market','comparison']) {
      await page.click('#external a[href="#'+name+'"]');
      await page.waitForSelector('#'+name+':visible');
    }
    await page.click('header a[href="#swot"]');
    await page.click('#proposals [data-index="2"]');
    await page.click('#recommendation a[href="#impact"]');
    await page.fill('#fields input[name=initial]','123456');
    await page.click('#singleImpact a[href="#execution"]');
    await page.waitForSelector('#execution:visible');
    assert.equal(await page.innerText('#mgPlans [aria-pressed=true]'),'30日間の体験');
    const planned=await page.textContent('.mg-big');
    await page.click('#mgStart');
    const confirm='.ds-modal [data-r="1"]';
    await page.click(confirm);
    await page.click('[data-review="0"]');
    await page.fill('[name=actual]','0');
    await page.fill('[name=note]','<b>test</b>');
    await page.click(confirm);
    assert.equal(await page.textContent('.mg-memo'),'<b>test</b>');
    assert.equal(await page.locator('.mg-memo b').count(),0);
    await page.click('header a[href="#impact"]');
    await page.fill('#fields input[name=initial]','0');
    await page.click('header a[href="#execution"]');
    await page.waitForSelector('#execution:visible');
    await page.click('[data-review="0"]');
    await page.click('.ds-modal [data-r=more]');
    await page.click('.ds-modal:last-of-type [data-r="1"]');
    await page.waitForSelector('.mg-memo',{state:'detached'});
    assert.equal(await page.textContent('.mg-big'),planned);
    await page.click('#mgPlans [data-v="0"]');
    await page.click('#mgStart');
    await page.click(confirm);
    await page.click('[data-review="0"]');
    await page.fill('[name=actual]','370000');
    await page.fill('[name=note]','初見の3人全員が自動調整の内容を説明できた。次は有料契約率を比較する。');
    await page.click(confirm);
    await page.waitForSelector('.mg-memo');
    assert.match(await page.textContent('.mg-big'),/10,000/);
    await shot('execution-1320');
    await page.setViewportSize({width:390,height:820});
    await fit();
    await shot('execution-390');
    await page.reload();
    await page.waitForSelector('#mgStart');
    await open('business');
    const edit=()=>page.click('#bizEdit');
    const submit=()=>page.click('.ds-modal [data-r="1"]');
    const fill=async values=>{
      await edit();
      for(const [key,value] of Object.entries(values)) await page.fill('.ds-modal [name='+key+']',String(value));
      await submit();
      await page.locator('.ds-modal').waitFor({state:'hidden'});
    };
    await page.click('#bizMonth [data-m="-1"]');
    await fill({sales:0,cash:450000,note:'<b>試験</b>'});
    assert.equal(await page.innerText('.biz-note'),'<b>試験</b>');
    assert.equal(await page.locator('#business strong').first().innerText(),'0円');
    assert.equal(await page.locator('#business strong').nth(1).innerText(),'—');
    await page.click('#bizMonth [data-m="1"]');
    await fill({sales:200000,variable:40000,fixed:80000,users:125,cash:510000});
    assert.deepEqual(await page.locator('#business strong').allInnerTexts(),['200,000円','80,000円','50%','510,000円']);
    assert.match(await page.innerText('#business'),/前月差　\+60,000円/);
    for (const width of [1320,390,320]) {
      await page.setViewportSize({width,height:820});
      await fit();
      await shot('business-'+width);
    }
    await page.click('#business a[href="#overview"]');
    await page.waitForSelector('#overview:visible');
    await open('business');
    await fill({fixed:180000});
    assert.equal(await page.locator('#business strong').nth(1).innerText(),'-20,000円');
    await page.reload();
    await page.waitForSelector('#bizEdit');
    assert.equal(await page.locator('[data-period]').count(),0);
    assert.deepEqual(issues,[]);
    console.log('PASS: layout, 19 routes, themes, plan selection, frozen forecast, review, deletion, reload');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
