const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const context = vm.createContext({ esc: text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/js/features/code-viewer.js'), 'utf8'), context);
const run = expression => JSON.parse(vm.runInContext(`JSON.stringify(${expression})`, context));

test('search treats regex characters literally and preserves source offsets', () => {
  assert.deepEqual(run('codeFind(["a.b A.B a*b", "日本語 😀 a.b"], "a.b")'), {
    hits: [{ line: 0, start: 0, end: 3 }, { line: 0, start: 4, end: 7 }, { line: 1, start: 7, end: 10 }], capped: false,
  });
  assert.equal(run('codeFind(["a.b A.B"], "a.b", true).hits.length'), 1);
  for (const query of ['[', '(', '\\', '$', '*', '?', '{']) {
    context.query = query;
    assert.equal(vm.runInContext('codeFind([query], query).hits.length', context), 1);
  }
});
test('empty search, CRLF lines, empty lines and bounded result counts', () => {
  context.sample = "one\r\n\r\ntwo\r\n";
  assert.deepEqual(run('codeLines(sample)'), ['one', '', 'two']);
  assert.deepEqual(run('codeFind(["anything"], "")'), { hits: [], capped: false });
  assert.equal(run('codeFind(["aaaa"], "a", false, 3).capped'), true);
  assert.equal(run('codeFind(["aaa"], "a", false, 3).capped'), false);
});
test('highlight escapes markup and selects language comment rules', () => {
  context.sample = 'const x = "<script>"; // hello';
  const html = run('codeLineHtml(sample, "main.ts")');
  assert.ok(html.includes('tk-k'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(run('codeLineHtml("# comment", "main.py")').includes('tk-c'));
  assert.ok(!run('codeLineHtml("#id { color: red }", "main.css")').includes('tk-c'));
  assert.ok(run('codeLineHtml("SELECT * -- comment", "main.sql")').includes('tk-c'));
  assert.ok(run('codeIsPath("src/Screen.TSX")'));
  assert.equal(run('codeIsPath(".env")'), false);
});
