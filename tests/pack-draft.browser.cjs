// 有効な hello-pack がある試験用ワークスペースで実行。引数は tests/browser-launch.cjs と共通。
// Setup: pack add tests/fixtures/hello-pack
// Setup: pack on hello-pack --yes
// Server: tests/pack-browser-server.py serve 8976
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
    assert.equal(new URL(page.url()).hash, "#/hello");
    assert.equal(await page.locator("#screenChat .chat-input").inputValue(), "相談したい内容");
    await page.locator("#screenChat [data-screen-full]").click();
    await page.waitForURL("**/#/chat");
    await page.reload();
    await page.waitForFunction(() => chatTa()?.value === "相談したい内容" && CH.cur === null && CH.proj === "");

    // Beside the screen: a press fills the composer, no dialog, nothing is sent, and the person's own words are kept.
    await page.goto(process.argv[4] + "/#/hello");
    const besideView = await (await page.locator("iframe[data-pack-frame='hello-pack']").elementHandle()).contentFrame();
    await besideView.waitForFunction(() => typeof window.DayShirube === "object");
    await besideView.evaluate(() => {
      for (const n of [1, 2, 3]) {
        const b = document.createElement("button");
        b.id = "beside" + n; b.textContent = "Ask " + n;
        b.onclick = async () => { b.dataset.result = await DayShirube.call("chat.draft", {text: "段落" + n + "について", beside: true}); };
        document.body.prepend(b);
      }
      addEventListener("message", e => { if (e.data?.style && "--chat-room" in e.data.style) window.chatRoom = e.data.style["--chat-room"]; });
    });
    // The pack is told how much of its page the chat hides, so that its last buttons can be scrolled into sight.
    const chatRoom = async (open) => {
      await besideView.waitForFunction(on => on ? parseInt(window.chatRoom) > 0 : window.chatRoom === "", open);
      const [room, hidden, asked] = [await besideView.evaluate(() => parseInt(window.chatRoom) || 0),
        await page.evaluate(() => { const box = $("#screenChat"); return box ? $("#view iframe.pk-frame").getBoundingClientRect().bottom - box.getBoundingClientRect().top : 0; }),
        await besideView.evaluate(async () => parseInt((await DayShirube.call("ui.style"))["--chat-room"]) || 0)];
      assert.ok(open ? room >= hidden && room < hidden + 20 : room === 0, "room " + room + " for " + hidden);
      assert.equal(asked, room, "a frame that loads later gets the same room");
    };
    const composer = page.locator("#screenChat .chat-input");
    const press = async (n) => { await besideView.locator("#beside" + n).click(); await besideView.locator("#beside" + n + "[data-result=true]").waitFor(); };
    await press(1);
    assert.equal(await composer.inputValue(), "段落1について");
    await chatRoom(true);
    assert.equal(await page.locator("#pkStart").count(), 1);   // the pack is new here, so its welcome is waiting
    assert.equal(await page.locator("#pkStart").isVisible(), false, "the welcome of a new pack does not cover the chat");
    await press(2);
    assert.equal(await composer.inputValue(), "段落2について");
    await composer.fill("自分の言葉");
    await press(3);
    assert.equal(await composer.inputValue(), "自分の言葉\n\n段落3について");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    // Redraws (the list arriving, a reply ending) touch only the conversation: the pack keeps its place and its answers.
    await besideView.evaluate(() => { window.unsaved = "kept"; });
    await page.evaluate(async () => { render(false); await loadChat(true); render(false, { ifChanged: true }); });
    assert.equal(await composer.inputValue(), "自分の言葉\n\n段落3について");
    assert.equal(await besideView.evaluate(() => window.unsaved), "kept");
    await page.locator("#screenChat [data-screen-fold]").click();
    await chatRoom(false);
    await page.evaluate(() => render(false, { ifChanged: true }));
    assert.equal(await besideView.evaluate(() => window.unsaved), "kept");
    await press(1);
    assert.equal(await composer.inputValue(), "自分の言葉\n\n段落1について");
    // Without a press the usual confirmation is still required.
    await page.locator("#screenChat [data-screen-fold]").click();
    await page.waitForTimeout(5500);   // longer than a transient activation lasts
    const unpressed = besideView.evaluate(() => DayShirube.call("chat.draft", {text: "勝手な下書き", beside: true}));
    await page.locator("dialog.ask-ok[open] button[value=cancel]").click();
    assert.equal(await unpressed, false);
    assert.equal(sends.length, 0);

    await page.goto(process.argv[4] + "/#/hello");
    await page.reload();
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
    assert.equal(new URL(page.url()).hash, "#/hello");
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
