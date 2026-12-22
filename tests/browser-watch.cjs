// Shows the hidden browser of a test in the chat that runs it: the "AI's screen" tab (tools/chat_watch.py).
// The chat names a folder in DAYSHIRUBE_TEST_WATCH_DIR; each test process keeps its latest frame there. Chromium sends
// a frame only when the page changes, and the next one only after the last was acknowledged, so tests are not slowed.
const fs = require("node:fs"), path = require("node:path");

const GAP_MS = 700, BEAT_MS = 4000;
const LONGEST = 1000;   // pixels

function watchBrowser(browser, dir = process.env.DAYSHIRUBE_TEST_WATCH_DIR) {
  if (!dir) return browser;
  const id = `${process.pid}-${Date.now().toString(36)}`, file = path.join(dir, id);
  const note = { name: path.basename(process.argv[1] || "").replace(/(\.browser)?\.c?js$/, ""), page: "", at: 0, beat: 0, open: true };
  let beat;
  const put = (target, body) => { fs.writeFileSync(target + ".tmp", body); fs.renameSync(target + ".tmp", target); };
  const tell = () => { try { put(file + ".json", JSON.stringify({ ...note, beat: Date.now() })); } catch { /* The chat has ended. */ } };
  const save = (page, data) => {
    try {
      if (!beat) {
        fs.mkdirSync(dir, { recursive: true });
        beat = setInterval(tell, BEAT_MS);
        beat.unref();
        process.once("exit", () => { note.open = false; tell(); });
      }
      put(file + ".jpg", Buffer.from(data, "base64"));
      const url = new URL(page.url());
      Object.assign(note, { page: url.pathname + url.hash, at: Date.now() });
      tell();
    } catch { /* A folder that cannot be written must not fail the test. */ }
  };
  const follow = async (page) => {
    try {
      const cdp = await page.context().newCDPSession(page);
      cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
        save(page, data);
        setTimeout(() => cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {}), GAP_MS).unref();
      });
      await cdp.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: LONGEST, maxHeight: LONGEST });
    } catch { /* The page closed first. */ }
  };
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...a) => {
    const context = await newContext(...a);
    context.on("page", (page) => { void follow(page); });
    return context;
  };
  return browser;
}

module.exports = watchBrowser;
