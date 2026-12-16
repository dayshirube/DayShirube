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
      picture.append(WardrobeCatalog.pictureNode({id, category:"outer", color:"<em>blue</em>"}));
      const color = picture.querySelector("path").getAttribute("fill");
      window.PackBlocks ||= {mount() {}};
      const lesson = document.createElement("div");
      lesson.className = "nbl";
      lesson.dataset.nbl = "sample.md";
      lesson.innerHTML = '<div class="nbl-md"><pre><code class="language-mermaid"></code></pre></div>';
      lesson.querySelector("code").textContent = 'graph TD\n A["Example"] --> B["Finish"]';
      // The lesson observer mounts under #view. Keep this fixture alive across dashboard repaints.
      const mounted = new MutationObserver(() => {
        mounted.disconnect();
        document.body.append(lesson);
      });
      mounted.observe(lesson, {attributes:true, attributeFilter:["data-mounted"]});
      (document.querySelector("#view") || document.body).append(lesson);
      return [mirror.textContent === input.value + "\n", mirror.querySelectorAll("em").length,
        mirror.querySelector(".chat-draft-strong").textContent, picture.firstElementChild.dataset.wdcPhoto === id,
        picture.querySelectorAll("em").length, color];
    });
    assert.deepEqual(result, [true, 0, "sample", true, 0, "#889484"]);
    await page.locator('.nbl[data-nbl="sample.md"] .mermaid svg').first().waitFor({timeout:10000});
    assert.equal(await page.evaluate(() => DOCS.mmCfg.securityLevel), "strict");
    const diagram = page.locator('.nbl[data-nbl="sample.md"] .mermaid svg').first();
    assert.match(await diagram.textContent(), /Example/);
    assert.match(await diagram.textContent(), /Finish/);
    const rendered = await diagram.evaluate(async svg => {
      const node = svg.closest(".mermaid");
      const copy = await docExportBody(node.parentElement);
      const fragment = mmSafeSvg('<svg xmlns="http://www.w3.org/2000/svg"><text>Label</text><script></script></svg>');
      return [node.hasAttribute("data-src"), mmSource(node), copy.querySelector("svg")?.textContent.includes("Finish"),
        fragment.querySelector("text").textContent, fragment.querySelectorAll("script").length];
    });
    assert.deepEqual(rendered, [false, 'graph TD\n A["Example"] --> B["Finish"]', true, "Label", 0]);
    const checks = await page.evaluate(async () => {
      const prior = D.packs;
      const allowed = network => {
        D.packs = [{id:"security-watch", enabled:true, permissions:["network","records"], network}];
        return PACK_BROKER["osvWatch.available"][1]({}, "security-watch");
      };
      let access;
      try {
        access = [allowed(["https://api.osv.dev"]), allowed("https://api.osv.dev"), allowed(["https://api.osv.dev.invalid"])];
      } finally { D.packs = prior; }
      const text = "a\\|b";
      const table = document.createElement("div");
      table.innerHTML = DOMPurify.sanitize(marked.parse(mdtTsvMd([["a","b"],[text,"row"]])));
      const spec = packDocSpecMarkdown({routes:[text]}, "ext");
      const {MathUtils} = await import("/vendor/three.core.js");
      return {access, cells:[...table.querySelectorAll("td")].map(cell => cell.textContent),
        escaped:spec.includes(mdtCellMd(text)), plain:mmPlainSrc("&amp;quot; &quot; &amp; &nbsp;"),
        ids:[MathUtils.generateUUID(), MathUtils.generateUUID()]};
    });
    assert.deepEqual(checks.access, [true,false,false]);
    assert.deepEqual(checks.cells, ["a\\|b","row"]);
    assert.ok(checks.escaped);
    assert.equal(checks.plain, "&quot; ' & \u00a0");
    assert.notEqual(...checks.ids);
    for (const id of checks.ids) assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    console.log("ok draft, wardrobe, diagram, network permissions, tables, entities and UUIDs");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
