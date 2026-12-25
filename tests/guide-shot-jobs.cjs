// Where each guide photo comes from when tests/guide-shots.browser.cjs does not take it itself.
// Most of them are side products of a feature test, so the photo always shows a state that is also checked.
//   test:   file to run with <playwright-core> <chromium>
//   server: arguments for tests/code-viewer-server.py, or null when the test starts its own server
//   args:   further arguments of the test (dir = empty folder for this run)
//   env:    further environment variables of the test
//   photos: guide photo -> file that the test leaves in dir
//   file, lead, needs: for a test elsewhere: its path, its leading arguments, and the folder it needs
const path = require("node:path");

const cloud = process.env.BRIDGE_CLOUD_REPO || path.resolve(__dirname, "../../bridge-cloud");
const inDir = (...names) => dir => names.map(name => path.join(dir, name));   // inDir("") is the folder itself
const same = (...names) => Object.fromEntries(names.map(name => [name, name + ".png"]));

module.exports = [
  { test: "ai-history", server: ["--ai-history", "--chat-agents"], args: inDir("a.png"), photos: { "ai-history": "a.png" } },
  { test: "skill-history", server: ["--skill-history", "--chat-agents"], args: inDir("a.png"), photos: { "skill-history": "a.png" } },
  { test: "skill-effects", server: ["--skill-history", "--skill-effects", "--chat-agents"], env: dir => ({ SHOT: path.join(dir, "a.png") }), photos: { "skill-effects": "a.png" } },
  { test: "start-assist", server: ["--starter-packs", "--chat-agents", "--start-folders"], args: inDir(""), photos: same("start-insight", "start-offer", "start-routine") },
  { test: "app-update", server: [], args: inDir(""), photos: same("mac-app-updating", "release-notes") },
  { test: "screen-columns", server: [], args: inDir("a.png"), photos: { "screen-columns": "a.png" } },
  { test: "chat-approve", server: [], args: inDir("summary.png", "network.png", "a.png"), photos: { "chat-approval-summary": "a.png" } },
  { test: "approval-tray", server: [], args: inDir(""), photos: { "chat-approval-tray": "tray-guide.png" } },
  { test: "chat-outside", server: [], args: inDir("page.png", "card.png"), photos: { "chat-outside": "card.png" } },
  { test: "chat-steps", server: [], args: inDir("a.png"), photos: { "chat-steps": "a.png" } },
  { test: "chat-image-editor", server: [], args: inDir("a.png"), photos: { "chat-image-editor": "a.png" } },
  { test: "chat-handsfree", server: [], args: inDir("a.png"), photos: { "chat-handsfree": "a.png", "chat-barge-in": "a.png.reading.png", "chat-voice-fast": "a.png.fast.png" } },
  { test: "voice-whisper", server: [], env: dir => ({ GUIDE_SHOTS: dir }), photos: same("chat-voice-waveform") },
  { test: "guide-shots-details", server: null, args: dir => [dir], photos: same("chat-approval-web", "chat-diagram", "chat-panel-doc", "chat-running-filter", "chat-read-aloud", "chat-live-speech", "chat-claude-speed",
    "chat-development-branch", "chat-settings-aligned", "chat-usage-handoff", "estimate-suggestion", "ics-subscriptions", "pc-load-history", "today-personal",
    "screen-ai", "orb-actions", "mobile-orb-actions", "mobile-task-add", "quick-review") },
  { test: "pack-community", server: null, args: dir => [dir], photos: same("pack-community-compare") },
  { test: "pack-customize", server: null, args: dir => [dir], photos: same("pack-customize") },
  { test: "pack-lineage", server: null, args: dir => [dir], photos: same("pack-lineage-derived", "pack-lineage-history") },
  { test: "pack-code-fork", server: null, args: dir => [dir], photos: same("pack-code-fork-conflict") },
  { test: "pack-remix", server: null, env: dir => ({ SHOTS: dir }), photos: { "pack-remix": "dialog.png" } },
  // The phone screens of DayShirube Cloud live in a separate repository; without it these two stay as they are.
  { test: "phone", file: path.join(cloud, "gateway/phone.browser.cjs"), needs: cloud, server: null,
    lead: (playwright, chromium, dir) => [playwright, path.join(dir, "p"), ...(chromium === "-" ? [] : [chromium])],
    photos: { "mobile-pc-result": "p-dark-result-actions.png", "mobile-pc-files": "p-preview.png" } },
];
