const { basename } = require('node:path');

function launchChromium(args = []) {
  const { chromium } = require(process.argv[2]);
  const executablePath = process.argv[3] === '-' ? undefined : process.argv[3];
  const usesHeadlessShell = !executablePath || basename(executablePath) === 'chrome-headless-shell';
  // The macOS Codex sandbox can block startup of Chromium's child processes.
  const macShellArgs = process.platform === 'darwin' && usesHeadlessShell
    ? ['--single-process', '--disable-gpu', '--disable-crashpad', '--disable-breakpad']
    : [];
  return chromium.launch({
    executablePath,
    headless: true,
    args: [...new Set([...args, ...macShellArgs])],
  });
}

module.exports = launchChromium;
