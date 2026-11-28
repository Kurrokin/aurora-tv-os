'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const createPlex = require('../tv/plex');

function client(id) {
  return createPlex({
    fs: { readFileSync: () => JSON.stringify({
      clientId: 'aurora', token: 'account-token',
      server: { id: id, token: 'server-token', uri: 'https://plex.example', local: true }
    }) },
    log: () => {}
  });
}

test('PlxNative launch scopes playback to the server without passing Plex credentials', async () => {
  const [status, params] = await client('my-server').handle('native', { key: '12345' });
  assert.equal(status, 200);
  assert.deepEqual(params, { plex: { server: 'my-server', ratingKey: '12345', action: 'play' } });
});

test('refuses malformed keys and a missing server identity', async () => {
  const plex = client('my-server');
  for (const key of ['', '-1', '4/children', '1'.repeat(21)]) {
    assert.equal((await plex.handle('native', { key }))[0], 400);
  }
  assert.equal((await client().handle('native', { key: '42' }))[0], 409);
});
