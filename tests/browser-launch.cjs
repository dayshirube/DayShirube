const { spawn } = require('node:child_process');
const { basename, join } = require('node:path');
const { startPipe, hookBrowser, isPiped, PIPE_MODE } = require('./pipe-fixture.cjs');
const watchBrowser = require('./browser-watch.cjs');

// A test that takes the origin of a separately started server (argv[4]) cannot reach one inside a sandbox that may not
// listen on local ports. There the test server is started without a port and its origin is routed to it:
// DAYSHIRUBE_PIPE_SERVER chooses the server and its options (default below; "0" turns this off).
const DEFAULT_SERVER = 'tests/code-viewer-server.py --chat-agents';
async function pipedServer() {
  let origin;
  try { origin = new URL(process.argv[4]); } catch { return null; }
  const spec = process.env.DAYSHIRUBE_PIPE_SERVER || (PIPE_MODE ? DEFAULT_SERVER : '');
  if (!spec || spec === '0' || !/^https?:$/.test(origin.protocol) || !/^(127\.0\.0\.1|localhost)$/.test(origin.hostname) || isPiped(origin.href)) return null;
  const [script, ...args] = spec.split(/\s+/).filter(Boolean);
  return startPipe(require('node:path').resolve(__dirname, '..', script), args, { port: Number(origin.port) || 80 });
}

// A wait is over as soon as its condition holds, so a short limit saves time only in a test that fails anyway. On a busy
// machine (tests side by side, other sessions) it breaks tests that are right: no default limit goes below this one.
const SHORTEST_WAIT = 60000;
function patient(target) {
  if (target.__patient) return target;
  target.__patient = true;
  const limit = target.setDefaultTimeout.bind(target);
  limit(SHORTEST_WAIT);
  target.setDefaultTimeout = (ms) => limit(ms === 0 ? 0 : Math.max(ms, SHORTEST_WAIT));   // 0: no limit
  return target;
}
function patientBrowser(browser) {
  for (const name of ['newContext', 'newPage']) {
    const make = browser[name].bind(browser);
    browser[name] = async (...a) => {
      const made = patient(await make(...a));
      if (name === 'newContext') made.on('page', patient);
      return made;
    };
  }
  return browser;
}

// A test started by hand waits here for its turn; verify.py has already taken one for the tests it starts. The helper
// keeps the slot until this process ends, and never keeps this process alive.
function browserSlot() {
  if (process.env.DAYSHIRUBE_TEST_SLOT) return null;
  process.env.DAYSHIRUBE_TEST_SLOT = '1';   // also for a second browser, and for tests this one starts
  return new Promise((resolve) => {
    const helper = spawn('python3', [join(__dirname, 'browser_slot.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
    helper.once('error', resolve);
    helper.once('exit', resolve);
    helper.stdin.on('error', () => {});
    helper.stdout.once('data', () => {
      for (const handle of [helper, helper.stdin, helper.stdout]) handle.unref();
      resolve();
    });
  });
}

async function launchChromium(args = []) {
  await browserSlot();
  const { chromium } = require(process.argv[2]);
  const executablePath = process.argv[3] === '-' ? undefined : process.argv[3];
  const usesHeadlessShell = !executablePath || basename(executablePath) === 'chrome-headless-shell';
  // The macOS Codex sandbox can block startup of Chromium's child processes.
  const macShellArgs = process.platform === 'darwin' && usesHeadlessShell
    ? ['--single-process', '--disable-gpu', '--disable-crashpad', '--disable-breakpad']
    : [];
  const pipe = await pipedServer();
  const browser = patientBrowser(watchBrowser(hookBrowser(await chromium.launch({
    executablePath,
    headless: true,
    args: [...new Set([...args, ...macShellArgs])],
  }))));
  if (pipe) {
    const close = browser.close.bind(browser);
    browser.close = async (...a) => { try { await close(...a); } finally { await pipe.close(); } };
    process.once('exit', () => pipe.child.kill());
  }
  return browser;
}

module.exports = launchChromium;
