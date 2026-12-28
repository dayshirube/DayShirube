// Where each guide photo comes from when tests/guide-shots.browser.cjs does not take it itself.
// Most of them are side products of a feature test, so the photo always shows a state that is also checked.
//   test:   file to run with <playwright-core> <chromium>
//   server: arguments for tests/code-viewer-server.py, or null when the test starts its own server
//   args:   further arguments of the test (dir = empty folder for this run)
//   env:    further environment variables of the test
//   photos: guide photo -> file that the test leaves in dir
//   en:     the photos of the English guide: true = the same files, taken with GUIDE_LANG=en; otherwise its own list
//   script, vars: another test server than code-viewer-server.py, and variables for both the server and the test
//   file, lead, needs: for a test elsewhere: its path, its leading arguments, and the folder it needs
const path = require("node:path");

const cloud = process.env.BRIDGE_CLOUD_REPO || path.resolve(__dirname, "../../bridge-cloud");
const inDir = (...names) => dir => names.map(name => path.join(dir, name));   // inDir("") is the folder itself
const same = (...names) => Object.fromEntries(names.map(name => [name, name + ".png"]));
const shot = files => dir => Object.fromEntries(Object.entries(files).map(([name, file]) => [name, path.join(dir, file)]));
const PEOPLE = ["--people", "--chat-agents"], WORK = { server: [], script: "meeting-prep-server.py" };

module.exports = [
  { test: "ai-sessions", server: ["--chat-agents", "--starter-packs"],
    env: dir => ({SESSION_BRIEF_SHOTS: dir, SESSION_FOLLOW_SHOTS: dir}),
    photos: {"session-brief": "ja.png", "session-draft": "ja-draft.png", "session-follow": "ja-follow.png"},
    en: {"session-brief": "en.png", "session-draft": "en-draft.png", "session-follow": "en-follow.png"} },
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
  { test: "chat-handsfree", server: [], args: inDir("a.png"), photos: { "chat-handsfree": "a.png", "chat-barge-in": "a.png.reading.png", "chat-voice-fast": "a.png.fast.png" },
    en: { "chat-voice-fast": "a.png.fast-en.png" } },   // the test itself switches to English for this one
  { test: "voice-whisper", server: [], env: dir => ({ GUIDE_SHOTS: dir }), photos: same("chat-voice-waveform") },
  { test: "guide-shots-details", server: null, args: dir => [dir], photos: same("chat-approval-web", "chat-diagram", "chat-panel-doc", "chat-running-filter", "chat-read-aloud", "chat-live-speech", "chat-claude-speed",
    "chat-development-branch", "chat-settings-aligned", "chat-usage-handoff", "estimate-suggestion", "ics-subscriptions", "pc-load-history", "today-personal",
    "screen-ai", "orb-actions", "mobile-orb-actions", "mobile-task-add", "quick-review") },
  { test: "people-list", server: PEOPLE, env: dir => ({ SHOTS: dir }), photos: { people: "members-ja.png" }, en: { people: "members-en.png" } },
  { test: "people-followup", server: PEOPLE, env: dir => ({ SHOTS: dir }), photos: { "people-card": "people-card-ja.png" }, en: { "people-card": "people-card-en.png" } },
  { test: "people-managers", server: PEOPLE, env: dir => ({ SHOTS: dir }), photos: { "people-managers": "manager-ja.png" }, en: { "people-managers": "manager-en.png" } },
  { test: "people-map", server: PEOPLE, env: dir => ({ SHOTS: dir }), photos: { "people-map": "map-ja.png", "people-network": "map-network-ja.png" }, en: { "people-map": "map-en.png", "people-network": "map-network-en.png" } },
  { test: "task-documents", server: ["--chat-agents"], env: dir => ({ TASK_DOCUMENT_SHOTS: dir, TASK_RECOMMENDATION_SHOTS: dir }),
    photos: { "task-documents": "task-documents-ja.png", "task-recommendations": "task-recommendations-ja.png", "task-body-match": "task-body-match-ja.png" },
    en: { "task-documents": "task-documents-en.png", "task-recommendations": "task-recommendations-en.png", "task-body-match": "task-body-match-en.png" } },
  { test: "chat-pictures", server: ["--chat-agents"], env: shot({ CHAT_PICTURE_SHOT: "chat-pictures.png" }), photos: same("chat-pictures"), en: true },
  { test: "chat-visual", server: ["--chat-agents"], env: shot({ VISUAL_SHOT: "chat-visual", HISTORY_SHOT: "chat-visual-compare", SUGGEST_SHOT: "chat-visual-suggestion", ZOOM_SHOT: "chat-visual-zoom" }),
    photos: same("chat-visual", "chat-visual-compare", "chat-visual-suggestion", "chat-visual-zoom"), en: true },
  { test: "chat-visual-library", server: ["--chat-agents"], vars: { VISUAL_FIXTURE: "1" }, env: shot({ LIBRARY_SHOT: "chat-visual-library" }), photos: same("chat-visual-library"), en: true },
  { test: "meeting-prep", ...WORK, env: shot({ AHEAD_SHOT: "meeting-ahead.png", PREP_GUIDE: "meeting-prep.png" }), photos: same("meeting-ahead", "meeting-prep"), en: true },
  { test: "work-ahead", ...WORK, env: shot({ WORK_SHOT: "work-ahead.png", DISCOVERY_SHOT: "work-discovery.png", PREF_SHOT: "work-preferences.png", IDEA_SHOT: "work-ideas.png" }),
    photos: same("work-ahead", "work-discovery", "work-preferences", "work-ideas"), en: true },
  { test: "work-compare", ...WORK, server: ["--multi-project"], env: shot({ COMPARE_PICK_SHOT: "work-compare-pick.png", COMPARE_SHOT: "work-compare.png" }),
    photos: same("work-compare-pick", "work-compare"), en: true },
  { test: "work-execution", ...WORK, env: shot({ EXECUTION_SHOT: "work-execution.png" }), photos: same("work-execution"), en: true },
  { test: "work-files", ...WORK, env: shot({ FILE_SHOT: "work-files.png" }), photos: same("work-files"), en: true },
  { test: "work-office", ...WORK, vars: { WORK_OFFICE: "xlsx" }, env: shot({ TABLE_SHOT: "work-office.png" }), photos: same("work-office"), en: true },
  { test: "work-sources", ...WORK, env: shot({ FIND_SHOT: "work-source-search.png", MATCH_SHOT: "work-source-matches.png", GAP_SHOT: "work-source-gaps.png" }),
    photos: same("work-source-search", "work-source-matches", "work-source-gaps"), en: true },
  { test: "work-sources", ...WORK, vars: { PREP_MEDIA: "1" }, env: shot({ SOURCE_SHOT: "work-sources.png" }), photos: same("work-sources"), en: true },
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
