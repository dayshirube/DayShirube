// Exercise the optional lookup with synthetic fixtures. Never send a test vault to a third party.
const assert = require("node:assert/strict");
const path = require("node:path");
const {createHash} = require("node:crypto");

module.exports = async ({page, root, safety, report, modal, closed, save, filterBy, checkRows, checkCards, shots, PASS}) => {
  const hash = value => createHash("sha1").update(value).digest("hex").toUpperCase();
  const duplicate = hash("same-demo"), unique = hash("aBcDeFgHijklmN🚀"), padded = hash("1234-other-5678");
  const panel = safety.locator(".ps-breach"), button = panel.locator("[data-pw-scan]");
  const result = key => panel.locator(`[data-pw-filter="${key}"]`);
  const state = key => safety.locator(`.ps-breach[data-check="${key}"]`).waitFor();
  const start = async () => { await button.click(); await save(); await closed(); };
  await page.evaluate(({duplicate, unique, padded}) => {
    const original = window.fetch;
    window.lookup = {requests:[], aborted:0, mode:"normal"};
    window.fetch = async (url, options) => {
      if (!String(url).startsWith("https://api.pwnedpasswords.com/")) return original(url, options);
      const test = window.lookup;
      test.requests.push([url, options.credentials, options.referrerPolicy, options.cache,
        options.redirect, options.headers, options.body || null]);
      if (test.mode === "hold") return new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () => { test.aborted++; reject(new Error("Stopped")); });
      });
      if (test.mode === "offline") throw new Error("Offline");
      const prefix = url.slice(-5);
      if (test.mode === "partial" && unique.startsWith(prefix)) return new Response("bad range");
      if (test.mode === "partial" && padded.startsWith(prefix)) return new Response("", {status:503});
      const lines = Array.from({length:800}, (_, i) => i.toString(16).padStart(35, "0") + ":" + (i ? 0 : 1));
      for (const digest of [duplicate, unique, padded]) {
        if (digest.startsWith(prefix)) lines.push(digest.slice(5) + ":" + (digest === padded || test.mode === "negative" ? 0 : 2));
      }
      return new Response(lines.join("\r\n") + "\r\n");
    };
    window.unmockRanges = () => { window.fetch = original; delete window.lookup; delete window.unmockRanges; };
  }, {duplicate, unique, padded});
  const mode = value => page.evaluate(v => { window.lookup.mode = v; }, value);
  await button.click();
  assert.match(await modal.innerText(), /先頭5文字/);
  await modal.locator('[data-r="0"]').click(); await closed();
  assert.equal(await page.evaluate(() => window.lookup.requests.length), 0);
  await start(); await state("done");
  const requests = await page.evaluate(() => window.lookup.requests);
  assert.equal(requests.length, 6);
  assert.equal(new Set(requests.map(x => x[0])).size, 6);
  for (const [url, ...options] of requests) {
    assert.match(url, /^https:\/\/api\.pwnedpasswords\.com\/range\/[A-F0-9]{5}$/);
    assert.deepEqual(options, ["omit","no-referrer","no-store","error",{"Add-Padding":"true"},null]);
  }
  assert.equal(await checkCards.first().innerText(), "6");
  assert.equal(await safety.locator(".ps-breach-hit").count(), 3);
  await filterBy("breach");
  assert.equal(await checkRows.count(), 3);
  assert.match(await safety.innerText(), /開発ノート/);
  assert.doesNotMatch(await safety.innerText(), /経費精算/);
  const html = await safety.innerHTML();
  for (const secret of [duplicate, unique, "same-demo","aBcDeFgHijklmN"]) assert.ok(!html.includes(secret));
  if (shots) await safety.screenshot({path:path.join(shots, "breach.png")});
  await safety.locator('[data-pw-rotate="start"]').click();
  assert.equal(await safety.locator("progress").getAttribute("max"), "3");
  assert.equal(await safety.locator(".ps-breach-hit").count(), 1);
  await safety.locator('[data-pw-rotate="end"]').click();
  await mode("partial"); await start(); await state("incomplete");
  assert.match(await result("breach").innerText(), /2/);
  await filterBy("missed"); assert.equal(await checkRows.count(), 2);
  assert.equal(await safety.locator("[data-pw-rotate]").count(), 0);
  await page.setViewportSize({width:390,height:850});
  await page.emulateMedia({colorScheme:"dark"});
  assert.ok(await root.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  if (shots) await safety.screenshot({path:path.join(shots, "breach-dark.png")});
  await page.setViewportSize({width:1280,height:820});
  await page.emulateMedia({colorScheme:"light"});
  await mode("offline"); await start(); await state("incomplete");
  assert.equal(await result("breach").count(), 0);
  assert.match(await result("missed").innerText(), /7/);
  await mode("negative"); await start(); await state("done");
  assert.match(await panel.innerText(), /一致はありません/);
  assert.equal(await checkCards.first().innerText(), "5");
  const requestCount = await page.evaluate(() => window.lookup.requests.length);
  await mode("hold"); await start(); await state("running");
  await page.waitForFunction(n => window.lookup.requests.length === n, requestCount + 3);
  await button.click(); await state("idle");
  assert.equal(await page.evaluate(() => window.lookup.aborted), 3);
  await start(); await page.waitForFunction(n => window.lookup.requests.length === n, requestCount + 6);
  await safety.locator("[data-pw-close]").click();
  assert.equal(await page.evaluate(() => window.lookup.aborted), 6);
  assert.equal(await panel.count(), 0);
  await root.locator("[data-pw-open]").click(); await modal.locator('[name="pass"]').fill(PASS);
  await save(); await closed(); await report.click(); await state("idle");
  await mode("normal"); await start(); await state("done");
  await page.evaluate(() => window.unmockRanges());
};
