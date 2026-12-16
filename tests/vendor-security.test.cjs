// Exercise the installed bundles. Expose private functions only in the test copies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');

const vendor = path.join(__dirname, '..', 'app', 'vendor');

test('PowerPoint chart settings copy only ordinary own data and preserve layout', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chart-test-'));
  try {
    const source = fs.readFileSync(path.join(vendor, 'pptx-renderer.browser.es.js'), 'utf8');
    const modulePath = path.join(dir, 'renderer.mjs');
    fs.writeFileSync(modulePath, source + '\nexport { yt as merge, ua as layout };\n');
    const { merge, layout } = await import(pathToFileURL(modulePath).href);
    const defaults = { label: { color: 'blue' } };
    const chart = Object.create(defaults);
    chart.axis = { visible: true };
    const settings = Object.assign(Object.create(null), {
      label: { color: 'red' }, axis: { title: 'Time' }, legend: { visible: false }
    });
    for (const key of ['constructor', 'prototype', '__proto__']) {
      settings[key] = 1;
      Object.defineProperty(settings.legend, key, { value: 1, enumerable: true });
    }
    merge(chart, settings, true);
    assert.equal(defaults.label.color, 'blue');
    assert.deepEqual(chart.label, { color: 'red' });
    assert.deepEqual(chart.axis, { visible: true, title: 'Time' });
    assert.deepEqual(chart.legend, { visible: false });
    assert.deepEqual(Object.keys(chart).sort(), ['axis', 'label', 'legend']);

    const box = { left: 1, top: 2, color: 'blue' };
    layout(box, { width: 20, height: 30, right: 5, bottom: 4, color: 'red' });
    assert.deepEqual(box, { width: 20, height: 30, left: undefined, top: undefined,
      right: 5, bottom: 4, color: 'blue' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Monaco uses bundled TypeScript and rejects a custom worker before loading it', async () => {
  const assets = path.join(vendor, 'monaco', 'vs', 'assets');
  const workers = fs.readdirSync(assets).filter(name => /^ts\.worker-.*\.js$/.test(name));
  assert.equal(workers.length, 1);
  const source = fs.readFileSync(path.join(assets, workers[0]), 'utf8');
  const context = { performance, queueMicrotask, setTimeout, clearTimeout,
    navigator: { userAgent: 'Chromium', language: 'en-US' },
    importScripts: () => assert.fail('Unexpected script import') };
  context.self = context;
  const hook = 'globalThis.ts=VTe,self.onmessage';
  vm.runInNewContext(source.replace(hook, 'self.create=YGe;' + hook), context);
  const host = { getMirrorModels: () => [] };
  assert.throws(() => context.create(host, { customWorkerPath: 'custom.js' }), /disabled/);
  const service = context.create(host, { compilerOptions: { noLib: true }, extraLibs: {
    'demo.ts': { version: 1, content: 'const value: number = 1;' },
    'invalid.ts': { version: 1, content: 'const missing = ;' }
  } });
  assert.equal((await service.getSyntacticDiagnostics('demo.ts')).length, 0);
  assert.ok((await service.getSyntacticDiagnostics('invalid.ts')).length > 0);
});
