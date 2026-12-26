// The new-packs strip of 見つける (app/js/features/pack-new.js): which catalog packs count as new, and hiding it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const store = new Map();
const context = vm.createContext({
  iso: d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
  document: { addEventListener() {} },
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/js/features/pack-new.js'), 'utf8'), context);
const run = (expression, values = {}) => {
  Object.assign(context, values);
  return JSON.parse(vm.runInContext(`JSON.stringify(${expression})`, context));
};
const pack = (id, ...dates) => ({ id, name: id, history: dates.map(date => ({ version: '1', date })) });

test('the first day is the oldest history entry, whatever the order', () => {
  assert.equal(run('packFirstDay(p)', { p: pack('a', '2026-12-24', '2026-12-15', '2026-12-20') }), '2026-12-15');
  assert.equal(run('packFirstDay(p)', { p: pack('a') }), '');
  assert.equal(run('packFirstDay(p)', { p: { history: [{ date: 'soon' }, { date: '2026-12-01' }] } }), '2026-12-01');
});

test('new means first in a catalog within the last 14 days, not in the future', () => {
  const today = '2026-12-26';
  assert.equal(run('packIsFresh(p, t)', { p: pack('a', '2026-12-26'), t: today }), true);
  assert.equal(run('packIsFresh(p, t)', { p: pack('a', '2026-12-13'), t: today }), true);
  assert.equal(run('packIsFresh(p, t)', { p: pack('a', '2026-12-12'), t: today }), false);
  assert.equal(run('packIsFresh(p, t)', { p: pack('a', '2026-12-27'), t: today }), false);
  // an old pack with a recent update is not new
  assert.equal(run('packIsFresh(p, t)', { p: pack('a', '2026-12-24', '2026-11-30'), t: today }), false);
  assert.equal(run('packIsFresh(p, t)', { p: pack('a', '2027-01-01'), t: '2027-01-10' }), true);   // across the year
});

test('the strip leaves out packs that are here, withdrawn or official, newest first, at most 4', () => {
  const packs = [
    pack('old', '2026-11-30'),
    { ...pack('here', '2026-12-24'), installed: true },
    { ...pack('gone', '2026-12-24'), revoked: { note: 'x' } },
    { ...pack('same-id', '2026-12-24'), id_in_use: true },
    { ...pack('official', '2026-12-24'), official: true },
    pack('b', '2026-12-21'), pack('c', '2026-12-24'), pack('a', '2026-12-24'),
    pack('d', '2026-12-15'), pack('e', '2026-12-13'),
  ];
  assert.deepEqual(run('packNewItems(ps, "2026-12-26").map(p => p.id)', { ps: packs }), ['a', 'c', 'b', 'd']);
  assert.deepEqual(run('packNewItems(null, "2026-12-26")'), []);
});

test('hiding keeps the strip closed until a newer pack arrives', () => {
  const packs = [pack('a', '2026-12-24'), pack('b', '2026-12-21')];
  assert.deepEqual(run('packNewItems(ps, "2026-12-26", "2026-12-24")', { ps: packs }), []);
  packs.push(pack('c', '2026-12-25'));
  assert.deepEqual(run('packNewItems(ps, "2026-12-26", "2026-12-24").map(p => p.id)', { ps: packs }), ['c']);
  assert.equal(run('packNewHidden()'), '');
  store.set('packs-new-hidden', '2026-12-24');
  assert.equal(run('packNewHidden()'), '2026-12-24');
});
