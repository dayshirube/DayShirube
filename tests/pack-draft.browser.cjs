// 有効な hello-pack がある試験用ワークスペースで実行。引数は tests/browser-launch.cjs と共通。
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const sends = [];
    page.on("request", r => {
      if (new URL(r.url()).pathname === "/api/chat" && r.method() === "POST" && r.postDataJSON()?.action !== "limits") sends.push(r);
    });
    await page.route("**/api/chat", async r => {
      if (r.request().method() !== "GET") return r.abort();
      return r.fulfill({ json: { sessions: [], running: [], cli: true, agents: [{id: "claude", ok: true, label: "Claude", images: true, models: [["", "既定"]], modes: [["safe", "確認"]]}] } });
    });
    await page.route(/\/api\/chat\?session=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa$/, r => r.fulfill({json: {history: [{role: "user", text: "既存の会話"}]}}));
    await page.goto(process.argv[4] + "/#/hello");
    const frame = await page.locator("iframe[data-pack-frame='hello-pack']").elementHandle();
    const view = await frame.contentFrame();
    await view.waitForFunction(() => typeof window.DayShirube === "object");
    await page.evaluate(async () => {
      await chatWhenReady();
      D.folders = [{project: PROJECTS[0].id, path: "/projects/existing"}];
      Object.assign(CH.panes[CH.ap], {cur: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", proj: PROJECTS[0].id,
        draft: "先に書いていた文", msgs: [{role: "user", text: "既存の会話"}]});
      chatStash(CH.panes[CH.ap]);
    });
    for (const accept of [false, true]) {
      const result = view.evaluate(() => Promise.race([
        DayShirube.call("chat.draft", {text: "相談したい内容"}),
        new Promise((_, reject) => setTimeout(() => reject(Error("下書きの応答がありません")), 5000)),
      ]));
      const dialog = page.locator("dialog.ask-ok[open]");
      await dialog.getByText("相談したい内容").waitFor();
      await dialog.locator(accept ? "button[value=ok]" : "button[value=cancel]").click();
      assert.equal(await result, accept);
      assert.deepEqual(await page.evaluate(() => ({sid: CH.cur, draft: CH.draft, cwd: chatCwd(CH.panes[CH.ap])})),
        accept ? {sid: null, draft: "相談したい内容", cwd: await page.evaluate(() => D.root)}
          : {sid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", draft: "先に書いていた文", cwd: "/projects/existing"});
      assert.equal(await page.evaluate(() => CH.panes.find(p => p.cur === "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa").draft), "先に書いていた文");
    }
    await page.getByRole("button", {name: "チャットを開く", exact: true}).click();
    assert.equal(await page.locator(".chat-main.on .chat-input").inputValue(), "相談したい内容");
    await page.reload();
    await page.waitForFunction(() => chatTa()?.value === "相談したい内容" && CH.cur === null && CH.proj === "");

    await page.goto(process.argv[4] + "/#/hello");
    const photoView = await (await page.locator("iframe[data-pack-frame='hello-pack']").elementHandle()).contentFrame();
    await photoView.waitForFunction(() => typeof window.DayShirube === "object");
    await photoView.evaluate(() => { void DayShirube.call("chat.draft", {text: "写真からの相談", choosePhotos: true}); });
    const picker = page.locator("dialog.ask-ok[open]");
    await picker.locator("input[type=file]").setInputFiles({
      name: "photo.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRfcAAAAASUVORK5CYII=", "base64"),
    });
    await picker.getByRole("button", {name: "写真を添えてチャットを開く"}).click();
    await page.waitForFunction(() => chatTa()?.value === "写真からの相談");
    assert.deepEqual(await page.evaluate(() => ({
      session: CH.cur, project: CH.proj, images: CH.panes[CH.ap].imgs.length,
    })), {session: null, project: "", images: 1});

    await page.goto(process.argv[4] + "/m.html");
    await page.waitForFunction(() => mTabChoices().has("pack:hello-pack:hello"));
    await page.evaluate(() => {
      Object.assign(M.chat, {sid: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", agent: "claude"});
      M.chatText = "スマホで先に書いていた文";
      mSwitchTab("pack:hello-pack:hello");
    });
    const mobileFrame = await page.locator("iframe.m-pack-frame").elementHandle();
    const mobileView = await mobileFrame.contentFrame();
    await mobileView.waitForFunction(() => typeof window.DayShirube === "object");
    const result = mobileView.evaluate(() => Promise.race([
      DayShirube.call("chat.draft", {text: "スマホからの相談"}),
      new Promise((_, reject) => setTimeout(() => reject(Error("下書きの応答がありません")), 5000)),
    ]));
    await page.getByRole("button", {name: "下書きに追加", exact: true}).click();
    assert.equal(await result, true);
    await page.getByRole("button", {name: "チャットを開く", exact: true}).click();
    assert.equal(await page.locator("#m-chat-in").inputValue(), "スマホからの相談");
    assert.equal(await page.evaluate(() => M.chat.sid), null);
    await page.evaluate(() => openSession("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"));
    assert.equal(await page.locator("#m-chat-in").inputValue(), "スマホで先に書いていた文");
    assert.equal(sends.length, 0);
    console.log("pack draft: cancel, new workspace chat, preserved existing draft, no automatic send");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
