// Run with code-viewer-server.py. Research replies: web pictures carry their source, reference cards, a gallery.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

// A small PNG for every picture address in the fixture (the test does not reach the web).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAFklEQVR4nGNgoBAwjmoYNWDUAAIAAJ8AAWRe1ZQAAAAASUVORK5CYII=", "base64");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route(/images\.example\.org/, r => /missing/.test(r.request().url()) ? r.fulfill({ status: 404, body: "" }) : r.fulfill({ body: PNG, contentType: "image/png" }));
    const reply = [
      "睡眠と集中力の関係について、3本の文献を確認しました。睡眠不足は注意の持続を下げます [1]。短い仮眠で一部が回復します [2]。",
      "",
      "![研究室の様子](https://images.example.org/p0.png)",
      "[出典：Example University ニュース](https://news.example.org/sleep)",
      "",
      "![実験装置](https://images.example.org/p1.png)",
      "",
      "```refs",
      JSON.stringify({ title: "参考文献", items: [
        { id: "1", title: "Sleep deprivation and sustained attention: a meta-analysis", authors: "Tanaka H., Suzuki K.", year: "2023", source: "Journal of Sleep Research", url: "https://journal.example.org/a1", doi: "10.1000/jsr.2023.001", note: "24時間の断眠で、反応の遅れが平均で約2倍になった。" },
        { id: "2", title: "Effects of a 20-minute nap on afternoon performance", authors: "Sato M.", year: "2021", source: "Sleep Health", url: "https://journal.example.org/a2", note: "20分の仮眠で、午後の作業の正答率が戻った。" },
        { id: "3", title: "睡眠と生産性に関する調査 2024", source: "Example 研究所", url: "https://lab.example.org/report" } ] }),
      "```",
      "",
      "```gallery",
      JSON.stringify({ title: "関連する画像", items: [
        { src: "https://images.example.org/p0.png", caption: "研究室", source: "Example University", url: "https://news.example.org/sleep", credit: "© Example University", license: "CC BY 4.0" },
        { src: "https://images.example.org/p2.png", caption: "仮眠室", source: "Example 研究所", url: "https://lab.example.org/report" },
        { src: "https://images.example.org/p1.png", caption: "出典の書き忘れ" },
        { src: "https://images.example.org/missing.png", caption: "読めない画像", source: "Example", url: "https://x.example.org" } ] }),
      "```"].join("\n");
    const history = [{ role: "user", text: "睡眠と集中力の文献を調べて" }, { role: "assistant", text: reply }];
    await page.route(u => u.pathname === "/api/chat", r => r.fulfill({ json: {
      agents: [{ id: "claude", label: "Claude Code", ok: true, models: [], modes: [] }], cli: true,
      sessions: [{ id: "demo", title: "文献調査", agent: "claude" }], history,
    } }));
    await page.goto((process.argv[4] || "http://127.0.0.1:8976") + "/#/chat?session=demo");
    await page.locator(".cw-refs").waitFor();

    // A web picture shows the source written right after it, or at least the site serving it.
    const captions = page.locator(".chat-md .chat-fig-cap");
    assert.equal(await captions.count(), 2);
    assert.match(await captions.nth(0).innerText(), /^出典：Example University ニュース/);
    assert.equal(await captions.nth(1).innerText(), "画像：images.example.org");

    // Reference cards, and "[1]" in the text jumps to card 1.
    assert.equal(await page.locator(".cw-ref").count(), 3);
    assert.equal(await page.locator(".cw-ref-doi").getAttribute("href"), "https://doi.org/10.1000/jsr.2023.001");
    assert.equal(await page.locator(".cw-ref-jump").count(), 2);
    await page.locator(".cw-ref-jump").first().click();
    await page.locator('.cw-ref.flash[data-cw-ref="1"]').waitFor();

    // Gallery: each picture with its source; one without a source is not shown; one that fails becomes a link.
    assert.equal(await page.locator(".cw-fig:not(.cw-fig-missing) .cw-fig-src").count(), 3);
    assert.equal(await page.locator(".cw-fig-missing").count(), 1);
    assert.equal(await page.locator(".cw-fig-missing img").count(), 0);
    await page.locator(".cw-fig .chat-fig-broken").waitFor();
    assert.equal(await page.locator(".cw-fig .chat-fig-broken").getAttribute("href"), "https://x.example.org");
    assert.deepEqual(errors, []);
    console.log("Chat research visuals passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
