// Run with code-viewer-server.py. All chat traffic is intercepted locally.
const assert = require('node:assert/strict');
const launch = require('./browser-launch.cjs');
const origin = process.argv[4] || 'http://127.0.0.1:8976';

(async () => {
  for (const mobile of [false, true]) {
    const browser = await launch();
    try {
      const page = await browser.newPage({viewport: {width: mobile ? 390 : 1280, height: 820}, isMobile: mobile});
      page.setDefaultTimeout(8000);
      const sent = [];
      const errors = [];
      page.on('pageerror', err => errors.push(err.name));
      await page.addInitScript(() => {
        localStorage.setItem('m-tab','chat');
        localStorage.setItem('m-chat',JSON.stringify({agent:'claude'}));
      });
      await page.route(url => url.pathname === '/api/chat', route => {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON();
          if (body.action === 'limits') return route.fulfill({json:{limits:{}}});
          sent.push(body.message);
          return route.fulfill({status: 400, json:{error:'Stopped for test'}});
        }
        return route.fulfill({json:{sessions:[],running:[],cli:true}});
      });
      await page.goto(origin + (mobile ? '/m.html' : '/#/chat'));
      await page.waitForFunction(m => m ? typeof M !== 'undefined' && M.chat : CH.list && !CH.fetching, mobile);
      const checks = await page.evaluate(async m => {
        const keys = ['sk_live_', 'rk_test_', 'whsec_', 'sk-proj-'].map(prefix => prefix + 'a'.repeat(32));
        const text = 'po_123 ' + keys.join(' ');
        const clean = value => keys.every(k => !value.includes(k));
        let draft = true;
        if (m) {
          M.chat.agent = 'claude';
          await sendChat(text);
        } else {
          const pane = CH.panes[CH.ap];
          pane.agent = 'claude';
          pane.draft = text;
          chatStash(pane);
          const saved = localStorage.getItem('focus-chat-drafts');
          draft = clean(saved) && saved.includes('po_123');
          await chatSend(text);
        }
        return {draft, history:clean(JSON.stringify(m ? M.msgs : CH.panes[CH.ap].msgs))};
      }, mobile);
      await page.waitForTimeout(200);
      assert.deepEqual(checks,{draft:true,history:true});
      assert.equal(sent.length,1);
      assert.ok(sent[0] === 'po_123 ' + Array(4).fill('[REDACTED]').join(' '));
      assert.deepEqual(errors,[]);
      console.log(mobile ? 'mobile OK' : 'desktop OK');
    } finally {
      await browser.close();
    }
  }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
