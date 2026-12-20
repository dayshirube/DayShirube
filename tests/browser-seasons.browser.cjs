// Exercise the mounted new tab with local time independent of the host's timezone.
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({viewport:{width:1280,height:720},timezoneId:'Asia/Tokyo',reducedMotion:'no-preference'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/web-library', r => r.fulfill({json:{bookmarks:[],history:[]}}));
    const local = stamp => new Date(stamp+'+09:00');
    await page.clock.install({time:local('2026-02-28T23:58:00')});
    await page.goto((process.argv[4] || 'http://127.0.0.1:8976')+'/#/browser');
    const scene = page.locator('.wb-scene');
    const query = page.locator('.wb-query');
    await scene.waitFor();
    await page.clock.pauseAt(local('2026-02-28T23:59:59'));
    async function check(season, period) {
      assert.deepEqual(await scene.evaluate(el=>[el.dataset.season,el.dataset.period]), [season,period]);
    }
    await check('winter','night');
    assert.equal(await scene.getAttribute('data-weather'),'snow');
    await query.fill('調査を続ける');
    await query.evaluate(el => el.setSelectionRange(2,4));
    await page.clock.fastForward(1000);
    await check('spring','night');
    let prev = 0;
    for (const [hour,before,after] of [[5,'night','morning'],[11,'morning','day'],[16,'day','evening'],[19,'evening','night']]) {
      await page.clock.fastForward((hour-prev)*3600000-1);
      await check('spring',before);
      await page.clock.fastForward(1);
      await check('spring',after);
      if (hour===16) assert.equal(await scene.getAttribute('data-weather'),'rain');
      if (hour===11) assert.equal(await scene.getAttribute('data-weather'),'clear');
      prev = hour;
    }
    assert.deepEqual(await query.evaluate(el=>[el===document.activeElement,el.value,el.selectionStart,el.selectionEnd]),
      [true,'調査を続ける',2,4]);

    const bow = scene.locator('.wb-rainbow');
    // This slot clears after a rainy morning. A focus refresh must not extend it.
    await page.clock.setSystemTime(local('2027-03-01T10:59:59'));
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    assert.equal(await scene.getAttribute('data-weather'),'rain');
    assert(!await bow.isVisible());
    await page.clock.fastForward(1000);
    assert.equal(await scene.getAttribute('data-weather'),'clear');
    assert(await bow.isVisible());
    await page.clock.fastForward(20*60000-1);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    assert(await bow.isVisible());
    await page.clock.fastForward(1);
    assert(!await bow.isVisible());
    assert.equal(await query.inputValue(),'調査を続ける');

    await page.clock.setSystemTime(local('2027-03-08T08:00:00'));
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    assert.equal(await scene.getAttribute('data-weather'),'fog');
    const settings = page.locator('[data-wb=settings]');
    await settings.click();
    const weather = page.locator('.wb-weather select');
    assert.equal(await weather.inputValue(),'auto');
    await weather.selectOption('clear');
    assert(!await bow.isVisible());
    await weather.selectOption('rain');
    await weather.selectOption('clear');
    assert(await bow.isVisible());
    assert.equal(await bow.evaluate(e=>getComputedStyle(e).animationName),'wb-rainbow-in');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await bow.evaluate(e=>getComputedStyle(e).animationName),'none');
    assert(await bow.isVisible());
    await page.emulateMedia({reducedMotion:'no-preference'});
    await weather.selectOption('fog');
    assert(!await bow.isVisible());
    await weather.selectOption('clear');
    assert(!await bow.isVisible());
    // Simulate resuming after a clock change, also across a year boundary.
    const skies = new Set();
    for (const [month,season] of [['06','summer'],['09','autumn'],['12','winter'],['01','winter'],['03','spring']]) {
      for (const [hour,period] of [['05','morning'],['11','day'],['16','evening'],['19','night']]) {
        await page.clock.setSystemTime(local('2027-'+month+'-01T'+hour+':00:00'));
        await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
        await check(season,period);
        const view = await scene.evaluate(el => {
          const visible = cls => getComputedStyle(el.querySelector(cls)).display!=='none';
          return [visible('.wb-stars'),visible('.wb-flurries'),visible('.wb-clouds'),visible('.wb-petals'),
            getComputedStyle(el).backgroundImage];
        });
        skies.add(view.pop());
        assert.deepEqual(view,[period==='night',season==='winter',season==='summer',['spring','autumn'].includes(season)]);
      }
    }
    assert.equal(skies.size,4);
    // Sample the actual SVG transforms without waiting for a full cycle.
    const moving = () => scene.evaluate(el => el.getAnimations({subtree:true}).map(a=>a.animationName));
    for (const [month,feature] of [['03','.wb-petals path'],['07','.wb-clouds'],['10','.wb-petals path']]) {
      await page.clock.setSystemTime(local('2027-'+month+'-12T08:00:00'));
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      const changed = await scene.evaluate((el,feature) => {
        const samples = ['.wb-wisps','.wb-ripples path',feature,'.wb-boat','.wb-hull','.wb-reflection','.wb-birds','.wb-ridges'].map(s=>el.querySelector(s));
        const animations = el.getAnimations({subtree:true});
        const at = time => {
          for (const a of animations) { a.pause(); a.currentTime = time; }
          return samples.map(item=>getComputedStyle(item).transform);
        };
        const start = at(0), end = at(3000);
        for (const a of animations) a.play();
        return start.map((v,i)=>v!==end[i]);
      },feature);
      assert.deepEqual(changed,[true,true,true,true,true,true,true,false]);
    }
    const wings = await scene.evaluate(el=>{
      const paths = [...el.querySelectorAll('.wb-bird path')];
      for (const path of paths) {
        const [beat] = path.getAnimations();
        beat.pause();
        beat.currentTime = 400;
      }
      return paths.map(path=>new DOMMatrix(getComputedStyle(path).transform).b);
    });
    assert(wings[0]<0 && wings[1]>0 && wings.slice(2).every(v=>v===0));
    assert(!(await moving()).includes('wb-shoot'));
    assert(!(await moving()).includes('wb-twinkle'));
    assert(!(await moving()).includes('wb-snowfall'));
    await page.clock.setSystemTime(local('2027-12-01T20:00:00'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await check('winter','night');
    assert(!(await moving()).includes('wb-snowfall'));
    await weather.selectOption('auto');
    assert.equal(await scene.getAttribute('data-weather'),'snow');
    assert(!(await moving()).includes('wb-fall'));
    assert(!(await moving()).includes('wb-flap'));
    assert(!(await moving()).includes('wb-glide'));
    const sky = await scene.evaluate(el=>{
      const star = el.querySelector('.wb-stars path');
      const meteor = el.querySelector('.wb-meteor');
      const sample = time => {
        for (const a of el.querySelector('.wb-stars').getAnimations({subtree:true})) {
          a.pause();
          a.currentTime = time;
        }
        return [star,meteor].map(path=>Number(getComputedStyle(path).opacity));
      };
      return [sample(0),sample(5500),sample(7000)];
    });
    assert(sky[0][0]<sky[1][0]);
    assert(sky[0][1]===0 && sky[1][1]>0 && sky[2][1]===0);
    const drops = await scene.evaluate(el => {
      const layers = [...el.querySelectorAll('.wb-snow')];
      const bank = el.querySelector('g.wb-flurries > path');
      const at = time => {
        for (const a of el.getAnimations({subtree:true})) { a.pause(); a.currentTime = time; }
        return [...layers,bank].map(path=>new DOMMatrix(getComputedStyle(path).transform).f);
      };
      const start = at(0), end = at(3000);
      return end.map((y,i)=>y-start[i]);
    });
    const [far,mid,near,bank] = drops;
    assert(far>0 && far<mid && mid<near, 'larger flakes should fall faster');
    assert.equal(bank,0);
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.deepEqual(await moving(),[]);
    assert.equal(await scene.locator('.wb-snow').first().evaluate(el=>getComputedStyle(el).transform),'none');
    assert.equal(await scene.locator('.wb-meteor').evaluate(el=>getComputedStyle(el).opacity),'0');
    assert.equal(await query.inputValue(),'調査を続ける');
    await page.emulateMedia({reducedMotion:'no-preference'});
    assert((await moving()).includes('wb-snowfall'));
    await weather.selectOption('clear');
    await page.clock.setSystemTime(local('2028-03-01T08:00:00'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    assert(!(await moving()).includes('wb-snowfall'));
    assert((await moving()).includes('wb-fall'));
    assert((await moving()).includes('wb-flap'));
    assert(!(await moving()).includes('wb-shoot'));
    await page.clock.setSystemTime(local('2028-03-01T21:00:00'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    for (const [mode,selector] of [['rain','.wb-rain path'],['fog','.wb-fog path'],['snow','.wb-snow']]) {
      await weather.selectOption(mode);
      assert.equal(await scene.getAttribute('data-weather'),mode);
      const names = await moving();
      assert.equal(names.includes('wb-snowfall'),mode==='snow');
      assert.equal(names.includes('wb-shower'),mode==='rain');
      assert.equal(names.includes('wb-ring'),mode==='rain');
      assert.equal(names.includes('wb-fog'),mode==='fog');
      assert.equal(names.includes('wb-shoot'),mode==='snow');
      assert.equal(names.includes('wb-twinkle'),mode==='snow');
      assert(!names.includes('wb-fall'));
      const motion = await scene.evaluate((el,selector)=>{
        const path = el.querySelector(selector);
        const [animation] = path.getAnimations();
        animation.pause();
        const sample = t => {
          animation.currentTime=t;
          const m=new DOMMatrix(getComputedStyle(path).transform);
          return [m.e,m.f];
        };
        return [sample(0),sample(900)];
      },selector);
      assert.notDeepEqual(motion[0],motion[1]);
      if (mode==='rain') assert(motion[1][0]<0 && motion[1][1]>0);
      await page.emulateMedia({reducedMotion:'reduce'});
      assert.deepEqual(await moving(),[]);
      assert(await scene.locator(selector).first().isVisible());
      await page.emulateMedia({reducedMotion:'no-preference'});
    }
    await weather.selectOption('rain');
    await weather.selectOption('clear');
    assert(!await bow.isVisible(), 'No rainbow at night');
    await weather.selectOption('rain');
    assert.equal(await query.inputValue(),'調査を続ける');
    await page.clock.resume();
    await page.reload();
    await scene.waitFor();
    assert.equal(await scene.getAttribute('data-weather'),'rain');
    await settings.click();
    assert.equal(await weather.inputValue(),'rain');
    await weather.selectOption('clear');
    const moon = scene.locator('.wb-moon');
    for (const [stamp,phase] of [['03T19:00','full'],['11T00:48','waning'],['19T04:52','new'],['26T20:00','waxing']]) {
      await page.clock.setSystemTime(local('2026-01-'+stamp+':00'));
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      assert.equal(await scene.getAttribute('data-moon'),phase);
      assert.equal(await moon.isVisible(),phase !== 'new');
    }
    await weather.selectOption('rain');
    await page.clock.setSystemTime(local('2027-03-08T08:00:00'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    assert.equal(await scene.getAttribute('data-weather'),'rain');
    assert(!await moon.isVisible());
    await weather.selectOption('auto');
    assert.equal(await scene.getAttribute('data-weather'),'fog');
    await settings.click();
    await query.fill('湖の天気');
    assert.equal(await query.inputValue(),'湖の天気');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.deepEqual(await moving(),[]);
    assert.deepEqual(errors,[]);
    console.log('PASS: local seasons, time, automatic and saved weather, search focus, motion and reduced motion');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
