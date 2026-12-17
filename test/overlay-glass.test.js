'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../tv/aurorad.js'), 'utf8');

function harness() {
  let finish, captures = 0, now = 100;
  const context = vm.createContext({ performance: { now: () => now }, log() {},
    luna() { captures++; return new Promise(resolve => { finish = resolve; }); },
    getPicture() { return 'fresh'; } });
  const run = js => vm.runInContext(js, context);
  run(source.slice(source.indexOf('const GLASS_SHOT ='), source.indexOf('const ICON_ROOTS =')));
  return { run, finish() { finish({ returnValue: true }); }, captures: () => captures, advance() { now += 1500; } };
}
test('rapid double press cancels the pending toggle with only one capture', async () => {
  const h = harness();
  const first = h.run("prepareGlass('inputs')");
  assert.equal(await h.run("prepareGlass('inputs')"), false);
  h.finish();
  assert.equal(await first, false);
  assert.equal(h.captures(), 1);
});
test('switching between buttons during capture opens only the requested final surface', async () => {
  const h = harness();
  const a = h.run("prepareGlass('control-center')"), b = h.run("prepareGlass('inputs')");
  h.finish();
  assert.deepEqual(await Promise.all([a, b]), [false, true]);
  assert.equal(h.captures(), 1);
});
test('picture prefetch belongs to one launch, expires and can only be read once', async () => {
  const h = harness(), prepare = 'openingPicture = { stamp: 17, at: performance.now(), result: Promise.resolve("prefetched") }';
  h.run(prepare);
  assert.equal(await h.run('drawerPicture(12)'), 'fresh');
  assert.equal(await h.run('drawerPicture(17)'), 'prefetched');
  assert.equal(await h.run('drawerPicture(17)'), 'fresh');
  h.run(prepare);
  h.advance();
  assert.equal(await h.run('drawerPicture(17)'), 'fresh');
});
