'use strict';
const assert = require('assert');
const mediaIdle = require('../tv/idle');

const empty = { returnValue: true, foregroundAppInfo: [] };
assert.strictEqual(mediaIdle(empty, []), true);
assert.strictEqual(mediaIdle({ returnValue: true, foregroundAppInfo: [{ playing: true }] }, []), false);
assert.strictEqual(mediaIdle({ returnValue: true, foregroundAppInfo: [{ playState: 'playing' }] }, []), false);
assert.strictEqual(mediaIdle({ returnValue: true, foregroundAppInfo: [{ playState: 'buffering' }] }, []), false);
// The C4 can report no foreground media while a decoder pipeline holds resources.
assert.strictEqual(mediaIdle(empty, [{ type: 'media', resource: [{ resource: 'VDEC', index: 0 }] }]), false);
assert.strictEqual(mediaIdle(empty, [{ type: 'tv', resource: [{ resource: 'HDMI_INPUT', index: 2 }] }]), false);
const backgroundHdmi = { type: 'tv', is_foreground: false, is_focus: false, currentAppId: 'com.webos.app.hdmi3',
  resource: [{ resource: 'HDMI_INPUT', index: 2 }, { resource: 'VHDMIRX', index: 0 }] };
assert.strictEqual(mediaIdle(empty, [backgroundHdmi]), true);
assert.strictEqual(mediaIdle(empty, [Object.assign({}, backgroundHdmi, { is_foreground: true })]), false);
assert.strictEqual(mediaIdle(empty, [Object.assign({}, backgroundHdmi, { is_focus: true })]), false);
assert.strictEqual(mediaIdle(empty, [backgroundHdmi, { type: 'media', resource: [{ resource: 'VDEC' }] }]), false);
assert.strictEqual(mediaIdle(empty, [{ type: 'vtclient', resource: [] }]), true);
assert.strictEqual(mediaIdle({ returnValue: false }, []), false);
assert.strictEqual(mediaIdle(empty, { returnValue: false, errorText: 'timeout' }), false);
assert.strictEqual(mediaIdle(empty, [{ id: 'unknown-pipeline' }]), false);
assert.strictEqual(mediaIdle({ returnValue: true }, []), false);
console.log('15 idle media safety checks passed');
