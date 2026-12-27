// node tests/body-make.browser.cjs <playwright-core> <テスト専用Chromium または -> [紹介画像] [スマホ幅のモデル画像]
// 実際のパック・APIを使い、一時ワークスペースだけに架空の計測値を保存する。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const {once} = require("node:events");
const {spawn} = require("node:child_process");
const launch = require("./browser-launch.cjs");
const { ownHome } = require("./own-home.cjs");

const waitFor = async predicate => {
  for (let i=0;i<100;i++) {if (await predicate()) return; await new Promise(resolve => setTimeout(resolve,80));}
  throw Error("画面の更新が時間内に完了しませんでした");
};

(async () => {
  const core = path.resolve(__dirname,"..");
  const ws = fs.mkdtempSync(path.join(os.tmpdir(),"body-make-test-"));
  let server, browser;
  try {
    fs.cpSync(path.join(core,"template/workspace"),ws,{recursive:true});
    fs.writeFileSync(path.join(ws,"data/packs.yaml"),JSON.stringify({installed_official:["body-make"],enabled:[],catalogs:[]}));
    const probe = net.createServer().listen(0,"127.0.0.1");
    await once(probe,"listening");
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    server = spawn("python3",[path.join(core,"tools/tasks.py"),"serve",String(port)],{cwd:ws,env:{...ownHome(),BRIDGE_HOME:ws},stdio:"ignore"});
    await waitFor(async () => {try {const response = await fetch(origin + "/packs.js"); await response.arrayBuffer(); return response.ok;} catch {return false;}});
    browser = await launch();
    const page = await browser.newPage({viewport:{width:1340,height:1040},reducedMotion:"reduce",locale:"ja-JP"});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(origin + "/#/body-make");
    const main = page.locator(".bm-app"), dialog = page.locator("dialog.bm-editor");
    const add = () => main.getByRole("button",{name:"計測を記録",exact:true}).click();
    const save = async () => {await dialog.getByRole("button",{name:"保存",exact:true}).click(); await dialog.waitFor({state:"detached"});};
    const close = async () => {await dialog.getByRole("button",{name:"閉じる",exact:true}).click(); await dialog.waitFor({state:"detached"});};
    const input = name => dialog.locator(`[name="${name}"]`);
    const part = key => main.locator(`[data-bm-part="${key}"]`);
    const selection = async (key,val) => {
      const box = main.locator(`.bm-pick[data-bm-menu="${key}"]`);   // 部品の選ぶメニュー（DSUI.pick）
      await box.locator(".ds-pick-btn").click();
      await box.locator(`.ds-pick-opt[data-v="${val}"]`).click();
    };
    const day = await page.evaluate(() => BodyMetrics.today());
    const shift = n => new Date(Date.parse(day+"T00:00:00Z") - n*86400000).toISOString().slice(0,10);
    const dir = path.join(ws,"data/pack-store/body-make/group-days");
    const stored = date => JSON.parse(fs.readFileSync(path.join(dir,date+".json"),"utf8"));

    await main.getByText("参考モデル",{exact:true}).waitFor();
    assert.equal(fs.existsSync(dir),false);
    await add();
    await dialog.getByRole("button",{name:"保存",exact:true}).click();
    await dialog.getByRole("alert").getByText("体重・体脂肪率・採寸のどれかひとつを入力してください。").waitFor();
    await input("weight").fill("69.3");
    await save();
    assert.deepEqual(stored(day),{index:{weight:69.3}});
    await main.getByText("参考モデル",{exact:true}).waitFor();
    await page.reload(); await main.locator(".bm-weight-value strong").getByText("69.3",{exact:false}).waitFor();

    await add(); await input("date").fill(shift(3)); await input("weight").fill("70.1");
    await input("waist").fill("84"); await input("hip").fill("96");
    await dialog.locator("[data-rfm] summary").click();
    await input("height").fill("170"); await input("formula").selectOption("male");
    await dialog.locator("[data-preview]").getByText("RFM推定　約 24%").waitFor();
    await save();
    await main.getByText("採寸モデル",{exact:true}).waitFor();
    await add(); await input("waist").fill("85"); await input("hip").fill("97");
    await input("chest").fill("94"); await input("arm").fill("29.5"); await input("thigh").fill("53.3");
    await dialog.locator("[data-rfm] summary").click();
    await input("height").fill("170"); await input("formula").selectOption("female");
    await dialog.locator("[data-preview]").getByText("RFM推定　約 36%").waitFor();
    await input("fat").fill("31.5");
    await dialog.locator("[data-depths] summary").click();
    await input("waistDepth").fill("55");
    await dialog.getByRole("button",{name:"保存",exact:true}).click();
    await dialog.getByRole("alert").getByText(/腹囲の半分より小さい/).waitFor();
    await input("waistDepth").fill("23");
    await input("note").fill("朝の計測 <試験>"); await save();
    assert.equal(stored(day).index.weight,69.3);
    assert.equal(stored(day).index.note,"朝の計測 <試験>");
    assert.match(await main.locator(".bm-fat-values").innerText(),/31.5/);
    assert.match(await main.locator(".bm-fat-values").innerText(),/36/);
    assert.match(await part("waist").innerText(),/\+1.0 cm/);
    const paired = main.locator(".bm-stage.bm-paired");
    await paired.waitFor();
    const comparisonDates = () => paired.locator("time").evaluateAll(nodes => nodes.map(n => n.dateTime));
    assert.deepEqual(await comparisonDates(),[shift(3),day]);
    assert.match(await paired.locator(".bm-pair-values").innerText(),/84.0.*85.0/s);
    await part("chest").click();
    assert.match(await paired.locator(".bm-pair-values").innerText(),/未計測.*94.0/s);
    assert.equal(await main.locator(".bm-pair-change").count(),0);
    await part("waist").click();
    assert.match(await main.locator(".bm-pair-change").innerText(),/\+1.0 cm/);
    const axes = await page.evaluate(() => [20,28].map(waistDepth => BodyMetrics.section({waist:85,waistDepth},"waist")));
    assert.equal(axes[0].depth,20); assert.equal(axes[1].depth,28);
    assert.ok(axes[0].width > axes[1].width);
    assert.equal(await page.evaluate(() => BodyMetrics.estimate({waist:85,height:170})),null);
    assert.equal(await page.evaluate(() => BodyMetrics.estimate({waist:85,formula:"female"})),null);

    const canvas = main.locator("canvas");
    // 立体は共通の人体モデル（WebGL）で描く。読み込みを待ち、描いた絵を 2D に写して読む
    await waitFor(async () => await canvas.getAttribute("data-renderer") === "human");
    assert.equal(await canvas.evaluate(c => !c.getContext("webgl2").isContextLost()),true);
    const inkOnBothSides = () => canvas.evaluate(async c => {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const copy = Object.assign(document.createElement("canvas"), {width: c.width, height: c.height});
      const ctx = copy.getContext("2d"), half = Math.floor(c.width/2);
      ctx.drawImage(c, 0, 0);
      return [0,half].map(left => {
        const {data} = ctx.getImageData(left,0,half,c.height);
        let hash = 17;
        for (let i=0; i<data.length; i+=16) hash = (Math.imul(hash,31)+data[i])>>>0;
        return hash;
      });
    });
    await main.locator('[data-bm-angle="0"]').click();
    await waitFor(async () => await canvas.getAttribute("aria-valuenow") === "0");
    const front = await inkOnBothSides();
    await main.locator('[data-bm-angle="90"]').click();
    await waitFor(async () => await canvas.getAttribute("aria-valuenow") === "90");
    const side = await inkOnBothSides();
    assert.ok(side.every((hash,i) => hash!==front[i]));
    await main.locator('[data-bm-angle="180"]').click();
    await waitFor(async () => await canvas.getAttribute("aria-valuenow") === "180");
    const back = await inkOnBothSides();
    assert.ok(back.every((hash,i) => hash!==side[i] && hash!==front[i]));
    // Measure the drawn figures to confirm a common physical scale, including a missing height.
    const heights = await page.evaluate(async () => {
      const card=document.createElement("div");
      card.className="bm-model-card";
      card.style.cssText="position:fixed;left:-900px;top:0;width:360px";
      card.innerHTML='<div class="bm-stage" style="height:320px;width:360px;margin:0"><canvas></canvas><span class="bm-angle"></span></div>';
      document.body.append(card);
      let canvas=card.querySelector("canvas");
      const headRows = async height => {
        const target=canvas.cloneNode();
        canvas.replaceWith(target);
        const view=BodyModel.mount(target,{waist:85,height},{waist:85,height:185},{paired:true,part:"waist",angle:0,onAngle(){}});
        for (let i=0;i<200 && target.dataset.renderer!=="human";i++) await new Promise(r=>setTimeout(r,50));
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const copy=Object.assign(document.createElement("canvas"),{width:target.width,height:target.height});
        copy.getContext("2d").drawImage(target,0,0);
        canvas=target;
        const half=Math.floor(canvas.width/2);
        const tops=[0,half].map(x => {
          const pixels=copy.getContext("2d").getImageData(x,0,half,canvas.height).data;
          for (let i=3;i<pixels.length;i+=4) if (pixels[i]>180) return Math.floor((i-3)/(4*half));
          throw Error("Missing figure");
        });
        view.destroy(); return tops;
      };
      try {return [await headRows(155),await headRows(null)];} finally {card.remove();}
    });
    assert.ok(heights[0][1]-heights[0][0]>30);
    assert.ok(Math.abs(heights[1][1]-heights[1][0])<=1);
    await canvas.focus(); await page.keyboard.press("ArrowRight");
    await main.locator(".bm-angle").getByText("190°").waitFor();
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x+box.width*.5,box.y+box.height*.5);
    await page.mouse.down(); await page.mouse.move(box.x+box.width*.5+40,box.y+box.height*.5);
    await page.mouse.up();
    await waitFor(async () => await canvas.getAttribute("aria-valuenow") !== "190");
    await main.getByRole("button",{name:"断面を見る"}).click();
    assert.match(await main.locator(".bm-section-inset").innerText(),/厚み 23.0 cm/);
    await part("hip").click(); await main.locator(".bm-stage-metric").getByText("ヒップ",{exact:true}).waitFor();
    await selection("comparison","off"); assert.doesNotMatch(await part("hip").innerText(),/\+1.0 cm/);
    await main.getByRole("button",{name:"2日を並べる"}).click();
    assert.deepEqual(await comparisonDates(),[shift(3),day]);
    await selection("date",shift(3)); assert.match(await part("hip").innerText(),/96.0/);
    assert.equal(await paired.count(),0);
    await selection("date",day);
    await selection("period","7");
    await main.locator(".bm-chart svg").focus(); await page.keyboard.press("Home");
    assert.match(await main.locator("#bm-chart-readout").innerText(),/70.1 kg/);
    assert.equal(await main.locator("[data-bm-weight]").innerText(),"70.1");
    await part("waist").click();
    assert.equal(await main.locator("[data-bm-weight]").innerText(),"70.1");
    const latest = main.getByRole("button",{name:"最新の点へ"});
    await latest.click();
    assert.equal(await latest.count(),0);
    assert.equal(await main.locator(".bm-chart svg").evaluate(el => el===document.activeElement),true);
    await page.keyboard.press("End");
    assert.match(await main.locator("#bm-chart-readout").innerText(),/7日平均 69.7 kg（2日分）/);
    assert.match(await main.locator(".bm-week").first().innerText(),/0日分.*未計測/s);
    assert.equal(await main.locator(".bm-week-diff").count(),0);
    assert.match(await main.locator(".bm-week").last().innerText(),/2日分.*69.7/s);
    // Include the exact 7- and 14-day boundaries, leap day, chart period and non-weight entries.
    const means = await page.evaluate(() => {
      const end="2024-03-03", day=BodyMetrics.dayNumber(end);
      const sample=[[-14,120],[-13,80],[-7,78],[-6,76],[-3,null],[0,74]].map(([offset,weight]) =>
        ({date:BodyMetrics.isoFromDay(day+offset),weight,waist:84}));
      return BodyMetrics.weightSeries(sample,"7",end).at(-1);
    });
    assert.deepEqual([means.priorMean,means.priorCount,means.mean,means.count],[79,2,75,2]);

    // Optimistic writes must not overwrite a change made after the editor opened.
    await add(); await input("weight").fill("69.9");
    const concurrent = stored(day); concurrent.index.weight = 70;
    fs.writeFileSync(path.join(dir,day+".json"),JSON.stringify(concurrent));
    await dialog.getByRole("button",{name:"保存",exact:true}).click();
    await dialog.getByRole("alert").getByText(/別の画面で更新/).waitFor();
    assert.equal(stored(day).index.weight,70);
    await dialog.getByRole("button",{name:"最新の記録を開く"}).click();
    await waitFor(async () => await input("weight").inputValue() === "70");
    await close();

    await main.getByRole("button",{name:shift(3)+"の計測を編集"}).click();
    await dialog.getByRole("button",{name:"この日の記録を削除"}).click();
    await page.locator("dialog.ask-ok").getByRole("button",{name:"削除",exact:true}).click();
    await dialog.waitFor({state:"detached"}); assert.equal(stored(shift(3)),null);

    // Populate only the disposable workspace for chart, multiple dates and screenshots.
    const data = [76.2,76.4,76.1,75.7,75.8,75.4,75.7,75.9,75.6,75.3,75.4,75.0,75.2,75.6,75.1,75.2,74.9,75.0,74.6,74.9,74.7,74.5,74.8,74.6,74.3,74.5,74.1,74.4,74.2,74.3];
    data.forEach((weight,i) => {
      const index = {weight};
      if ([0,14,22,29].includes(i)) Object.assign(index,{height:174,formula:"male",fat:20.5-i*.05,
        waist:Math.round((87-i*.09)*10)/10,hip:Math.round((98-i*.035)*10)/10,chest:97+i*.05,arm:31+i*.02,thigh:55+i*.03});
      if ([0,14,22,29].includes(i)) index.waistDepth = Math.round((24.8-i*.06)*10)/10;
      if (i===29) {index.fat=19.1; index.note="起床後に計測";}
      fs.writeFileSync(path.join(dir,shift(29-i)+".json"),JSON.stringify({index}));
    });
    fs.writeFileSync(path.join(dir,shift(100)+".json"),JSON.stringify({index:{weight:78}}));
    await page.reload(); await main.locator(".bm-weight-value strong").getByText("74.3",{exact:false}).waitFor();
    const weekDates = () => main.locator(".bm-week time").evaluateAll(nodes => nodes.map(n => n.dateTime));
    assert.deepEqual(await weekDates(),[shift(13),shift(7),shift(6),day]);
    const avg = values => values.reduce((s,n) => s+n,0)/values.length;
    const now=avg(data.slice(-7)), before=avg(data.slice(-14,-7));
    assert.equal(await main.locator(".bm-week strong").first().innerText(),before.toFixed(2)+" kg");
    assert.equal(await main.locator(".bm-week strong").last().innerText(),now.toFixed(2)+" kg");
    assert.match(await main.locator(".bm-week").last().innerText(),/7日分/);
    assert.equal(await main.locator(".bm-week-diff b").innerText(),"−"+Math.abs(now-before).toFixed(2)+" kg");
    assert.equal(await main.locator(".bm-history tr").count(),9);
    assert.ok((await main.locator(".bm-weight-line").getAttribute("d")).includes("L"));
    assert.equal(await main.locator(".bm-chart svg").getAttribute("aria-valuemax"),"30");
    await selection("period","all");
    assert.equal(await main.locator(".bm-chart svg").getAttribute("aria-valuemax"),"31");
    await selection("period","30");
    await main.locator(".bm-chart svg").focus(); await page.keyboard.press("ArrowLeft");
    assert.deepEqual(await weekDates(),[shift(14),shift(8),shift(7),shift(1)]);
    await latest.click();
    const pager = main.locator(".bm-pager");
    const nextPage = pager.getByRole("button", {name:"次のページ", exact:true});
    const prevPage = pager.getByRole("button", {name:"前のページ", exact:true});
    await nextPage.locator("svg").waitFor();
    await prevPage.locator("svg").waitFor();
    assert.equal(await prevPage.isDisabled(),true);
    await nextPage.press("Enter");
    assert.equal((await pager.innerText()).trim(),"2 / 4");
    assert.equal(await nextPage.evaluate(button => document.activeElement === button),true);
    await prevPage.press("Space");
    assert.equal((await pager.innerText()).trim(),"1 / 4");
    assert.equal(await nextPage.evaluate(button => document.activeElement === button),true);
    await selection("comparison",shift(29));
    assert.deepEqual(await comparisonDates(),[shift(29),day]);
    assert.match(await main.locator(".bm-pair-change").innerText(),/−2.6 cm/);
    if (process.argv[4]) {
      await main.locator(".bm-dashboard").scrollIntoViewIfNeeded();
      await waitFor(async () => await canvas.getAttribute("data-renderer") === "human");
      await inkOnBothSides();
      const head = await main.locator(".bm-dashboard").boundingBox(), parts = await main.locator(".bm-parts").boundingBox();
      await page.screenshot({path:process.argv[4],clip:{x:head.x-6,y:head.y-5,width:head.width+12,height:parts.y+parts.height-head.y+11}});
    }

    await page.setViewportSize({width:390,height:844});
    assert.equal(await main.evaluate(el => el.scrollWidth <= el.clientWidth+1),true);
    const stageBox = await canvas.boundingBox(); assert.ok(stageBox.width > 220 && stageBox.height > 210);
    await main.locator('[data-bm-angle="0"]').click();
    await inkOnBothSides();
    const mobileCenters = await canvas.evaluate(c => {
      const copy = Object.assign(document.createElement("canvas"), {width:c.width, height:c.height});
      const ctx = copy.getContext("2d"), half = Math.floor(c.width/2);
      ctx.drawImage(c,0,0);
      return [0,half].map(offset => {
        const {data} = ctx.getImageData(offset,Math.floor(c.height*.4),half,Math.floor(c.height*.18));
        let min = half, max = -1;
        for (let i=3; i<data.length; i+=4) {
          if (data[i]<235) continue;
          const x = ((i-3)/4)%half;
          min = Math.min(min,x); max = Math.max(max,x);
        }
        if (max<0) throw Error("Missing figure");
        return (offset+(min+max)/2)/c.width;
      });
    });
    assert.ok(Math.abs(mobileCenters[0]-.25)<.08 && Math.abs(mobileCenters[1]-.75)<.08);
    if (process.argv[5]) await main.locator(".bm-model-card").screenshot({path:process.argv[5]});
    const prevWeight=main.getByRole("button",{name:"前の体重記録"}), nextWeight=main.getByRole("button",{name:"次の体重記録"});
    assert.equal(await nextWeight.isDisabled(),true);
    await prevWeight.click();
    assert.equal(await main.locator("[data-bm-weight]").innerText(),"74.2");
    await nextWeight.click();
    assert.equal(await main.locator("[data-bm-weight]").innerText(),"74.3");
    await add(); await input("weight").fill("74.4");
    assert.deepEqual(await dialog.locator("input:invalid").evaluateAll(fields => fields.map(f => [f.name,f.value,f.validationMessage])),[]);
    await save();
    assert.equal(stored(day).index.weight,74.4);
    await page.reload(); await main.locator(".bm-weight-value strong").getByText("74.4",{exact:false}).waitFor();
    await page.evaluate(() => {D.ui.language="en"; document.documentElement.dataset.theme="dark"; renderChrome(); render(false);});
    await main.getByRole("button",{name:"Side by side"}).waitFor();
    await main.getByRole("heading",{name:"7-day averages"}).waitFor();
    await main.getByRole("button",{name:"Previous weight entry"}).click();
    assert.equal(await main.getByRole("button",{name:"Back to latest"}).isVisible(),true);
    assert.equal(await main.evaluate(el => el.scrollWidth <= el.clientWidth+1),true);
    assert.deepEqual(errors,[]);
    await page.route("**/assets/human/makehuman.json", route => route.abort());
    await page.reload();
    const fallbackCanvas = main.locator(".bm-stage[aria-busy='false'] canvas");
    await fallbackCanvas.waitFor();
    assert.equal(await fallbackCanvas.evaluate(c => !!c.getContext("2d")),true);
    await main.locator('[data-bm-angle="90"]').click();
    await waitFor(async () => await fallbackCanvas.getAttribute("aria-valuenow") === "90");
    assert.deepEqual(errors,[]);
    console.log("Body measurements: daily entry, RFM, synchronized two-date 3D, cross-sections, weekly ranges, keyboard, history, concurrency, deletion and mobile passed.");
  } finally {
    await browser?.close();
    if (server && server.exitCode === null) {const stopped = once(server,"exit"); server.kill(); await stopped;}
    fs.rmSync(ws,{recursive:true,force:true});
  }
})().catch(err => {console.error(err); process.exitCode=1;});
