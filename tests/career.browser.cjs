// node tests/career.browser.cjs <playwright-core> - <career パックのフォルダ> [年表の画像] [現在地の画像] [ロードマップの画像] [歩みの画像] [SWOTの画像] [会社比較の画像] [スキルの画像]
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { once } = require("node:events");
const { spawn } = require("node:child_process");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");
const checkCompanySearch = require("./career-companies.cjs");

async function run() {
  const core = path.resolve(__dirname, "..");
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "career-test-"));
  let server, browser;
  try {
    fs.cpSync(path.join(core, "template/workspace"), ws, {recursive: true});
    fs.cpSync(path.resolve(process.argv[4]), path.join(ws, "packs/career"), {recursive: true});
    fs.writeFileSync(path.join(ws, "data/packs.yaml"), JSON.stringify({enabled: [], catalogs: [], installed_official: []}));
    const profile = path.join(ws, "data/profile.yaml");
    fs.writeFileSync(profile, fs.readFileSync(profile, "utf8").replace("pack_welcome: true", "pack_welcome: false"));
    const probe = net.createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    server = spawn("python3", [path.join(core, "tools/tasks.py"), "serve", String(port)], {
      cwd: ws, env: {...ownHome(), BRIDGE_HOME: ws}, stdio: "ignore"
    });
    const origin = "http://127.0.0.1:" + port;
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      if (server.exitCode !== null) throw Error("試験サーバーが終了しました");
      try { const res = await fetch(origin + "/data.js"); await res.arrayBuffer(); ready = res.ok; } catch {}
      if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, "試験サーバーの起動");
    browser = await launch();
    const page = await browser.newPage({viewport: {width: 1300, height: 1420}, locale: "ja-JP", reducedMotion: "reduce", colorScheme: null});
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    page.setDefaultTimeout(5500);
    // the shell moves to the layout of the new width in steps: measure after that
    const resize = async size => { await page.setViewportSize(size); await page.waitForTimeout(400); };
    await page.goto(origin + "/#/packs?tab=installed");
    await page.locator('[data-pack="career"]').click();
    const [install] = await Promise.all([
      page.waitForResponse(res => res.url() === origin + "/api/packs" && res.request().method() === "POST", {timeout:60000}),
      page.locator("dialog.pk-confirm").getByRole("button", {name:"入れる"}).click()
    ]);
    assert.ok(install.ok(), "パックを有効にする応答 " + install.status());
    const careerNav = page.locator('#nav a[data-route="career"]');
    await careerNav.waitFor({timeout: 45000});   // the whole screen loads again after a pack is added
    await page.locator(".sidebar-dock").hover({position:{x:3,y:150}});
    await careerNav.click();
    assert.ok(fs.existsSync(path.join(ws, ".agents/skills/career/SKILL.md")));
    const frame = page.frameLocator('iframe[data-pack-frame="career"]');
    const button = name => frame.getByRole("button", {name, exact: true});
    // the tabs come in two groups (self-analysis, paths); only those of the open group are there
    const tab = value => ({click: async () => {
      const group = ["companies", "roadmap"].includes(value) ? "進路" : "自己分析", one = frame.locator(`#tabs [data-v="${value}"]`);
      if (!await one.count()) await frame.locator("#tabs [data-group]").filter({hasText: group}).click();
      await one.click();
    }});
    const storePath = path.join(ws, "data/pack-store/career.json");
    const saved = () => JSON.parse(fs.readFileSync(storePath, "utf8"));
    const until = async (check, message) => {
      for (let i = 0; i < 60; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
      assert.fail(message);
    };
    // A dialog's close event, which returns the focus, comes after the dialog is hidden
    const focused = async target => {
      for (let i = 0; i < 40; i++) { if (await target.evaluate(el => el === el.ownerDocument.activeElement)) return true; await page.waitForTimeout(50); }
      return false;
    };
    const closed = () => frame.locator("#editor").waitFor({state: "hidden"});
    const save = async () => { await button("保存").click(); await closed(); };
    async function addEvent(values) {
      await button("経験を追加").click();
      for (const [key, value] of Object.entries(values)) {
        const input = frame.locator("#" + key);
        if (key === "score") await input.selectOption(value);
        else await input.fill(value);
      }
      await save();
    }
    await frame.locator(".sheet.first").getByRole("button", {name:"経験を追加"}).waitFor();
    assert.equal(await frame.locator("body").evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
    const initialTheme = await page.locator("html").evaluate(el => getComputedStyle(el).colorScheme);
    const outside = () => page.locator('iframe[data-pack-frame="career"]').evaluate(el =>
      [getComputedStyle(el).backgroundColor, getComputedStyle(el.ownerDocument.body).color].join());
    const inside = () => frame.locator(".sheet").first().evaluate(el =>
      [getComputedStyle(el).backgroundColor, getComputedStyle(document.body).color].join());
    for (const theme of [initialTheme === "dark" ? "light" : "dark", initialTheme]) {
      const before = await inside();
      await page.keyboard.press("ControlOrMeta+k");
      await page.locator("#cmdk input").fill("theme");
      await page.getByRole("option", {name:"テーマ切替", exact:true}).click();
      await page.waitForFunction(theme => document.documentElement.dataset.theme === theme && !document.documentElement.matches(":active-view-transition"), theme);
      // the colours of the shell fade to the new theme: compare what both show now, not what the shell showed first
      let now;
      for (let i = 0; i < 40; i++) {
        now = [await inside(), await outside()];
        if (now[0] === now[1] && now[0] !== before) break;   // still equal, in the old colours: not changed yet
        await page.waitForTimeout(100);
      }
      assert.equal(now[0], now[1], theme);
      assert.notEqual(now[0], before, theme);
    }
    await tab("swot").click();
    assert.equal(await frame.locator(".swot-grid button").count(), 4);
    await button("機会を編集").click();
    await frame.locator("#quadrant-text").fill("社内の見学会で仕事を知れる。");
    await save();
    assert.equal(saved().personalSwot.o, "社内の見学会で仕事を知れる。");
    assert.equal(saved().targets.length, 0);
    await tab("timeline").click();
    await frame.getByText("まずは、よく覚えている", {exact: false}).waitFor();
    await button("経験を追加").click();
    await button("保存").click();
    await frame.getByRole("alert").getByText("年月と経験・出来事を入力してください。").waitFor();
    await button("閉じる").click();
    await addEvent({month:"2022-04", title:"問い合わせ窓口を担当", role:"サポート担当", note:"よくある質問を集めて、最初の案内を作った。", score:"3", skills:"ヒアリング、文書化"});
    await addEvent({month:"2023-06", title:"サービス改善の企画を担当", role:"企画チーム", note:"利用者の声を聞き、初回設定の手順を3つに絞った。", score:"5", reason:"提案の効果を利用者に聞けた", skills:"ヒアリング、企画"});
    await addEvent({month:"2024-04", title:"運用の引き継ぎ", score:"2", reason:"担当範囲が曖昧だった", skills:"文書化"});
    await addEvent({month:"2025-10", title:"新人の伴走を始めた", role:"チームリーダー", note:"週1回の相談を始め、新人が自分で判断できた場面を一緒に振り返った。", score:"4.5", reason:"人の成長を近くで見られた", skills:"育成、ヒアリング"});
    assert.equal(saved().events[3].score, 4.5);
    // 初版の保存形式で開き直す。追加項目がない既存利用者も同じ画面を使える。
    const legacy = saved();
    fs.writeFileSync(storePath, JSON.stringify({events:legacy.events, companies:legacy.companies, preserved:"旧データの追加項目"}));
    await page.reload();
    await frame.locator("[data-strength-choice]").first().waitFor();
    assert.equal(await frame.locator('.score-bar meter[value="4.5"]').count(), 1);
    assert.equal(saved().targets, undefined);
    assert.deepEqual(await frame.locator(".atlas-column b").allTextContents(), ["1", "1", "1", "1"]);
    assert.equal(await frame.locator(".atlas-totals b").first().innerText(), "4");
    // 進め方: 4件とも意欲が付いているので、次は強み。押すと選んでいる候補を下書きにする。
    const nextStep = frame.locator('.journey [aria-current="step"]');
    assert.match(await nextStep.innerText(), /強みを言葉にする/);
    await nextStep.click();
    assert.equal(await frame.locator("#strength-title").inputValue(), "ヒアリング");
    await button("閉じる").click();
    await tab("timeline").click();
    await frame.getByRole("heading", {name:"新人の伴走を始めた"}).waitFor();
    assert.equal(await frame.locator("#plot circle").count(), 4);
    assert.equal(await frame.locator(".entry h3").first().innerText(), "新人の伴走を始めた");
    const curve = frame.locator("#plot .mot-curve");
    const geometry = await curve.evaluate(path => {
      const dots = [...path.ownerSVGElement.querySelectorAll("circle")].map(c => ({x:c.cx.baseVal.value, y:c.cy.baseVal.value}));
      const length = path.getTotalLength();
      const atX = x => {
        let lo = 0, hi = length;
        for (let i = 0; i < 24; i++) {
          const mid = (lo + hi) / 2;
          if (path.getPointAtLength(mid).x < x) lo = mid;
          else hi = mid;
        }
        return path.getPointAtLength((lo + hi) / 2).y;
      };
      const hits = dots.every(p => Math.abs(atX(p.x) - p.y) < 0.05);
      const bounded = dots.slice(1).every((b, i) => {
        const a = dots[i];
        for (let n = 1; n < 12; n++) {
          const y = atX(a.x + n / 12 * (b.x - a.x));
          if (y < Math.min(a.y, b.y) - 0.01 || y > Math.max(a.y, b.y) + 0.01) return false;
        }
        return true;
      });
      const [a,b] = dots;
      const curved = Math.abs(atX(a.x + (b.x-a.x)/4) - (a.y + (b.y-a.y)/4)) > 1;
      return {hits, bounded, curved};
    });
    assert.deepEqual(geometry, {hits:true, bounded:true, curved:true});
    if (process.argv[5]) await frame.locator(".motivation").screenshot({path: process.argv[5]});

    await addEvent({month:"2025-10", title:"相談記録の見直し", score:"2"});
    await addEvent({month:"2025-11", title:"新しい取り組み"});
    // 経験1件が1つの点。未入力は仮の位置（3）に置く。
    assert.equal(await frame.locator("#plot circle").count(), 6);
    assert.equal(await frame.locator("#plot .mot-provisional").count(), 1);
    const reviewPoint = frame.locator('#plot [aria-label="2025年10月 相談記録の見直し"]');
    assert.equal(await reviewPoint.getAttribute("aria-valuenow"), "2");
    await reviewPoint.focus();
    await page.keyboard.press("Enter");
    assert.equal(await frame.locator("#chart-experiences [data-evidence]").count(), 1);
    await frame.locator("#chart-experiences [data-evidence]").first().click();
    await button("この経験から強みを登録").click();
    assert.equal(await frame.locator("#evidence-options input:checked").count(), 1);
    await button("閉じる").click();
    // 仮の点を上へドラッグすると、その高さの意欲で保存する。
    const fresh = () => saved().events.find(e => e.title === "新しい取り組み");
    const freshDot = frame.locator('#plot [aria-label="2025年11月 新しい取り組み"] circle');
    const box = await freshDot.boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy - 31, {steps: 4});
    await page.mouse.move(cx, cy - 46.5, {steps: 4});
    await frame.locator('#plot [aria-label="2025年11月 新しい取り組み"].mot-dragging[aria-valuenow="4.5"]').waitFor();
    assert.equal(fresh().score, null);
    await page.mouse.up();
    await until(() => fresh().score === 4.5, "ドラッグした高さを0.5刻みで保存する");
    await frame.locator('#plot [aria-label="2025年11月 新しい取り組み"]:not(.mot-dragging)[aria-valuenow="4.5"]').waitFor();
    assert.equal(await frame.locator("#plot .mot-provisional").count(), 0);
    await frame.locator(".entry").filter({hasText:"新しい取り組み"}).getByText(/意欲 4\.5 \/ 5/).waitFor();
    // 保存中に続けて押しても、1回につき0.5動く。
    const freshPoint = frame.locator('#plot [aria-label="2025年11月 新しい取り組み"]');
    await freshPoint.focus();
    await freshPoint.evaluate(point => {
      for (let i = 0; i < 2; i++) point.dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowDown", bubbles:true}));
    });
    await until(() => fresh().score === 3.5, "↓を2回押すと4.5から3.5になる");
    await frame.locator('#plot [aria-label="2025年11月 新しい取り組み"][aria-valuenow="3.5"]').waitFor();
    await button("新しい取り組みを編集").click();
    assert.equal(await frame.locator("#score").inputValue(), "3.5");
    await button("閉じる").click();
    await tab("skills").click();
    // スキルは現在地の表と別の形（回数と時期の一覧）で見せる。
    assert.equal(await frame.locator(".atlas").count(), 0);
    const skill = frame.locator('[data-skill="ヒアリング"]');
    await skill.focus();
    await page.keyboard.press("Enter");
    const skillDetail = frame.locator("#skill-detail");
    const trail = frame.locator("#atlas-evidence");
    assert.equal(await skillDetail.locator("li").count(), 3);
    await skillDetail.getByRole("button", {name:/問い合わせ窓口を担当/}).click();
    assert.match(await frame.locator("#evidence-body").innerText(), /よくある質問を集めて/);
    await button("経歴を編集").click();
    await frame.locator("#role").fill("窓口担当");
    await save();
    assert.equal(saved().events[0].role, "窓口担当");
    await tab("companies").click();
    await button("会社を追加").click();
    await frame.locator("#name").fill("見本工房");
    await frame.locator("#interest").fill("利用者の声を聞ける");
    await frame.locator("#question").fill("企画担当が利用者と話す場はあるか");
    await save();
    await checkCompanySearch({page, frame, button, tab, save, storePath, saved});
    await button("見本工房").click();
    await button("AIと質問を考える").click();
    await page.getByRole("button", {name:"下書きに追加"}).click();
    await frame.getByText("チャットの下書きに追加しました", {exact:true}).waitFor();
    const draft = await page.evaluate(() => CH.panes[CH.ap].draft);
    assert.match(draft, /見本工房/);
    assert.match(draft, /配属や研修/);
    await page.locator("#screenChat [data-screen-fold]").click();
    await tab("timeline").click();
    await button("AIと振り返る").click();
    await page.getByRole("button", {name:"キャンセル"}).click();
    assert.equal(await page.evaluate(() => CH.panes[CH.ap].draft), draft);

    await button("問い合わせ窓口を担当を編集").click();
    const changed = saved();
    changed.events[0].role = "別画面の入力";
    fs.writeFileSync(storePath, JSON.stringify(changed));
    await frame.locator("#role").fill("古い画面の入力");
    await button("保存").click();
    await frame.getByText("別の画面でこの記録が変わりました。", {exact:false}).waitFor();
    assert.equal(saved().events[0].role, "別画面の入力");
    await button("閉じる").click();
    await button("新しい取り組みを編集").click();
    await button("削除").click();
    await button("削除を確定").click();
    await closed();
    assert.ok(!saved().events.some(e => e.title === "新しい取り組み"));
    await tab("current").click();
    await button("AIに候補を相談").click();
    await page.getByRole("button", {name:"下書きに追加"}).click();
    await frame.getByText("チャットの下書きに追加しました", {exact:true}).waitFor();
    assert.match(await page.evaluate(() => CH.panes[CH.ap].draft), /取り込めるJSON/);
    await page.locator("#screenChat [data-screen-fold]").click();
    const eventIds = saved().events.slice(0, 2).map(e => e.id);
    await button("強みを登録").click();
    await frame.locator("#import-box summary").click();
    await frame.locator("#ai-json").fill(JSON.stringify({title:"テスト候補", evidenceIds:["ない経験"]}));
    await button("入力欄に反映").click();
    assert.match(await frame.locator("#feedback").innerText(), /この年表/);
    const proposal = {title:"利用者の困りごとを聞き、手順を改善する", condition:"改善の手応えを利用者から直接聞ける。", evidenceIds:eventIds};
    await frame.locator("#ai-json").fill(JSON.stringify(proposal));
    await button("入力欄に反映").click();
    await save();
    assert.equal(saved().strengths.length, 1);
    assert.equal(saved().preserved, "旧データの追加項目");
    // 強みを登録したら、現在地は強み・役割を先に、歩みの表を後に置く。
    assert.equal(await frame.locator(".position").evaluate(el => Boolean(el.compareDocumentPosition(el.ownerDocument.querySelector(".atlas")) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
    assert.match(await frame.locator('.journey [aria-current="step"]').innerText(), /役割を決める/);
    assert.equal(await frame.locator(".position [data-evidence]").count(), 2);
    const evidence = frame.locator(".position [data-evidence]").first();
    await evidence.click();
    await frame.getByRole("dialog", {name:"サービス改善の企画を担当"}).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await focused(evidence), true);

    await frame.locator(".examples summary").click();
    await button("企画・調査担当").click();
    await frame.locator("#target-company").selectOption({label:"見本工房"});
    await frame.locator("#target-match").fill("問い合わせを集め、初回設定の手順を3つに絞った。");
    await frame.locator("#target-gap").fill("誰に何を聞くかを、自分で決めた経験はあるか。");
    await frame.locator("#swot-fields summary").click();
    await frame.locator("#target-s").fill("聞き取った困りごとから改善案を作れる。");
    await frame.locator("#target-w").fill("調査の設計は経験を確認したい。");
    await frame.locator("#target-o").fill("次の改善企画で利用者に話を聞ける。");
    await frame.locator("#target-t").fill("調査に使える期間が短い。");
    await frame.locator("#target-goal").fill("調査から改善案までを担当する");
    await frame.locator("#target-next").fill("当時の企画メモで、自分が決めた質問とその理由を探す。");
    await save();
    const roleId = saved().targets[0].id;
    assert.equal(saved().targets[0].strengthId, saved().strengths[0].id);
    await tab("companies").click();
    await button("見本工房").click();
    await button("企画・調査担当の現在地を見る").click();
    assert.match(await frame.locator(".role-heading h3").innerText(), /見本工房/);
    await frame.locator(".swot summary").click();
    assert.match(await frame.locator(".swot-grid").innerText(), /調査に使える期間が短い/);
    await frame.locator(".swot summary").click();
    await frame.locator("[data-source]").click();
    await page.locator('#drawer a[href="https://shigoto.mhlw.go.jp/User/Occupation/Detail/434"]').waitFor();
    await page.locator("#drawer [data-doc-close]").click();
    if (process.argv[6]) await frame.locator(".position").screenshot({path:process.argv[6]});

    await frame.locator(".swot summary").click();
    await button("SWOT画面で見る").click();
    assert.match(await frame.locator("#swot-picker > button").innerText(), /企画・調査担当/);
    assert.equal(await frame.locator(".swot-grid tbody tr").count(), 2);
    assert.equal(await frame.locator(".swot-grid tbody tr").first().locator("button").count(), 2);
    if (process.argv[9]) await frame.locator(".swot-card").screenshot({path:process.argv[9]});
    await button("脅威を編集").click();
    await frame.locator("#quadrant-text").fill("調査期間が短い。\n対象者の予定が重なる。");
    await save();
    assert.match(saved().targets[0].t, /短い。\n対象者/);
    await frame.locator("#swot-picker > button").click();
    await frame.getByRole("option", {name:"自分のキャリア", exact:true}).click();
    assert.equal(await frame.locator(".swot-prompt").count(), 4, "旧データには自分全体の回答はない");
    await button("強みを編集").click();
    const simultaneous = saved();
    simultaneous.personalSwot = {o:"別画面からの機会"};
    fs.writeFileSync(storePath, JSON.stringify(simultaneous));
    await frame.locator("#quadrant-text").fill("状況を整理して相手に伝えられる。");
    await save();
    assert.equal(saved().personalSwot.o, "別画面からの機会");
    assert.equal(saved().targets[0].s, "聞き取った困りごとから改善案を作れる。");
    await resize({width:390, height:844});
    const bounds = await frame.locator(".swot-cell").evaluateAll(cells => cells.map(el => {
      const r = el.getBoundingClientRect();
      return {left:r.left, top:r.top, right:r.right, width:r.width};
    }));
    assert.equal(bounds[0].top, bounds[1].top);
    assert.equal(bounds[0].left, bounds[2].left);
    assert.ok(bounds[2].top > bounds[0].top && bounds[1].left >= bounds[0].right);
    assert.ok(bounds.every(r => r.width > 75));
    await button("強みを編集").click();
    const conflict = saved();
    conflict.personalSwot.s = "別画面からの強み";
    fs.writeFileSync(storePath, JSON.stringify(conflict));
    await frame.locator("#quadrant-text").fill("この画面での変更");
    await button("保存").click();
    await frame.locator("#feedback").getByText(/別の画面でこのマス/).waitFor();
    assert.equal(saved().personalSwot.s, "別画面からの強み");
    await button("閉じる").click();
    await page.reload();
    await tab("swot").click();
    assert.match(await frame.locator(".swot-grid").innerText(), /別画面からの強み/);
    await resize({width:1300, height:1420});
    await tab("current").click();
    await button("役割・求人を追加").click();
    await frame.locator("#target-title").fill("業務改善担当");
    await frame.locator("#target-url").fill("例");
    await button("保存").click();
    assert.match(await frame.locator("#feedback").innerText(), /URL/);
    await frame.locator("#target-url").fill("https://example.org/jobs/improvement");
    await save();
    await frame.locator("#role-picker button").first().click();
    await frame.getByRole("option", {name:/企画・調査担当/}).click();
    assert.match(await frame.locator(".role-heading h3").innerText(), /見本工房/);
    await button("この一手をロードマップへ").click();
    assert.equal(await frame.locator("#step-check").inputValue(),"誰に何を聞くかを、自分で決めた経験はあるか。");
    await frame.locator("#step-due").fill("2027-01-15");
    await frame.locator("#step-status").selectOption("active");
    await save();
    await frame.locator(".step-card").waitFor();
    assert.equal(saved().steps.length, 1);
    assert.equal(saved().steps[0].targetId, roleId);
    await button("一手を追加").click();
    await frame.locator("#step-action").fill("次の改善企画で利用者に聞く質問を一つ作る。");
    await frame.locator("#step-due").fill("2027-01-29");
    await frame.locator("#step-check").fill("質問への回答から改善点を一つ見つけられるか。");
    await save();
    assert.deepEqual(await frame.locator(".step-date span").allTextContents(), ["2027-01-15","2027-01-29"]);
    if (process.argv[7]) await frame.locator("main").screenshot({path:process.argv[7]});
    await page.reload();
    await tab("roadmap").click();
    await frame.locator(".step-card").first().getByRole("button", {name:"進捗・振り返りを記録"}).click();
    await frame.locator("#step-status").selectOption("done");
    await frame.locator("#step-result").fill("利用者を選んだ理由をメモから説明できた。");
    await save();
    assert.equal(await frame.locator("progress").getAttribute("value"), "1");
    assert.match(await frame.locator('.step-card[data-state="done"]').innerText(), /メモから説明できた/);
    await frame.locator("[data-role-reference]").first().click();
    await button("ロードマップで見る（完了）").waitFor();
    assert.equal(await frame.locator("[data-plan]").count(),0);
    await resize({width: 390, height: 844});
    const overflows = await frame.locator("body").evaluate(body => body.scrollWidth > document.documentElement.clientWidth + 1);
    assert.equal(overflows, false, "スマホ幅に収まる");
    await frame.locator(".evidence-row").first().click();
    await button("閉じる").click();
    await button("役割を編集").click();
    await button("削除").click();
    await button("削除を確定").click();
    await closed();
    assert.equal(saved().steps.length,2);
    assert.equal(saved().steps[0].targetId,"");
    assert.equal(saved().steps[0].roleLabel,"企画・調査担当");
    await tab("roadmap").click();
    assert.match(await frame.locator(".step-card").first().innerText(), /企画・調査担当/);

    // 意欲の入力がなく、期間やスキルの数が大きく異なる既存の年表を表示する。
    const examples = [
      ["2006-04", "書店の売場を担当", "販売スタッフ", []],
      ["2008-09", "読書会を始めた", "販売スタッフ", ["企画", "進行"]],
      ["2016-04", "地域イベントの担当に異動", "企画担当", []],
      ["2017-10", "来場者の声を調べた", "企画担当", ["聞き取り", "分析"]],
      ["2018-06", "地域の店舗と展示を企画", "企画担当", ["企画", "調整"]],
      ["2020-03", "オンラインの相談窓口を立ち上げた", "運営担当", ["聞き取り", "業務設計"]],
      ["2021-08", "問い合わせ対応を引き継いだ", "運営担当", ["文書化"]],
      ["2022-04", "新サービスの試作を担当", "サービス企画", ["企画", "試作"]],
      ["2023-02", "利用者と試作品を検証", "サービス企画", ["聞き取り", "分析"]],
      ["2024-06", "チームで改善計画を作成", "企画リーダー", ["企画", "調整", "進行"]],
      ["2025-03", "新メンバーの研修を設計", "企画リーダー", ["育成", "文書化"]],
      ["2026-02", "窓口の声を開発に届けた", "企画リーダー", ["聞き取り", "調整"]],
      ["2026-06", "若手に調査を引き継いだ", "企画リーダー", ["育成", "分析"]],
      ["2026-10", "利用者と次の企画を立てた", "サービス責任者", ["企画", "聞き取り"]]
    ].map(([month,title,role,skills], i) => ({id:"sample-" + i, month, title, role, skills, score:null, note:"", reason:""}));
    const replaceEvents = async events => {
      const raw = JSON.stringify({events, companies:[]});
      fs.writeFileSync(storePath, raw);
      await page.reload({waitUntil:"domcontentloaded"});
      await frame.locator("#atlas-title").waitFor();
      return raw;
    };
    await resize({width:1300, height:1100});
    const exampleBook = await replaceEvents(examples);
    assert.deepEqual(await frame.locator(".atlas-column b").allTextContents(), ["2", "4", "5", "3"]);
    assert.equal(await frame.locator(".atlas-empty-bar").count(), 1);
    assert.deepEqual(await frame.locator(".atlas-totals b").allTextContents(), ["14", "6"]);
    assert.equal(await frame.locator("#atlas-mode").count(), 0);
    assert.equal(await trail.locator("li").count(), 3);
    const firstRole = button("販売スタッフ、2006年〜2010年、経験2件");
    await firstRole.waitFor();
    if (process.argv[8]) await frame.locator(".atlas").screenshot({path:process.argv[8]});
    await firstRole.click();
    assert.equal(await trail.locator("li").count(), 2);
    await button("2021年〜2025年の経験5件").click();
    assert.equal(await trail.locator("[data-evidence]:visible").count(), 3);
    await trail.locator("summary").click();
    assert.equal(await trail.locator("[data-evidence]:visible").count(), 5);
    await button("2006年〜2010年の経験2件").click();
    const untagged = trail.getByRole("button", {name:/書店の売場を担当/});
    await untagged.click();
    await frame.getByRole("dialog", {name:"書店の売場を担当"}).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await focused(untagged), true);
    await button("スキルの棚卸し（9種類）").click();
    assert.equal(await frame.locator(".skill-row").count(), 9);
    await frame.locator('[data-skill="文書化"]').click();
    assert.equal(await skillDetail.locator("li").count(), 2);
    await frame.locator("#skill-sort > button").click();
    await frame.getByRole("option", {name:"最近使った順"}).click();
    assert.equal(await frame.locator(".skill-recent").first().innerText(), "2026年10月");
    if (process.argv[11]) await frame.locator(".skills").screenshot({path:process.argv[11]});
    // 1件だけのスキルは強みの候補にせず、その経験を根拠にした入力を開く。
    await frame.locator('[data-skill="試作"]').click();
    await button("強みとして整理").click();
    assert.equal(await frame.locator("#strength-title").inputValue(), "試作");
    assert.equal(await frame.locator("#evidence-options input:checked").count(), 1);
    await button("閉じる").click();
    await resize({width:390, height:844});
    await frame.locator('[data-skill="育成"]').click();
    assert.equal(await skillDetail.locator("li b").first().innerText(), "若手に調査を引き継いだ");
    // スマホ幅では詳細が一覧の下に回るので、選ぶと詳細が見える位置まで送る。
    await resize({width:390, height:420});
    const topSkill = frame.locator("[data-skill]").first();
    await topSkill.evaluate(el => el.scrollIntoView({block:"start"}));
    await topSkill.dispatchEvent("click");
    const shown = await skillDetail.boundingBox();
    assert.ok(shown.y < 420 && shown.y + shown.height > 0, "選んだスキルの詳細が画面に入る");
    await resize({width:390, height:844});
    await frame.locator('[data-skill="育成"]').click();
    assert.equal(await frame.locator("body").evaluate(body => body.scrollWidth > body.ownerDocument.documentElement.clientWidth + 1), false);
    await button("強みとして整理").click();
    assert.equal(await frame.locator(".strength-title").innerText(), "育成");
    assert.equal(await frame.locator("body").evaluate(body => body.scrollWidth > body.ownerDocument.documentElement.clientWidth + 1), false);
    await tab("timeline").click();
    assert.equal(await frame.locator("#plot .mot-provisional").count(), 14);
    assert.equal(await frame.locator("#plot circle").count(), 14);
    assert.equal(await frame.locator("#plot .mot-curve").count(), 1);
    assert.equal(await frame.locator(".entry").count(), 14);
    await tab("current").click();
    await frame.locator("#strength-picker > button").click();
    await frame.getByRole("option", {name:"育成", exact:true}).click();
    assert.equal(await frame.locator(".strength-title").innerText(), "育成");
    assert.equal(fs.readFileSync(storePath, "utf8"), exampleBook, "図を読む操作で経歴を書き換えない");
    // 既にある名前に変えるとまとめ、同じ経験の重複は1つにする。
    await resize({width:1300, height:1100});
    await tab("skills").click();
    await frame.locator('[data-skill="試作"]').click();
    await button("名前を変える・まとめる").click();
    await frame.locator("#skill-new").fill("企画");
    await button("変更").click();
    await frame.locator("#skill-dialog").waitFor({state:"hidden"});
    assert.equal(await frame.locator(".skill-row").count(), 8);
    assert.deepEqual(saved().events.find(e => e.id === "sample-7").skills, ["企画"]);
    assert.equal(await frame.locator('[data-skill="企画"]').getAttribute("aria-pressed"), "true");
    await frame.locator('[data-skill="業務設計"]').click();
    await button("名前を変える・まとめる").click();
    await frame.locator("#skill-new").fill("業務の設計");
    await page.keyboard.press("Enter");
    await frame.locator('[data-skill="業務の設計"]').waitFor();
    assert.equal(await frame.locator('[data-skill="業務設計"]').count(), 0);
    await button("AIとまとめ方を相談").click();
    await page.getByRole("button", {name:"下書きに追加"}).click();
    await frame.getByText("チャットの下書きに追加しました", {exact:true}).waitFor();
    assert.match(await page.evaluate(() => CH.panes[CH.ap].draft), /まとめた名前/);
    await page.locator("#screenChat [data-screen-fold]").click();

    const solo = {...examples[0], month:"2025-12", skills:[]};
    await replaceEvents([solo]);
    assert.equal(await frame.locator(".atlas-bar").count(), 1);
    assert.deepEqual(await frame.locator(".atlas-totals b").allTextContents(), ["1", "1"]);
    await button("2025年12月の経験1件").click();
    assert.equal(await trail.locator("li").count(), 1);
    // 役割がまだ無いロードマップから、現在地に戻れる。
    await tab("roadmap").click();
    await button("先に現在地で役割を決める").click();
    await frame.locator("#atlas-title").waitFor();
    const tagged = {...examples[1], month:"2026-01", skills:["Q&A", "Q&A"]};
    await replaceEvents([solo, tagged, {...examples[2], month:"2026-01", skills:["Q&A"]}]);
    await tab("skills").click();
    assert.equal(await frame.locator(".skill-row").count(), 1);
    assert.match(await frame.locator('[data-skill="Q&A"]').getAttribute("aria-label"), /経験2件/);
    assert.equal(await frame.locator("#skill-detail li").count(), 2);

    // 同月の経験も個別に付け、未入力・理由・無関係な同時編集を保つ。
    const ratingEvents = [
      {...examples[0], month:"2025-01", score:4},
      {...examples[1], month:"2025-02", score:null, reason:"話を聞いて進め方を変えられた。"},
      {...examples[2], month:"2025-03", score:2},
      {...examples[3], month:"2025-03", score:null}
    ];
    await replaceEvents(ratingEvents);
    await tab("timeline").click();
    assert.equal(await frame.locator("#plot circle").count(), 4);
    assert.equal(await frame.locator("#plot .mot-provisional").count(), 2);
    const february = frame.locator('[data-chart-event="sample-1"]');
    await february.focus();
    await page.keyboard.press("Space");
    const rating = frame.locator('[data-rate-event="sample-1"]');
    await rating.click();
    assert.equal(await frame.locator("#rating-reason").inputValue(), ratingEvents[1].reason);
    await frame.locator('#rating-options input[value="4.5"]').check();
    const alongside = saved();
    alongside.events[1].note = "別画面で書いた成果";
    fs.writeFileSync(storePath, JSON.stringify(alongside));
    await save();
    assert.equal(saved().events[1].score, 4.5);
    assert.equal(saved().events[1].note, "別画面で書いた成果");
    assert.equal(saved().events[1].reason, ratingEvents[1].reason);
    assert.equal(await frame.locator("#plot .mot-provisional").count(), 1);
    assert.equal(await focused(rating), true);
    await button("未入力の経験へ →").click();
    const visitor = frame.locator('[data-chart-event="sample-3"]');
    assert.equal(await focused(visitor), true);
    await page.keyboard.press("ArrowUp");
    await until(() => saved().events[3].score === 3.5, "仮の3から↑で3.5");
    await frame.locator('[data-chart-event="sample-3"][aria-valuenow="3.5"]').waitFor();
    assert.equal(await frame.locator("#plot .mot-provisional").count(), 0);
    await frame.locator('[data-rate-event="sample-3"]').click();
    await frame.locator('#rating-options input[value="0"]').check();
    await save();
    assert.equal(saved().events[3].score, null);
    assert.equal(await visitor.getAttribute("aria-valuetext"), "意欲 3（仮）");
    await frame.locator('[data-rate-event="sample-3"]').click();
    await frame.locator('#rating-options input[value="5"]').check();
    const competingRating = saved();
    competingRating.events[3].score = 1;
    fs.writeFileSync(storePath, JSON.stringify(competingRating));
    await button("保存").click();
    await frame.locator("#feedback").getByText(/別の画面で意欲/).waitFor();
    assert.equal(saved().events[3].score, 1);
    await page.keyboard.press("Escape");
    await page.reload();
    await tab("timeline").click();
    assert.equal(await frame.locator('[data-chart-event="sample-3"]').getAttribute("aria-valuenow"), "1");
    // 0.5刻みのボタンで保存し、同じ数字をもう一度押すと未入力に戻す。
    await frame.locator('[data-chart-event="sample-0"]').focus();
    await page.keyboard.press("Enter");
    const quick = frame.locator('[data-quick-rate="sample-0"][data-score="2.5"]');
    assert.equal(await frame.locator("[data-quick-rate]").count(), 9);
    await resize({width:390, height:844});
    assert.equal(await frame.locator(".mot-quick").evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await quick.click();
    await quick.and(frame.locator('[aria-pressed="true"]')).waitFor();
    assert.equal(saved().events[0].score, 2.5);
    assert.equal(saved().events[0].reason, "");
    await quick.click();
    await quick.and(frame.locator('[aria-pressed="false"]')).waitFor();
    assert.equal(saved().events[0].score, null);
    const spaced = [3,3,4,5,null,4,2,null,1].map((score, i) =>
      ({...examples[i], month:"2026-" + String(i + 1).padStart(2, "0"), score}));
    await replaceEvents(spaced);
    await tab("timeline").click();
    const spans = await frame.locator("#plot").evaluate(plot => {
      const curves = plot.querySelectorAll(".mot-curve");
      const markers = [...plot.querySelectorAll("circle")].map(p => ({x:p.cx.baseVal.value,y:p.cy.baseVal.value}));
      const bounds = [...curves].map(p => [p.getPointAtLength(0).x, p.getPointAtLength(p.getTotalLength()).x]);
      return {
        range:bounds.map(([left,right]) => markers.filter(m => m.x >= left-0.01 && m.x <= right+0.01).length),
        plateau:Math.abs(curves[0].getPointAtLength((markers[1].x-markers[0].x)/2).y - markers[0].y) < 0.01
      };
    });
    assert.deepEqual(spans, {range:[9], plateau:true}, "同じ点数は水平のまま、未入力も仮の位置を通る1本の線にする");
    assert.equal(await frame.locator("#plot .mot-provisional").count(), 2);
    assert.deepEqual(errors, []);
    console.log("OK: career — 補間曲線・ドラッグで意欲・仮の位置・就活／転職の会社比較・選考予定・旧メモ・求人と現在地・スマホ幅・編集競合・SWOT・ロードマップ");
  } finally {
    await browser?.close();
    if (server && server.exitCode === null) {
      const ended = once(server, "exit");
      server.kill();
      await ended;
    }
    fs.rmSync(ws, {recursive:true, force:true});
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
