'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const home = require('../tv/home');

test('consolidated Home operates with the duplicate package absent', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-home-'));
  const stage = path.join(base, 'home-app');
  fs.mkdirSync(stage);
  const files = [path.join(base, 'home-standalone'), path.join(stage, 'appinfo.json'), path.join(stage, 'main.js')];
  t.after(() => {
    files.forEach(f => { if (fs.existsSync(f)) fs.unlinkSync(f); });
    fs.rmdirSync(stage); fs.rmdirSync(base);
  });
  fs.writeFileSync(files[0], '');
  fs.writeFileSync(files[1], JSON.stringify({ id: home.LG_HOME, type: 'web', version: '1.10.1' }));
  fs.writeFileSync(files[2], '');
  const instance = home({ stageDir: stage, auroraDir: path.join(base, 'absent-duplicate') });
  assert.equal(instance.stage().ok, true);
  assert.equal(instance.manifest().version, '1.10.1');
  assert.equal(instance.manifest().id, home.LG_HOME);
  fs.unlinkSync(files[2]);
  assert.equal(instance.stage().ok, false);
});
