// 旅行パック導入済みの試験サーバーで、架空の2旅行に写真帳を作る。
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {join} = require('node:path');
const {readFile} = require('node:fs/promises');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const origin=process.argv[4];
  assert.ok(origin,'試験用URLを指定する');
  const browser=await launchChromium();
  try{
    const context=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    await page.addInitScript(()=>localStorage.setItem('focus-edit','on'));
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const headers={'X-Focus':'1'};
    const makeTrip=async title=>{
      const id=randomUUID();
      const response=await page.request.post(origin+'/api/travel-save',{headers,data:{expected:0,trip:{
        id,title,destination:'旅の記録',start:'2023-08-01',days:3,currency:'JPY',cover:'generic',collection:'past',
      }}});
      assert.equal(response.status(),200,await response.text());
      return id;
    };
    const a=await makeTrip('街歩きの写真帳'), b=await makeTrip('次に振り返る旅');
    const list=async owner=>(await page.request.get(origin+'/api/travel-album?trip='+owner,{headers})).json();
    const app=page.locator('.tr-app');
    const cards=app.locator('[data-al-open]');
    const lightbox=page.locator('.tr-al-viewer[open]');
    const dialog=page.locator('.tr-dialog[open]');
    const submit=()=>dialog.locator('button[type=submit]').click();
    const openPast=async id=>{
      await app.locator('[data-tr=collection][data-value=past]').click();
      await app.locator('[data-tr=past-trip][data-value="'+id+'"]').click();
      await app.locator('[data-album-trip="'+id+'"]').waitFor();
    };
    await page.goto(origin+'/#/travel-planner');
    await openPast(a);
    await app.getByText('旅の写真を残そう').waitFor();
    await app.locator('[data-al=add]').click();
    const asset=city=>join(__dirname,'../packs/travel-planner/assets',city+'.webp');
    await dialog.locator('[data-al-files]').setInputFiles([
      {name:'road.webp',mimeType:'image/webp',buffer:await readFile(asset('kyoto'))},
      {name:'empty.jpg',mimeType:'image/jpeg',buffer:Buffer.from('not an image')},
      {name:'view.webp',mimeType:'image/webp',buffer:await readFile(asset('lisbon'))},
    ]);
    await dialog.locator('[name=date]').fill('2023-08-01');
    await dialog.locator('[name=place]').fill('夏の旅先');
    await dialog.locator('[name=note]').fill('散歩の途中で撮った風景');
    await submit();
    await dialog.locator('[role=alert]').filter({hasText:'未保存 1枚'}).waitFor();
    assert.match(await dialog.locator('[data-al-progress]').textContent(),/2枚を保存/);
    await submit();
    await dialog.locator('[role=alert]').filter({hasText:'未保存 1枚'}).waitFor();
    await dialog.getByRole('button',{name:'キャンセル'}).click();
    await dialog.waitFor({state:'detached'});
    assert.equal(await cards.count(),2);
    const listed=await list(a);
    assert.equal(listed.photos.length,2);
    assert.ok(!JSON.stringify(listed).includes('base64'));
    await page.waitForFunction(()=>[...document.querySelectorAll('[data-al-thumb]')].every(x=>x.naturalWidth>0));
    await cards.first().click();
    await lightbox.locator('.tr-al-slide img').waitFor();
    assert.equal(await lightbox.locator('[data-al-number]').textContent(),'1 / 2');
    await lightbox.getByRole('button',{name:'次の写真'}).click();
    await lightbox.locator('.tr-al-slide img').waitFor();
    assert.equal(await lightbox.locator('[data-al-number]').textContent(),'2 / 2');
    await page.keyboard.press('ArrowLeft');
    await lightbox.locator('.tr-al-slide img').waitFor();
    await lightbox.getByText('1 / 2').waitFor();
    await lightbox.getByRole('button',{name:'写真を編集'}).click();
    await dialog.locator('[name=date]').fill('2023-08-02');
    await dialog.locator('[name=place]').fill('午後の路地');
    await dialog.locator('[name=note]').fill('木の家並みを歩いた。');
    await submit();
    await dialog.waitFor({state:'detached'});
    await lightbox.getByText('木の家並みを歩いた。').waitFor();
    await page.keyboard.press('Escape');
    await lightbox.waitFor({state:'detached'});
    assert.equal(await app.locator('.tr-al-day').count(),2);
    if(process.argv[5])await app.locator('.tr-album').screenshot({path:process.argv[5]});
    await page.setViewportSize({width:390,height:844});
    assert.ok(await app.locator('.tr-album').evaluate(x=>x.scrollWidth<=x.clientWidth+2));
    await page.reload();
    await app.locator('[data-album-trip="'+a+'"]').waitFor();
    await app.getByText('木の家並みを歩いた。').waitFor();
    await app.locator('[data-tr=home]').click();
    await openPast(b);
    await app.getByText('旅の写真を残そう').waitFor();
    assert.equal(await cards.count(),0);
    await app.locator('[data-tr=home]').click();
    await openPast(a);
    await app.getByText('木の家並みを歩いた。').click();
    await lightbox.locator('.tr-al-slide img').waitFor();
    await lightbox.getByRole('button',{name:'写真を編集'}).click();
    await dialog.locator('[data-remove]').click();
    assert.equal((await list(a)).photos.length,2,'確かめる前は消さない');
    await page.locator('dialog.ask-ok button[value="ok"]').click();   // DSUI.confirm（本体の画面では本体の確かめる）
    await dialog.waitFor({state:'detached'});
    await lightbox.getByText('1 / 1').waitFor();
    await lightbox.getByRole('button',{name:'写真を閉じる'}).click();
    assert.equal((await list(a)).photos.length,1);
    assert.equal((await list(b)).photos.length,0);
    assert.deepEqual(errors,[]);
    console.log('写真2枚と読めない1枚の部分保存・再試行、拡大・前後移動・編集・再読込・別の旅との分離・削除・390px幅を確認');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
