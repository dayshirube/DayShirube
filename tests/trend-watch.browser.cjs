// node tests/trend-watch.browser.cjs <playwright-core> - <trusted pack with editions> [shots] [--builtin]
// 「毎日のトレンド」（枠の中のパック）の、いちばん新しい号を試験サーバーで開いて確かめる:
// 表紙から記事を切り替える・写真・立体（canvas）・スライド・動く図解・Mermaid・動画・さわる部品・クイズ・気になる（保存先）・学ぶリスト → 学習ノート・興味の地図・CSP に止められたものが無い
// Args: {workspace}/data/trend-watch - --builtin
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");

const core = path.resolve(__dirname, "..");
const taskScript = path.join(__dirname, "pack-browser-server.py");
const pack = path.resolve(process.argv[4]);
const shots = process.argv[5]?.replace(/^-$/, "") || os.tmpdir();
const builtin = process.argv.includes("--builtin");

const blockSelectors = {
  p: ".pb-p", h: ".pb-h3", kpis: ".pb-kpis", table: ".pb-table", timeline: ".pb-timeline",
  cards: ".pb-cards", callout: ".pb-callout", quiz: ".pb-quiz",
  image: ".pb-image > img", svg: ".pb-fig > .pb-art > svg", scene3d: ".pb-fig > canvas.pb-3d",
  slides: ".pb-fig > .pb-slides", steps: ".pb-fig > .pb-steps", mermaid: ".pb-fig > .pb-mermaid",
  video: ".pb-fig > .pb-player.video video", videoLink: ".pb-fig > .pb-video-link",
  widget: ".pb-fig > .pb-widget:not(.pb-calc)", calc: ".pb-fig > .pb-calc",
};

async function run() {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "trend-watch-test-"));
  let browser, server;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, { recursive: true });
    if (builtin) {
      fs.cpSync(path.join(pack, "editions"), path.join(ws, "data/trend-watch/editions"), { recursive: true });
    } else {
      fs.cpSync(pack, path.join(ws, "packs/trend-watch"), { recursive: true });
    }
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify(builtin
      ? { enabled: [], installed_official: ["learning", "trend-watch"] }
      : { enabled: ["trend-watch"], installed_official: ["learning"] }));
    const helpers = path.join(builtin ? core : ws, "packs/trend-watch/skills/trend");
    fs.mkdirSync(path.join(ws, "data/learning"));   // 学習ノートの置き場（学ぶリストの移し先）
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace(/^  # dir: .*$/m, "  dir: " + path.join(ws, "data/learning")));
    const probe = net.createServer(); probe.listen(0, "127.0.0.1"); await once(probe, "listening");
    const port = probe.address().port; await new Promise((r) => probe.close(r));
    const origin = "http://127.0.0.1:" + port;
    server = spawn("python3", [taskScript, "serve", port], { cwd: ws, env: { ...ownHome(), BRIDGE_HOME: ws }, stdio: "ignore" });
    for (let i = 0; ; i++) {
      if (server.exitCode !== null || i > 100) throw Error("試験サーバーが起動しませんでした");
      try { if ((await fetch(origin + "/data.js")).ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    browser = await launch(["--autoplay-policy=no-user-gesture-required"]);
    const page = await browser.newPage({ viewport: { width: 1568, height: 846 }, locale: "ja-JP" });
    const errors = [], conflicts = [];   // conflicts: 保存の競合（409）。下で1回だけ、わざと起こす
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() !== "error" || /favicon/.test(m.text())) return; (/status of 409/.test(m.text()) ? conflicts : errors).push(m.text()); });
    page.setDefaultTimeout(10000);

    // 号のデータから期待値を控える。描画結果だけを見ていると、描画されなかった部品を見逃す。
    await page.addInitScript(() => {
      if (!location.pathname.startsWith("/pack-frame/trend-watch/")) return;
      Object.defineProperty(window, "TREND", {
        configurable: true,
        set(trend) {
          Object.defineProperty(window, "TREND", { value: trend, writable: true, enumerable: true, configurable: true });
          const register = trend.edition;
          trend.edition = function (edition) {
            window.trendTestEdition = {
              date: edition.date,
              stories: edition.stories.map(({ id, blocks, quiz }) => ({
                id,
                types: blocks.filter((b) => !b.watch).map(({ type, src }) => type === "video" && !src ? "videoLink" : type),
                quizAnswer: quiz?.answer,
              })),
            };
            return register.call(this, edition);
          };
        },
      });
    });
    await page.goto(origin + "/#/trend-watch");
    const fr = page.frameLocator('iframe[data-pack-frame="trend-watch"]');
    await fr.locator(".tw-cover").first().waitFor({ timeout: 45000 });   // the app and the frame load hundreds of files
    const covers = await fr.locator(".tw-cover").count();
    assert.ok(covers >= 3, "今日の記事が3件以上ある");
    await fr.locator(".tw-story h2").waitFor();
    const packFrame = page.locator('iframe[data-pack-frame="trend-watch"]');
    const desktopFrame = await packFrame.boundingBox();
    const desktopBottom = desktopFrame.y + desktopFrame.height;
    assert.ok(desktopBottom >= page.viewportSize().height - 24 && desktopBottom <= page.viewportSize().height,
      "PCでは記事の表示枠が画面下端付近まで届き、画面内に収まる");
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(shots, "trend-1-top.png") });

    // 記事を順に開き、載っている種類の部品が動くことを確かめる
    const seen = new Set();
    const frame = page.frames().find((f) => f.url().includes("/pack-frame/trend-watch/"));
    await packFrame.hover();
    await page.mouse.wheel(0, 10000);
    await frame.waitForFunction(() => {
      const scroller = document.scrollingElement;
      return scroller.scrollTop > 0 && scroller.scrollHeight - scroller.scrollTop <= scroller.clientHeight + 1;
    });
    await frame.evaluate(() => window.scrollTo(0, 0));
    const edition = await frame.evaluate(() => window.trendTestEdition);
    assert.equal(covers, edition.stories.length, "号にある記事がすべて表紙に並ぶ");
    const story = fr.locator(".tw-story");
    const checkImage = async (img) => {
      await img.scrollIntoViewIfNeeded();
      await frame.waitForFunction((el) => el.complete && el.naturalWidth > 0, await img.elementHandle());
    };
    for (const [i, { id, types, quizAnswer }] of edition.stories.entries()) {
      const key = `${edition.date}/${id}`;
      await fr.locator(".tw-cover").nth(i).click();
      assert.equal(await fr.locator(".tw-cover.on").count(), 1);
      assert.equal(await story.getAttribute("data-key"), key, "表紙から該当の記事を開ける");

      for (const type of new Set(types)) {
        assert.ok(Object.hasOwn(blockSelectors, type), `${key} の ${type} に対応する検査がある`);
        const expected = types.filter((t) => t === type).length;
        const rendered = await story.locator(`:scope > ${blockSelectors[type]}`).count();
        assert.equal(rendered, expected, `${key} の ${type} が ${expected} 個表示される`);
        seen.add(type);
      }
      const q = fr.locator(".tw-rail .pb-quiz");
      assert.equal(await q.count(), Number(quizAnswer !== undefined), `${key} のクイズが号のデータ通りに表示される`);
      for (const img of await story.locator(".pb-image > img").all()) await checkImage(img);
      for (const [j, cv] of (await story.locator("canvas.pb-3d").all()).entries()) {   // 立体: 描画とドラッグ
        await cv.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
        const ink = () => cv.evaluate((c) => { const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let k = 3; k < d.length; k += 4) if (d[k] > 40) n++; return n; });
        assert.ok(await ink() > 2000, "立体の図が描かれている");
        const hash = () => cv.evaluate((c) => c.toDataURL().length + ":" + c.toDataURL().slice(-80));
        const before = await hash(), box = await cv.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 6 }); await page.mouse.up();
        assert.notEqual(await hash(), before, "ドラッグで立体が回る");
        await cv.screenshot({ path: path.join(shots, `trend-3d-${i}-${j}.png`) });
      }
      for (const [j, sl] of (await story.locator(".pb-slides").all()).entries()) {
        await sl.scrollIntoViewIfNeeded();
        const slides = sl.locator(".pb-slide"), active = sl.locator(".pb-dots .on");
        for (let k = 0; k < await slides.count(); k++) {
          if (k) await sl.locator('[data-go="1"]').click();
          assert.equal(await active.getAttribute("data-to"), String(k), "スライドが順に進む");
          await slides.nth(k).waitFor();
          for (const img of await slides.nth(k).locator("img").all()) await checkImage(img);
        }
        await sl.focus(); await page.keyboard.press("ArrowLeft");
        assert.equal(await active.getAttribute("data-to"), String(await slides.count() - 2), "← で戻る");
        await sl.locator('[data-to="0"]').click();
        await sl.screenshot({ path: path.join(shots, `trend-slides-${i}-${j}.png`) });
      }
      for (const [j, figure] of (await story.locator(".pb-fig:has(> .pb-steps)").all()).entries()) {
        const stp = figure.locator(".pb-steps"); await stp.scrollIntoViewIfNeeded();
        const shown = () => stp.locator(".pb-art .show").count(), has = (c) => stp.evaluate((el, k) => el.classList.contains(k), c);
        const all = await shown(), chips = figure.locator("[data-step]");
        assert.ok(await has("poster"), "始めは再生ボタンを重ねて見せる");
        await stp.screenshot({ path: path.join(shots, `trend-steps-poster-${i}-${j}.png`) });
        assert.equal(await stp.locator(".pb-bar-seg").count(), await chips.count(), "再生バーが手順の数に分かれている");
        await chips.first().click(); assert.ok(await shown() < all, "最初の手順では図が少ない"); assert.ok(!(await has("poster")));
        await chips.last().click(); assert.equal(await shown(), all, "最後の手順で図がそろう");
        await stp.locator(".pb-bar-row [data-act=toggle]").click();   // 終わりからの再生は、最初に戻って進む
        await frame.waitForFunction((el) => el.classList.contains("playing"), await stp.elementHandle());
        assert.ok(await shown() < all, "再生は最初の手順から");
        await page.waitForTimeout(900); await stp.locator(".pb-bar-row [data-act=toggle]").click();
        assert.ok(!(await has("playing")), "止められる");
        assert.match(await stp.locator(".pb-bar-time").textContent(), /^0:0[0-9] \/ 0:\d\d$/);
        await stp.locator(".pb-bar-row [data-act=next]").click(); await stp.locator(".pb-bar-row [data-act=next]").click();
        await stp.focus(); await page.keyboard.press("f"); assert.ok(await has("theater"), "F で大きく表示");
        await page.keyboard.press("Escape"); assert.ok(!(await has("theater")), "Esc で戻る");
        await page.waitForTimeout(600); await figure.screenshot({ path: path.join(shots, `trend-steps-${i}-${j}.png`) });
      }
      for (const [j, mm] of (await story.locator(".pb-mermaid").all()).entries()) {
        await mm.scrollIntoViewIfNeeded(); await mm.locator("svg").waitFor({ timeout: 20000 });
        await mm.screenshot({ path: path.join(shots, `trend-mermaid-${i}-${j}.png`) });
      }
      for (const [j, pl] of (await story.locator(".pb-player.video").all()).entries()) {   // 動画: 再生と停止
        const v = pl.locator("video.pb-video");
        await v.scrollIntoViewIfNeeded();
        const h = await v.elementHandle();
        await frame.waitForFunction((el) => el.readyState >= 2 && el.duration > 1, h, { timeout: 20000 });
        await v.evaluate((el) => { el.muted = true; });
        await page.waitForTimeout(400); await pl.screenshot({ path: path.join(shots, `trend-video-poster-${i}-${j}.png`) });
        await pl.locator(".pb-player-big").click();
        await frame.waitForFunction((el) => !el.paused && el.currentTime > 0.3, h, { timeout: 20000 });
        assert.ok(await v.evaluate((el) => el.currentTime < 5), "最初から再生する");
        await pl.hover(); await page.waitForTimeout(300); await pl.screenshot({ path: path.join(shots, `trend-video-${i}-${j}.png`) });
        await pl.locator(".pb-bar-row [data-act=toggle]").click();
        assert.ok(await v.evaluate((el) => el.paused), "止められる");
        assert.match(await pl.locator(".pb-bar-time").textContent(), /^\d:\d\d \/ \d:\d\d$/);
      }
      for (const link of await story.locator(".pb-video-link").all()) {
        assert.match(await link.getAttribute("data-ref"), /^https:\/\//, "外部動画はリンクを表示する");
      }
      for (const [j, w] of (await story.locator(".pb-widget").all()).entries()) {
        await w.scrollIntoViewIfNeeded();
        await w.locator(":scope > :not(.pb-empty)").first().waitFor();
        const slider = w.locator('input[type="range"]').first(), result = w.locator(".pb-result");
        if (await slider.count() && await result.count() === 1) {
          const before = await result.textContent();
          await slider.evaluate((el) => { el.value = el.value === el.max ? el.min : el.max; el.dispatchEvent(new Event("input", { bubbles: true })); });
          assert.notEqual(await result.textContent(), before, "つまみを動かすと結果が変わる");
        }
        await w.screenshot({ path: path.join(shots, `trend-widget-${i}-${j}.png`) });
      }
      if (quizAnswer !== undefined) {
        await q.locator(".pb-choice").first().click();
        await q.locator(".pb-quiz-a").waitFor(); assert.equal(await q.locator(".pb-choice.ok").count(), 1, "正解が1つ示される");
        assert.equal(await q.locator(".pb-choice.ok").getAttribute("data-i"), String(quizAnswer), "号のデータ通りの正解が示される");
        seen.add("quiz");
      }
      await fr.locator(".tw-story h2").scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(shots, `trend-story-${i}.png`) });
    }

    // 学習ノートとつなぐ: 「学ぶ」を押したことばと、まちがえたクイズが学ぶリストに入り、コマンドで学習ノートの未整理の学びへ移る
    const storeFile = path.join(ws, "data/pack-store/trend-watch.json"), readStore = () => JSON.parse(fs.readFileSync(storeFile, "utf8"));
    const queued = page.waitForResponse((r) => r.url().endsWith("/api/pack-store") && (r.request().postData() || "").includes('"kind":"term"'));
    await fr.locator(".tw-terms .tw-learn").first().click(); await queued;
    assert.equal(await fr.locator(".tw-terms .tw-learn.on").count(), 1, "ことばの「学ぶ」が入る");
    const q1 = readStore(), wrong = Object.values(q1.quiz).filter((x) => !x.ok).length;
    assert.equal(q1.study.filter((x) => x.kind === "term").length, 1);
    assert.equal(q1.study.filter((x) => x.kind === "quiz").length, wrong, "まちがえたクイズは自動で学ぶリストに入る");
    assert.equal(await fr.locator("[data-study-card] .tw-study li").count(), q1.study.length, "学ぶリストに並ぶ");
    const sendStudy = (...args) => execFileSync("python3", [path.join(helpers, "study.py"), "send", ...args],
      { env: { ...ownHome(), BRIDGE_HOME: ws, TREND_TASKS: taskScript }, encoding: "utf8" });
    assert.match(sendStudy(), /自動保存はオフ/);
    assert.deepEqual(readStore().study, q1.study);
    assert.equal(fs.existsSync(path.join(ws, "data/learning/trend/inbox.md")), false);
    const sent = sendStudy("--manual");
    assert.match(sent, new RegExp("未整理の学びに " + q1.study.length + "件 残しました"));
    const inbox = fs.readFileSync(path.join(ws, "data/learning/trend/inbox.md"), "utf8");
    assert.equal((inbox.match(/^- \[ \] /gm) || []).length, q1.study.length, "学習ノートの未整理の学びに入る");
    assert.ok(inbox.includes("とは？") && inbox.includes("毎日のトレンド"));
    assert.equal(readStore().study.length, 0); assert.equal(readStore().studied.length, q1.study.length);
    // 画面が古い内容のまま保存しても、移した学ぶリストは戻らない（先に書き換えられていたら重ね直す）
    await fr.locator('.tw-voice [data-voice="tell"]').click();
    await fr.locator(".tw-terms .tw-learn.done").first().waitFor();
    const q2 = readStore();
    assert.equal(q2.study.length, 0, "学ぶリストは戻らない"); assert.equal(q2.studied.length, q1.study.length); assert.equal(Object.keys(q2.liked).length, 1);
    assert.match(execFileSync("python3", [path.join(helpers, "study.py")], { env: { ...ownHome(), BRIDGE_HOME: ws }, encoding: "utf8" }), /学ぶリスト 0件/);
    await fr.locator("[data-study-card]").scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, "trend-study.png") });

    // Reactions: the press above survived the conflict; then a reason, a line of one's own, the list of earlier stories and taking an answer back.
    const nowKey = await story.getAttribute("data-key"), voiceSaved = () => page.waitForResponse((r) => r.url().endsWith("/api/pack-store") && (r.request().postData() || "").includes('"voice"'));
    assert.equal(q2.voice[nowKey].r, "tell");
    let wait = voiceSaved(); await fr.locator('.tw-voice [data-voice="no"]').click(); await wait;
    wait = voiceSaved(); await fr.locator('.tw-voice [data-why="E"]').click(); await wait;
    wait = voiceSaved(); await fr.locator(".tw-voice [data-voice-note]").fill("前に聞いた話だった"); await fr.locator(".tw-voice [data-voice-note]").press("Enter"); await wait;
    const v1 = readStore(); assert.deepEqual({ ...v1.voice[nowKey], at: 0 }, { r: "no", why: "E", note: "前に聞いた話だった", at: 0 }); assert.equal(Object.keys(v1.liked).length, 0);
    await fr.locator(".tw-voice").scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, "trend-voice.png") });
    const earlier = fr.locator("[data-voice-card] li"), first = await earlier.first().locator("[data-voice]").first().getAttribute("data-key");
    assert.notEqual(first, nowKey);
    wait = voiceSaved(); await earlier.first().locator('[data-voice="tell"]').click(); await wait;
    assert.equal(readStore().voice[first].r, "tell"); assert.equal(await fr.locator(`[data-voice-card] [data-key="${first}"]`).count(), 0);
    await fr.locator("[data-voice-card]").scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(shots, "trend-voice-card.png") });
    const told = execFileSync("node", [path.join(helpers, "voice.cjs")], { env: { ...ownHome(), BRIDGE_HOME: ws }, encoding: "utf8" });
    assert.match(told, /反応 2件/); assert.match(told, /話したい 1・ふつう 0・いまひとつ 1/); assert.match(told, /もう知っていた 1/); assert.match(told, /「前に聞いた話だった」/);
    wait = voiceSaved(); await fr.locator('.tw-voice [data-voice="no"]').click(); await wait;
    assert.ok(!readStore().voice[nowKey], "pressing the same answer again takes it back");

    // 気になる → 保存先に残り、開き直しても残る。クイズの答えと既読も
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/pack-store") && (r.request().postData() || "").includes('"curious"'));
    await fr.locator(".tw-rail [data-curious]").first().click(); await saved;
    assert.equal(await fr.locator(".tw-rail .tw-chip.on").count(), 1);
    const store = JSON.parse(fs.readFileSync(path.join(ws, "data/pack-store/trend-watch.json"), "utf8"));
    assert.equal(store.curious.length, 1); assert.ok(Object.keys(store.read).length >= covers);
    assert.equal(Object.keys(store.quiz).length, edition.stories.filter((s) => s.quizAnswer !== undefined).length, "回答済みのクイズが保存される");
    await page.reload(); await fr.locator(".tw-cover").first().waitFor();
    assert.ok(await fr.locator(".tw-read").count() >= covers, "既読が残る");
    assert.equal(await fr.locator(".tw-more .tw-chip.keep").count(), 1, "気になるリストに残る");

    // 興味の地図: 中心 → テーマ → 記事 → 話題。話題を押すと「気になる」に入り、記事は地図から開け、新しいテーマを登録できる
    await fr.locator('[data-mode="map"]').click();
    await fr.locator('[data-period="all"]').click(); await fr.locator("svg.tm").waitFor();
    const editionStories = fr.locator(`.tm-story[data-node-story^="${edition.date}/"]`);
    assert.equal(await editionStories.count(), covers, "開いた号の記事が地図に載る");
    assert.equal(await editionStories.and(fr.locator(".read")).count(), covers, "読んだ記事は塗られる");
    assert.ok(await fr.locator(".tm-theme").count() >= 2, "テーマが並ぶ");
    const curiousFrom = `${edition.date}/${edition.stories.at(-1).id}`;
    await fr.locator(`.tm-story[data-node-story="${curiousFrom}"]`).click();
    const topics = fr.locator(`.tm-topic[data-from="${curiousFrom}"]`);
    assert.equal(await topics.and(fr.locator(".on")).count(), 1, "気になる話題が灯っている");
    await page.waitForTimeout(1200); await page.screenshot({ path: path.join(shots, "trend-map.png") });
    const lit = page.waitForResponse((r) => r.url().endsWith("/api/pack-store") && (r.request().postData() || "").includes('"curious"'));
    await topics.and(fr.locator(":not(.on)")).first().click(); await lit;
    assert.equal(await topics.and(fr.locator(".on")).count(), 2, "話題を押すと灯る");
    assert.equal(await fr.locator(".tm-under .tw-chip.keep").count(), 2, "気になるリストにも入る");
    await fr.locator(".tm-detail").getByRole("button", { name: "AI に聞く" }).waitFor();
    if (await fr.locator(".tm-theme.new").count()) {
      const name = await fr.locator(".tm-theme.new").first().getAttribute("data-node-theme");
      await fr.locator(".tm-theme.new").first().click();
      const themed = page.waitForResponse((r) => r.url().endsWith("/api/pack-store") && (r.request().postData() || "").includes('"themes"'));
      await fr.locator("[data-theme-toggle]").click(); await themed;
      assert.ok(JSON.parse(fs.readFileSync(path.join(ws, "data/pack-store/trend-watch.json"), "utf8")).themes.includes(name), "新しいテーマを登録できる");
      assert.equal(await fr.locator(`.tm-theme.new[data-node-theme="${name}"]`).count(), 0);
    }
    await editionStories.nth(1).focus(); await page.keyboard.press("Enter");   // キーでも選べる
    await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, "trend-map-selected.png") });
    await fr.locator(".tm-detail [data-open]").click();
    await fr.locator(".tw-story h2").waitFor(); assert.equal(await fr.locator(".tw-cover.on").count(), 1, "地図から記事を開ける");
    await page.setViewportSize({ width: 760, height: 900 }); await fr.locator('[data-mode="map"]').click(); await fr.locator("svg.tm").waitFor();
    const narrowFrame = await packFrame.boundingBox();
    const bottomNav = await page.locator(".sidebar").boundingBox();
    assert.ok(narrowFrame.y + narrowFrame.height <= bottomNav.y, "狭い画面では下部ナビの上に表示枠が収まる");
    await page.waitForTimeout(1200); await page.screenshot({ path: path.join(shots, "trend-map-narrow.png") });
    await page.setViewportSize({ width: 1440, height: 1000 }); await fr.locator('[data-mode="issue"]').click(); await fr.locator(".tw-sources a").first().waitFor();

    // 出典を押すと、本体の右のパネルにリンクが出る
    await fr.locator(".tw-sources a").first().click();
    await page.locator("#drawer a[href^='http']").waitFor();

    // 狭い幅でも崩れない
    await page.setViewportSize({ width: 760, height: 900 }); await page.waitForTimeout(400);
    const narrow = page.frames().find((f) => f.url().includes("/pack-frame/trend-watch/"));   // 開き直したので、枠を取り直す
    assert.ok(await narrow.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "横にはみ出さない");
    await page.screenshot({ path: path.join(shots, "trend-narrow.png") });

    // 今日の号が無いときの実ボタンは、作業フォルダの既存会話と分けて下書きを作る。
    if (await fr.locator("[data-make]").count()) {
      await page.evaluate(() => closeDrawer());
      await page.route("**/api/chat", route => {
        const body = route.request().postDataJSON();
        if (body?.message) throw Error("確認しただけでチャットを送信しました");
        return route.fulfill({json: {sessions: [], running: [], cli: true, limits: null}});
      });
      await page.evaluate(async () => {
        await chatWhenReady();
        Object.assign(CH.panes[CH.ap], {cur: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", draft: "別の作業の書きかけ", msgs: [{role: "user", text: "既存の会話"}]});
      });
      await page.setViewportSize({ width: 1568, height: 1000 });
      const before = page.url(), story = await fr.locator(".tw-story h2").elementHandle();
      await fr.getByRole("button", {name: "AI に作ってもらう", exact: true}).click();
      await page.locator("#screenChat .chat-input").waitFor();
      assert.equal(page.url(), before);
      assert.equal(await page.locator("dialog[open]").count(), 0);
      await page.evaluate(() => render(false));
      assert.ok(await story.evaluate(el => el.isConnected));
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(shots, "trend-request.png") });
      await page.waitForFunction(() => chatTa()?.value === "今日の「毎日のトレンド」を作ってください。");
      assert.deepEqual(await page.evaluate(() => ({
        session: CH.cur, project: CH.proj, previous: CH.panes.find(p => p.cur === "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb").draft,
      })), {session: null, project: "", previous: "別の作業の書きかけ"});
    }

    assert.deepEqual(errors, [], "画面のエラーや CSP に止められたものが無い");
    assert.equal(conflicts.length, 1, "保存の競合は、わざと起こした1回だけ");
    console.log("trend-watch: ok", [...seen].join(" "));
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(ws, { recursive: true, force: true });
  }
}
run().catch((e) => { console.error(e); process.exit(1); });
