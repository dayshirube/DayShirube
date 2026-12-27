// Run with tests/code-viewer-server.py. Optionally pass desktop editor, desktop preview and mobile preview screenshot paths after the origin.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");

async function sampleImage(page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 420;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 720, 420);
    ctx.fillStyle = "#18334d";
    ctx.font = "bold 30px sans-serif";
    ctx.fillText("打ち合わせの進捗", 40, 62);
    ctx.font = "16px sans-serif";
    ctx.fillText("12月の進捗をまとめた画面の見本", 40, 94);
    ctx.fillStyle = "#edf4f9";
    ctx.fillRect(40, 125, 640, 42);
    ctx.fillStyle = "#18334d";
    ctx.fillText("確認すること", 58, 152);
    ctx.fillText("連絡先", 353, 152);
    ctx.fillText("状態", 588, 152);
    const rows = [
      ["見積もりの確認", "sample@example.test", "完了"],
      ["候補日を先方へ共有", "担当者の連絡先", "確認待ち"],
      ["社内資料を更新", "チーム内で確認", "進行中"],
    ];
    rows.forEach((row, i) => {
      const y = 208 + i * 72;
      ctx.fillStyle = "#18334d";
      row.forEach((value, j) => ctx.fillText(value, [58, 353, 588][j], y));
      ctx.fillStyle = "#d9e4ec";
      ctx.fillRect(40, y + 25, 640, 1);
    });
    for (let x = 350; x < 513; x += 6) {
      ctx.fillStyle = x % 12 === 2 ? "#cf5375" : "#438bc1";
      ctx.fillRect(x, 259, 6, 24);
    }
    return canvas.toDataURL("image/png");
  });
}

async function checkPixels(page, sentImage) {
  const result = await page.evaluate(async ({ media_type, data }) => {
    const image = await chatReadImage(`data:${media_type};base64,${data}`);
    const c = document.createElement("canvas");
    c.width = image.width; c.height = image.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const get = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    const row = Array.from({ length: 145 }, (_, i) => get(i + 355, 270).join());
    const changes = row.filter((pixel, i) => i > 0 && pixel !== row[i - 1]).length;
    return { cover: get(400, 200), changes, pen: get(615, 363), untouched: get(30, 410) };
  }, sentImage);
  assert.deepEqual(result.cover, [0, 0, 0, 255]);
  assert.ok(result.changes <= 10, `Mosaic should merge the 6px stripes (found ${result.changes} changes)`);
  assert.deepEqual(result.pen, [18, 105, 193, 255]);
  assert.deepEqual(result.untouched, [255, 255, 255, 255]);
}

(async () => {
  const origin = process.argv[4] || "http://127.0.0.1:8976";
  for (const mobile of [false, true]) {
    const browser = await launch();
    try {
      const page = await browser.newPage({
        viewport: mobile ? { width: 320, height: 670 } : { width: 1280, height: 900 },
        isMobile: mobile, hasTouch: mobile, colorScheme: mobile ? "dark" : "light",
      });
      page.setDefaultTimeout(6000);
      const errors = [], sent = [], uploads = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem("m-tab", "chat");
        localStorage.setItem("m-chat", JSON.stringify({ agent: "codex" }));
        localStorage.setItem("focus-chat-agent", "codex");
      });
      const data = { ui: { language: "ja" }, projects: [] };
      if (mobile) {
        await page.route("**/data.js", route => route.fulfill({
          contentType: "text/javascript", body: "window.TASK_DATA = " + JSON.stringify(data),
        }));
        await page.route("**/api/data", route => route.fulfill({ json: { data } }));
      }
      const completed = { done: true, events: [], next: 0 };
      await page.route("**/api/chat/stream**", route => route.fulfill({
        contentType: "text/event-stream", body: "data: " + JSON.stringify(completed) + "\n\n",
      }));
      await page.route("**/api/chat-file?**", route => {
        uploads.push(route.request().url());
        return route.abort();
      });
      await page.route(url => url.pathname === "/api/chat", route => {
        if (route.request().method() === "POST") {
          const body = route.request().postDataJSON();
          if (body.message !== undefined) sent.push(body);
          return route.fulfill({ json: { job: "image-job" } });
        }
        if (new URL(route.request().url()).searchParams.has("job")) return route.fulfill({ json: completed });
        return route.fulfill({ json: {
          sessions: [], cli: true, agents: [{ id: "codex", label: "Codex", ok: true, images: true, models: [["", "既定"]], modes: [["safe", "確認"]] }],
        } });
      });
      await page.goto(origin + (mobile ? "/m.html" : "/#/chat"));
      const input = page.locator(mobile ? "#m-chat-in" : ".chat-input").first();
      await input.fill("編集した画像を確認してください");
      const original = await sampleImage(page);
      const base64 = original.split(",")[1];
      const attach = async (data, name) => {
        if (mobile) {
          await page.locator("#m-file-in").setInputFiles({ name, mimeType: "image/png", buffer: Buffer.from(data, "base64") });
          return;
        }
        await input.evaluate((el, { data, name }) => {
          const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name, { type: "image/png" });
          const clipboardData = new DataTransfer();
          clipboardData.items.add(file);
          el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
        }, { data, name });
      };
      await attach(base64, "sample.png");
      const thumb = page.getByRole("button", { name: "添付画像 1 を拡大" });
      const preview = page.getByRole("dialog", { name: "添付画像", exact: true });
      const edit = preview.getByRole("button", { name: "編集", exact: true });
      const remove = preview.getByRole("button", { name: "添付から外す" });
      const close = preview.getByRole("button", { name: "閉じる" });
      const activate = control => mobile ? control.tap() : control.click();
      const waitForThumbFocus = () => page.waitForFunction(() => document.activeElement.matches('[data-chat-image-preview="0"]'));
      const dialog = page.getByRole("dialog", { name: "添付画像を編集" });
      const canvas = dialog.locator("canvas");
      const touch = mobile ? await page.context().newCDPSession(page) : null;
      const draw = async (x, y, toX, toY) => {
        const box = await canvas.boundingBox();
        const from = { x: box.x + x * box.width / 720, y: box.y + y * box.height / 420 };
        const to = { x: box.x + toX * box.width / 720, y: box.y + toY * box.height / 420 };
        if (touch) {
          await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
          await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [to] });
          await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          return;
        }
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 5 });
        await page.mouse.up();
      };
      assert.equal(await thumb.locator("xpath=..").getByRole("button").count(), 1);
      // The former edit and remove corners are both part of the preview button.
      // Aim inside the button, not at window coordinates: the input is drawn again while the chat is still loading.
      const hit = async (right, bottom) => {
        const size = await (await page.waitForFunction(() => {
          const r = document.querySelector('[data-chat-image-preview="0"]')?.getBoundingClientRect();
          return r?.width > 16 && r.height > 16 && { width: r.width, height: r.height };
        })).jsonValue();
        const position = { x: right ? size.width - 8 : 8, y: bottom ? size.height - 8 : 8 };
        await (mobile ? thumb.tap({ position }) : thumb.click({ position }));
      };
      await hit(false, true);
      await preview.locator("img").waitFor();
      assert.equal(await dialog.count(), 0);
      assert.ok(await close.evaluate(button => document.activeElement === button));
      for (const control of [edit, remove, close]) {
        const box = await control.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width);
        if (mobile) assert.ok(box.height >= 44);
      }
      if (mobile && process.argv[7]) await preview.screenshot({ path: process.argv[7], animations: "disabled" });
      if (!mobile && process.argv[6]) {
        const box = await preview.locator("img").boundingBox();
        await page.mouse.move(1, 1);
        await page.screenshot({ path: process.argv[6], animations: "disabled", clip: { x: box.x - 28, y: 0, width: box.width + 56, height: box.y + box.height + 28 } });
      }
      if (mobile) await activate(close);
      else {
        await activate(preview.locator("img"));
        assert.ok(await close.evaluate(button => document.activeElement === button));
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.dataset.z), "-1");
        await page.keyboard.press("Escape");
      }
      await preview.waitFor({ state: "detached" });
      await waitForThumbFocus();
      await hit(true, false);
      assert.equal(await edit.locator("svg").count(), 1);
      await activate(edit);
      await canvas.waitFor();
      assert.equal(await preview.count(), 0);
      for (const name of ["元に戻す", "キャンセル", "添付に反映"]) {
        const control = dialog.getByRole("button", { name, exact: true });
        assert.equal(await control.locator("svg").count(), 1);
        assert.equal((await control.textContent()).trim(), "");
        assert.ok(await control.evaluate(button => getComputedStyle(button.querySelector("svg")).stroke === getComputedStyle(button).color));
      }
      const dialogBox = await dialog.boundingBox();
      assert.ok(dialogBox.x >= 0 && dialogBox.x + dialogBox.width <= page.viewportSize().width);
      await draw(340, 175, 530, 225);
      assert.equal(await dialog.getByRole("button", { name: "添付に反映" }).isEnabled(), true);
      if (mobile) await page.touchscreen.tap(3, 3);
      else await page.mouse.click(3, 3);
      await dialog.waitFor({ state: "detached" });
      assert.equal(await thumb.locator("img").getAttribute("src"), original);
      await waitForThumbFocus();

      await activate(thumb);
      await activate(edit);
      await canvas.waitFor();
      await draw(332, 248, 543, 291);
      await activate(dialog.getByRole("button", { name: "黒塗り" }));
      await draw(520, 226, 343, 180);
      await activate(dialog.getByRole("button", { name: "ペン", exact: true }));
      const color = dialog.getByLabel("ペンの色");
      await color.fill("#1269c1");
      await draw(575, 363, 647, 363);
      const undo = dialog.getByRole("button", { name: "元に戻す" });
      if (mobile) await activate(undo);
      else {
        await undo.hover();
        await page.locator("#tooltip").getByText("元に戻す").waitFor();
        await undo.press("Enter");
      }
      assert.deepEqual(await canvas.evaluate(el => Array.from(el.getContext("2d").getImageData(615, 363, 1, 1).data)), [255, 255, 255, 255]);
      await draw(575, 363, 647, 363);
      if (!mobile && process.argv[5]) await dialog.screenshot({ path: process.argv[5] });
      assert.deepEqual(uploads, []);
      assert.deepEqual(sent, []);
      await activate(dialog.getByRole("button", { name: "添付に反映" }));
      await dialog.waitFor({ state: "detached" });
      const edited = await thumb.locator("img").getAttribute("src");
      assert.notEqual(edited, original);
      await waitForThumbFocus();
      await attach(base64, "spare.png");
      const spare = page.getByRole("button", { name: "添付画像 2 を拡大" });
      await activate(spare);
      assert.equal(await preview.locator("img").getAttribute("src"), original);
      await activate(remove);
      await preview.waitFor({ state: "detached" });
      assert.equal(await spare.count(), 0);
      assert.equal(await thumb.locator("img").getAttribute("src"), edited);
      await waitForThumbFocus();
      assert.equal(await input.inputValue(), "編集した画像を確認してください");
      await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === "/api/chat" && response.request().method() === "POST"),
        activate(page.locator("[data-chat-send]").first()),
      ]);
      await page.waitForFunction(selector => document.querySelector(selector)?.src.startsWith("data:"), mobile ? ".m-msg.user img" : ".chat-msg.user img");
      assert.equal(sent.length, 1);
      assert.equal(sent[0].images.length, 1);
      const [image] = sent[0].images;
      assert.equal(`data:${image.media_type};base64,${image.data}`, edited);
      await activate(page.locator(mobile ? ".m-msg.user img" : ".chat-msg.user img"));
      const history = page.locator(mobile ? ".m-zoom" : "#zoomOv");
      await history.locator("img").waitFor();
      assert.equal(await history.getByRole("button", { name: /編集|添付から外す/ }).count(), 0);
      await checkPixels(page, image);
      assert.deepEqual(uploads, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
  console.log("ok chat-image-editor (desktop paste and mobile touch)");
})().catch(error => { console.error(error); process.exitCode = 1; });
