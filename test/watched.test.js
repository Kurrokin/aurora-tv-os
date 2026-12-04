'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { PassThrough } = require('node:stream');
const watched = require('../tv/watched');

function upstream(t, reply) {
  return t.mock.method(https, 'request', function (url, opts, callback) {
    const req = new PassThrough();
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('finish', function () {
      const result = reply(url, opts, Buffer.concat(chunks).toString());
      const res = new PassThrough();
      res.statusCode = result.status || 200;
      callback(res);
      res.end(typeof result.body === 'string' ? result.body : JSON.stringify(result.body));
    });
    return req;
  });
}

test('episode playback sends only the chosen episode and returns direct HTTPS sources', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-watched-'));
  const file = path.join(dir, 'watched.token');
  t.after(() => { fs.unlinkSync(file); fs.rmdirSync(dir); });
  fs.writeFileSync(file, 'fixture-user-session\n');
  const handle = watched(dir);
  const body = { id: 23, type: 'tv', season: 0, episode: 4, localKey: 'launcher-only' };
  const mock = upstream(t, (url, opts, data) => {
    assert.equal(url, 'https://watched.cx/api/tvapp/v1/play');
    assert.equal(opts.headers.Authorization, 'Bearer fixture-user-session');
    assert.deepEqual(JSON.parse(data), { tmdbId: 23, mediaType: 'tv', season: 0, episode: 4 });
    return { body: { access: 'fixture-metadata', stream: { sources: [
      { url: 'file:///etc/passwd' }, { url: 'https://example.org/video.mp4' }
    ] } } };
  });
  assert.equal((await handle('play', { id: 23, type: 'tv' }))[0], 400);
  assert.equal(mock.mock.callCount(), 0);
  const [status, result] = await handle('play', body);
  assert.equal(status, 200);
  assert.deepEqual(result.sources, ['https://example.org/video.mp4']);
  assert.deepEqual(result.variants, [{ url: 'https://example.org/video.mp4', quality: 'Original', server: '' }]);
});

test('unavailable streams and rejected sessions stay unavailable', async t => {
  const handle = watched(os.tmpdir());
  const target = { id: 19, type: 'movie' };
  let status = 200;
  const mock = upstream(t, () => ({ status, body: {
    stream: { placeholder: true, sources: [{ url: 'https://example.org/preview.mp4' }] }
  } }));
  assert.deepEqual(await handle('play', target), [200, { sources: [] }]);
  status = 401;
  assert.equal((await handle('play', target))[0], 401);
  assert.equal(mock.mock.callCount(), 2);
});

test('website category queries share a cache and map movie and anime titles to the correct player', async t => {
  const handle = watched(os.tmpdir());
  const flight = props => '<script>self.__next_f.push(' + JSON.stringify(
    [1, '17:' + JSON.stringify(['$', '$L1', null, props]) + '\n']) + ')</script>';
  const movie = { id: 11, title: 'Movie', poster_path: '/poster.jpg', release_date: '2026-12-04', overview: 'A {quoted} title.' };
  const anime = { id: 88, title: { english: 'Anime' }, coverImage: { large: 'https://example.org/poster.jpg' } };
  const query = upstream(t, (url, options) => {
    assert.equal(options.headers.Authorization, undefined);
    if (url.endsWith('/movies')) return { body: flight({ initialPage: { results: [movie] } }) };
    assert.ok(url.endsWith('/anime'));
    return { body: '<a href="/tv/452?s=2&amp;e=1&amp;back=%2Fanime%2F88"></a>' +
      flight({ initial: { rows: [{ media: [anime] }, { media: [anime] }] } }) };
  });
  const movies = await Promise.all([handle('category', { category: 'movie' }), handle('category', { category: 'movie' })]);
  assert.equal(query.mock.callCount(), 1);
  assert.equal(movies[0][0], 200);
  assert.equal(movies[0][1].items[0].poster, 'https://image.tmdb.org/t/p/w342/poster.jpg');
  assert.deepEqual(movies[0], movies[1]);
  const [status, animePage] = await handle('category', { category: 'anime' });
  assert.equal(status, 200);
  assert.deepEqual(animePage.items.map(item => [item.type, item.id, item.season, item.animeId]), [['tv', 452, 2, 88]]);
});
