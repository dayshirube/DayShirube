// Formulas in the Word export become Word equations (app/js/features/docs-word-math.js).
// With the fixture server: node tests/word-math.browser.cjs <playwright-core> [chromium|-] [URL] [out.docx]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const launchChromium = require('./browser-launch.cjs');

(async () => {
  const base = process.argv[4] || 'http://127.0.0.1:8976';
  const browser = await launchChromium();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/memo`);
  await page.waitForFunction(() => typeof wordMathEquation === 'function' && typeof wordBlocks === 'function');
  await page.addScriptTag({ url: 'vendor/jszip.min.js' });
  const r = await page.evaluate(async () => {
    const md = [
      'Inline $E = mc^2$ and $\\frac{a}{b}$ and $x_i^2$ and $\\sqrt[3]{x}$ and $\\sin x + \\lim_{n \\to \\infty} a_n$.',
      '$$\n\\sum_{i=1}^{n} i^2 = \\frac{n(n+1)(2n+1)}{6}\n$$',
      '$$\n\\int_0^1 x\\,dx\n$$',
      'Broken $\\frac{1$ stays as written.',
    ].join('\n\n');
    const box = document.createElement('div'); box.className = 'md-body';
    box.innerHTML = DOMPurify.sanitize(marked.parse(md)); document.body.append(box);
    await mathLoad();
    const D = await loadDocx();
    const doc = new D.Document({ sections: [{ children: await wordBlocks(D, box) }] });
    const blob = await D.Packer.toBlob(doc);
    const zip = await JSZip.loadAsync(blob);
    const xml = await zip.file('word/document.xml').async('string');
    const count = (tag) => (xml.match(new RegExp(`<${tag}[ >]`, 'g')) || []).length;
    const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
    return {
      oMath: count('m:oMath'), f: count('m:f'), sSup: count('m:sSup'), sSubSup: count('m:sSubSup'), rad: count('m:rad'),
      deg: /<m:deg>.*?<m:t[^>]*>3<\/m:t>/.test(xml), nary: count('m:nary'), sum: xml.includes('m:chr m:val="∑"'),
      func: count('m:func'), limLow: count('m:limLow'),
      broken: xml.includes('\\frac{1'), parsed: !!new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror') === false,
      bytes,
    };
  });
  if (process.argv[5]) fs.writeFileSync(process.argv[5], Buffer.from(r.bytes));
  delete r.bytes;
  assert.deepEqual(r, {
    oMath: 7, f: 2, sSup: 2, sSubSup: 1, rad: 1, deg: true, nary: 2, sum: true, func: 2, limLow: 1, broken: true, parsed: true,
  });
  assert.deepEqual(errors, []);
  await browser.close();
  console.log('word-math: ok');
})().catch((e) => { console.error(e); process.exit(1); });
