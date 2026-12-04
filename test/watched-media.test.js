'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const { test } = require('node:test');
const createMedia = require('../tv/watched-media');

test('normalizes chunked and capped MP4 ranges for webOS seeking', async t => {
  const video = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
  const calls = [];
  const media = createMedia(async (url, options) => {
    assert.equal(url, 'https://docker.surf/title.mp4');
    assert.equal(options.redirect, 'error');
    const [start, requestedEnd] = options.headers.Range.slice(6).split('-').map(Number);
    const end = Math.min(requestedEnd, start + 4, video.length - 1);
    calls.push([start, end]);
    return new Response(video.subarray(start, end + 1), { status: 206, headers: {
      'Content-Range': 'bytes ' + start + '-' + end + '/' + video.length,
      'Content-Type': 'video/mp4'
    } });
  });
  const server = http.createServer((req, res) => media.serve(req, res, req.url));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + media.register('https://docker.surf/title.mp4');
  const head = await fetch(url, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(video.length));
  assert.equal(head.headers.get('accept-ranges'), 'bytes');

  const initial = await fetch(url);
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get('content-length'), String(video.length));
  assert.equal(initial.headers.get('transfer-encoding'), null);
  assert.equal(await initial.text(), video.toString());

  const seek = await fetch(url, { headers: { Range: 'bytes=8-20' } });
  assert.equal(seek.status, 206);
  assert.equal(seek.headers.get('content-range'), 'bytes 8-20/' + video.length);
  assert.equal(seek.headers.get('content-length'), '13');
  assert.equal(await seek.text(), video.subarray(8, 21).toString());
  assert.deepEqual(calls.slice(-3), [[8, 12], [13, 17], [18, 20]]);

  const tail = await fetch(url, { headers: { Range: 'bytes=-3' } });
  assert.equal(await tail.text(), 'xyz');
  const invalid = await fetch(url, { headers: { Range: 'bytes=100-' } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */' + video.length);
});

test('registers only designated provider HTTPS URLs and rejects invalid upstream ranges', async t => {
  const media = createMedia(async () => new Response('not partial', { headers: { 'Content-Type': 'video/mp4' } }));
  for (const url of ['http://docker.surf/a.mp4', 'https://docker.surf:9999/a.mp4',
    'https://manifest.casa.example.org/a.mp4', 'https://user@manifest.casa/a.mp4', 'file:///tmp/movie']) {
    assert.equal(media.register(url), '');
  }
  const server = http.createServer((req, res) => media.serve(req, res, req.url));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/watched-media/invalid.mp4')).status, 404);
  const registered = media.register('https://manifest.casa/video');
  assert.equal((await fetch(base + registered)).status, 502);
});
