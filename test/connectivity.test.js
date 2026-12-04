'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path').posix;
const createConnectivity = require('../tv/connectivity');

function setup() {
  const files = new Map(), links = new Map(), calls = [];
  const active = new Set(['airplay-adaptor.service', 'chromecast-provisioning.service', 'miracast.service',
    'ssdp-discovery-lgtv.service', 'voiceconductor.service', 'voiceinput.service',
    'nudge.service', 'connman.service', 'luna-bus.service']);
  const installed = [...active, 'vendor-voice.service'];
  const fs = {
    mkdirSync() {},
    existsSync(file) { return files.has(file) || links.has(file); },
    readFileSync(file) { if (!files.has(file)) throw new Error('missing file'); return files.get(file); },
    writeFileSync(file, value) { files.set(file, value); },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    readlinkSync(file) { if (!links.has(file)) throw new Error('missing link'); return links.get(file); },
    symlinkSync(target, file) { assert.ok(!this.existsSync(file)); links.set(file, target); },
    unlinkSync(file) { assert.ok(links.delete(file)); }
  };
  let reloadFailed = false, showStates = false;
  const opts = {
    fs, path, log() {}, base: '/state', runtime: '/runtime', masks: '/masks', individualMasks: '/individual',
    optional: ['nudge.service'],
    async run(args) {
      calls.push(args);
      if (args[0] === 'list-unit-files') return installed.map(unit => unit +
        (links.has('/masks/' + unit) || links.has('/individual/' + unit) ? ' masked' : ' enabled')).join('\n');
      if (args[0] === 'list-units') return Array.from(active, unit => unit + ' loaded active running').join('\n');
      if (args[0] === 'daemon-reload' && reloadFailed) return null;
      if (args[0] === 'stop') for (const unit of args.slice(2)) active.delete(unit);
      if (args[0] === 'start') for (const unit of args.slice(2)) active.add(unit);
      if (args[0] === 'show' && showStates) return args.slice(3).map(unit => [
        'Id=' + unit, 'LoadState=' + (links.has('/masks/' + unit) ? 'masked' : 'loaded'),
        'ActiveState=' + (active.has(unit) ? 'active' : 'inactive')
      ].join('\n')).join('\n\n');
      return '';
    }
  };
  return { create: () => createConnectivity(opts), files, links, calls, active, installed,
    failReload(fail, inspect = false) { reloadFailed = fail; showStates = inspect; } };
}

test('default shortcuts hold down five detected features and leave other services active', async () => {
  const s = setup();
  const controls = s.create();
  const result = await controls.status();
  for (const id of ['airplay', 'chromecast', 'miracast', 'discovery', 'voice'])
    assert.deepEqual(result[id], { enabled: false, available: true, applied: true });
  assert.deepEqual(result.webos, { enabled: true, available: true, applied: true });
  assert.deepEqual([...s.active], ['nudge.service', 'connman.service', 'luna-bus.service']);
  assert.equal(s.links.size, 6);
  assert.equal(controls.supports('__proto__'), false);
});

test('choices persist and enabling removes only Aurora masks', async () => {
  const s = setup();
  s.links.set('/individual/nudge.service', '/dev/null');
  const controls = s.create();
  await controls.status();
  await Promise.all([controls.set('airplay', true), controls.set('voice', true), controls.set('webos', false)]);
  assert.ok(s.active.has('airplay-adaptor.service'));
  assert.ok(s.active.has('voiceconductor.service'));
  assert.ok(s.active.has('voiceinput.service'));
  assert.ok(!s.active.has('nudge.service'));
  const restarted = s.create();
  const result = await restarted.status();
  assert.equal(result.webos.enabled, false);
  assert.equal(result.airplay.enabled, true);
  assert.equal(result.voice.enabled, true);
  assert.equal((await restarted.set('webos', true)).webos.applied, true);
  assert.equal(s.links.get('/individual/nudge.service'), '/dev/null');
  assert.ok(!s.active.has('nudge.service'));
});

test('unavailable features are distinct from failed reloads, which can be retried', async () => {
  const s = setup();
  s.installed.splice(s.installed.indexOf('miracast.service'), 1);
  s.failReload(true);
  const controls = s.create();
  const initial = await controls.status();
  assert.equal(initial.miracast.available, false);
  assert.equal(initial.airplay.available, true);
  assert.equal(initial.airplay.applied, false);
  s.failReload(false);
  const after = await controls.set('airplay', false);
  assert.equal(after.airplay.applied, true);
  assert.equal(s.calls.filter(args => args[0] === 'daemon-reload').length, 2);
  const masked = setup();
  masked.failReload(true, true);
  const verified = await masked.create().status();
  assert.equal(verified.airplay.applied, true);
  assert.equal(verified.webos.applied, true);
});
