// Run against tests/code-viewer-server.py with the chat-markdown.browser.cjs arguments.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const path = require("node:path");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const origin = process.argv[4] || "http://127.0.0.1:8976";
    await page.route("**/*", route => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
    await page.goto(origin + "/#/today");
    await page.waitForFunction(() => typeof chatDraftSync === "function" && typeof mermaidDraw === "function");
    for (const [name, file] of [["WardrobeCatalog","wardrobe/catalog.js"],["NBL","learning/lesson.js"]]) {
      if (!await page.evaluate(key => !!window[key], name)) {
        await page.addScriptTag({path:path.join(__dirname, "../packs", file)});
      }
    }
    const result = await page.evaluate(() => {
      const draft = document.createElement("div");
      draft.className = "chat-draft";
      draft.innerHTML = '<textarea></textarea><div class="chat-draft-mirror"></div>';
      document.body.append(draft);
      const input = draft.firstElementChild;
      input.value = "## <em>Example</em> & **sample**";
      chatDraftSync(input);
      const mirror = draft.lastElementChild;
      const picture = document.createElement("div");
      const id = 'Coat "A" & <em>blue</em>';
      picture.innerHTML = WardrobeCatalog.picture({id, category:"outer", color:"<em>blue</em>"});
      const color = picture.querySelector("path").getAttribute("fill");
      window.PackBlocks ||= {mount() {}};
      const lesson = document.createElement("div");
      lesson.className = "nbl";
      lesson.dataset.nbl = "sample.md";
      lesson.innerHTML = '<div class="nbl-md"><pre><code class="language-mermaid"></code></pre></div>';
      lesson.querySelector("code").textContent = 'graph TD\n A["Example"] --> B["Finish"]';
      (document.querySelector("#view") || document.body).append(lesson);
      return [mirror.textContent === input.value + "\n", mirror.querySelectorAll("em").length,
        mirror.querySelector(".chat-draft-strong").textContent, picture.firstElementChild.dataset.wdcPhoto === id,
        picture.querySelectorAll("em").length, color];
    });
    assert.deepEqual(result, [true, 0, "sample", true, 0, "#889484"]);
    await page.locator('.nbl[data-nbl="sample.md"] .mermaid svg').first().waitFor({timeout:10000});
    assert.equal(await page.evaluate(() => DOCS.mmCfg.securityLevel), "strict");
    console.log("ok draft text, wardrobe preview and strict lesson diagram");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
