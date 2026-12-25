// People screen: the sheet before a meeting, recording a talk, adding and editing a person.
// Run with: tests/code-viewer-server.py --people --chat-agents (a fresh fixture each time). SHOTS=<dir> saves screenshots, PART=main|looks|filters runs one part.
const assert = require("node:assert/strict");
const launch = require("./browser-launch.cjs");
const origin = process.argv[4] || "http://127.0.0.1:8976";
const shots = process.env.SHOTS;

async function open(opts = {}) {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", ...opts });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.addInitScript(() => { localStorage.setItem("focus-tour-off", "1"); localStorage.setItem("focus-edit", "on"); });
  await page.goto(origin + "/#/people");
  await page.locator(".person-card").first().waitFor();
  await page.mouse.move(640, 5);   // on Linux the pointer starts in the corner, which keeps the sidebar open over the cards
  return { browser, page, errors, shot: async (name) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/${name}.png` }); } } };
}

async function main() {
  const { browser, page, errors, shot } = await open();
  try {
    const card = (name) => page.locator(`.person-card[data-person="${name}"]`);
    const sheet = page.locator("#drawerBody");
    // the person you meet next comes first; work logged today is not a contact
    assert.equal(await page.locator(".person-card").first().getAttribute("data-person"), "田中さん");
    assert.match(await card("田中さん").locator(".pc-meta").innerText(), /最後\s*5日前/);
    assert.match(await card("田中さん").locator(".pc-meet").innerText(), /14:00[\s\S]*田中さんとの定例/);
    assert.equal(await page.locator(".pa-col").count(), 1, "empty agenda columns are left out");
    await shot("list");

    await card("田中さん").click();
    await sheet.locator(".ps-min").waitFor();
    const last = await sheet.locator(".ps-last").innerText();
    assert.match(last, /写真は明るい色/);
    assert.match(last, /案を2つに絞る/);
    assert.doesNotMatch(last, /公開日の案を送る/, "a to-do whose task is done is left out");
    assert.match(last, /予算の上限/);
    const topics = await sheet.locator(".ps-list:not(.ps-plain)").innerText();
    assert.match(topics, /トップページの構成を決める[\s\S]*記録 2件/);
    assert.match(topics, /予算の見通し/);
    assert.doesNotMatch(await sheet.locator("[data-pt]").innerText(), /写真を差し替えた/, "work stays out of the history");
    assert.match(await sheet.locator("[data-pw]").textContent(), /写真を差し替えた/);
    await shot("sheet");

    // edit: only the changed field is sent back, and the sheet stays open
    await sheet.locator("[data-ppl-edit]").click();
    await page.locator("dialog[open] [name=role]").fill("部長");
    await shot("edit");
    await page.locator("dialog[open] button[value=ok]").click();
    await page.locator("#toast.show", { hasText: "更新しました" }).waitFor();
    await sheet.locator("summary", { hasText: "プロフィール" }).click();
    assert.match(await sheet.innerText(), /部長/);
    await page.keyboard.press("Escape");
    await page.locator("#drawer.open").waitFor({ state: "hidden" });

    // record a talk, undo it, record it again, remove it from the history
    const talk = async (note) => {
      await sheet.locator("[data-ppl-talk]").click();
      await page.locator('dialog[open] [data-talk-kind="call"]').click();
      await page.locator("dialog[open] [name=note]").fill(note);
      await shot("talk");
      await page.locator("dialog[open] button[value=ok]").click();
      await sheet.locator(".ps-said", { hasText: note }).waitFor();
    };
    await card("ゆうき").click();
    await talk("転職を考えている");
    assert.match(await sheet.locator(".ps-when").innerText(), /今日/);
    await page.locator("#toast .toast-act").click();
    await sheet.locator(".ps-said").waitFor({ state: "detached" });
    await talk("来月また話す <b>x</b>");
    await shot("friend");
    await page.keyboard.press("Escape");
    await page.locator("#drawer.open").waitFor({ state: "hidden" });
    assert.match(await card("ゆうき").locator(".pc-said").innerText(), /来月また話す <b>x<\/b>/);
    await card("ゆうき").click();
    await sheet.locator("[data-ppl-untalk]").click();
    await sheet.locator(".ps-said").waitFor({ state: "detached" });
    await page.keyboard.press("Escape");

    // add a person
    await page.locator(".ppl-tools [data-ppl-add]").click();
    await page.locator("dialog[open] [name=name]").fill("鈴木さん");
    await page.locator('dialog[open] [name=circles][value="side"]').check();
    await page.locator("dialog[open] button[value=ok]").click();
    await sheet.locator(".d-title", { hasText: "鈴木さん" }).waitFor();
    await page.keyboard.press("Escape");
    await card("鈴木さん").waitFor();
    // the same name is refused
    await page.locator(".ppl-tools [data-ppl-add]").click();
    await page.locator("dialog[open] [name=name]").fill("鈴木さん");
    await page.locator("dialog[open] button[value=ok]").click();
    await page.locator("#toast.err", { hasText: "もういます" }).waitFor();

    // hand over to the chat with the meeting filled in
    await card("田中さん").click();
    await sheet.locator("[data-ppl-prep]").click();
    await page.waitForFunction(() => CH.panes.some((p) => (p.draft || "").includes("田中さんとの定例")) && !document.querySelector("#drawer.open"));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

async function looks() {
  for (const [name, opts] of [["dark", { colorScheme: "dark" }], ["narrow", { viewport: { width: 390, height: 844 } }]]) {
    const { browser, page, errors, shot } = await open(opts);
    try {
      await shot(`list-${name}`);
      await page.locator('.person-card[data-person="田中さん"]').click();
      await page.locator("#drawerBody .ps-min").waitFor();
      await shot(`sheet-${name}`);
      assert.ok(await page.evaluate(() => { const d = document.querySelector("#drawer"); return d.scrollWidth <= d.clientWidth + 1; }), name + ": no sideways scroll");
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  }
}

// Saved filters must not leave the screen empty with no way out
async function filters() {
  const { browser, page, errors, shot } = await open();
  try {
    const reopen = async (saved) => {
      await page.evaluate((x) => { for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v); }, saved);
      await page.reload();
    };
    // a project nobody belongs to: say which one, and offer to clear it
    const id = await page.evaluate(() => PROJECTS.find((p) => !PEOPLE.some((x) => tasksOf(x).some((t) => t.project.id === p.id)) && !(p.members || []).length)?.id);
    assert.ok(id, "the fixture has a project without people");
    await reopen({ "focus-proj": JSON.stringify([id]) });
    const clear = page.locator("#view button[data-proj]");
    await clear.waitFor();
    assert.equal(await page.locator(".person-card").count(), 0);
    await shot("filtered");
    await clear.click();
    await page.locator(".person-card").first().waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("focus-proj")), "[]");
    // a project that is gone
    await reopen({ "focus-proj": '["no-such-project"]' });
    await page.locator(".person-card").first().waitFor();
    // a circle nobody has
    await reopen({ "focus-proj": "[]", "people-circle": "side" });
    await page.locator(".person-card").first().waitFor();
    assert.equal(await page.locator(".person-card").count(), await page.evaluate(() => PEOPLE.length));
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

(async () => {
  for (const [name, part] of Object.entries({ main, looks, filters })) if (!process.env.PART || process.env.PART === name) await part();
  console.log("people: ok");
})().catch((err) => { console.error(err); process.exit(1); });
