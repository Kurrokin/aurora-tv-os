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
    assert.equal(opts.headers['X-Watched-Provider-Routes'], '1');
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
  assert.deepEqual(await handle('play', target), [200, { sources: [], servers: [], unavailable: true, limited: false,
    site: 'https://watched.cx/movie/19' }]);
  status = 401;
  assert.equal((await handle('play', target))[0], 401);
  assert.equal(mock.mock.callCount(), 2);
});

test('browse queries share a cache and preserve playable movie and anime IDs', async t => {
  const handle = watched(os.tmpdir());
  const movie = { id: 11, type: 'movie', title: 'Movie', poster: 'https://image.tmdb.org/t/p/w342/poster.jpg' };
  const anime = { id: 452, type: 'tv', title: 'Anime', poster: 'https://example.org/poster.jpg' };
  const query = upstream(t, (url, options) => {
    assert.equal(options.headers.Authorization, undefined);
    if (url.endsWith('/browse/movies')) return { body: { hero: [movie], rails: [{ items: [movie, anime] }] } };
    assert.ok(url.endsWith('/browse/anime'));
    return { body: { rails: [{ items: [anime] }, { items: [anime] }] } };
  });
  const movies = await Promise.all([handle('category', { category: 'movie' }), handle('category', { category: 'movie' })]);
  assert.equal(query.mock.callCount(), 1);
  assert.equal(movies[0][0], 200);
  assert.equal(movies[0][1].items[0].poster, 'https://image.tmdb.org/t/p/w342/poster.jpg');
  assert.deepEqual(movies[0], movies[1]);
  const [status, animePage] = await handle('category', { category: 'anime' });
  assert.equal(status, 200);
  assert.deepEqual(animePage.items.map(item => [item.type, item.id, item.anime]), [['tv', 452, true]]);
});

test('placeholder playback resolves the first working API server and labels the source', async t => {
  const handle = watched(os.tmpdir()), attempts = [];
  upstream(t, (url, opts, data) => {
    const request = JSON.parse(data);
    if (url.endsWith('/play')) {
      assert.equal(opts.headers['X-Watched-Provider-Routes'], '1');
      assert.ok(!Object.hasOwn(request, 'server'));
      return { body: { stream: { placeholder: true, sources: [] }, servers: [
        { id: 'opaque', name: 'Opaque', resolver: 'box' }, { id: 'offline', name: 'Offline', online: false },
        { id: 'empty', name: 'Empty', resolver: 'api' }, { id: 'working', name: 'Working', resolver: 'api' }
      ] } };
    }
    assert.ok(url.endsWith('/server'));
    attempts.push(request);
    if (request.server === 'empty') return { status: 404, body: { stream: null } };
    assert.equal(request.server, 'working');
    return { body: { stream: { sources: [{ url: 'https://example.org/movie.mp4', quality: '720p' }] } } };
  });
  const [status, result] = await handle('play', { id: 19, type: 'movie' });
  assert.equal(status, 200);
  assert.equal(result.server, 'working');
  assert.equal(result.variants[0].server, 'working');
  assert.deepEqual(attempts, [
    { tmdbId: 19, mediaType: 'movie', server: 'empty' }, { tmdbId: 19, mediaType: 'movie', server: 'working' }
  ]);
  attempts.length = 0;
  assert.equal((await handle('play', { id: 19, type: 'movie', server: 'working' }))[1].sources.length, 1);
  assert.deepEqual(attempts.map(a => a.server), ['working']);
});

test('an episode missing from the API provider plays through its authorized Kitsune route', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-watched-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'watched.token'), 'fixture-device-session');
  const handle = watched(dir), calls = [];
  const target = { id: 324502, type: 'tv', season: 1, episode: 2 };
  const request = { tmdbId: 324502, mediaType: 'tv', season: 1, episode: 2 };
  const caption = { url: '/m/test-caption', label: 'English (CC)', language: 'en' };
  upstream(t, (url, options, body) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path.endsWith('/play')) {
      assert.deepEqual(JSON.parse(body), request);
      return { body: { stream: { placeholder: true }, servers: [
        { id: 'kitsune', name: 'Kitsune', resolver: 'box' },
        { id: 'jycdn', name: 'Phoenix', resolver: 'api' }
      ], access: { boxes: ['m.voltality.xyz'], routes: { kitsune: {
        mount: 'k', path: '/v1/anime/212888/2', ticket: 'fixture-route-ticket'
      } } } } };
    }
    if (path.endsWith('/server')) {
      assert.deepEqual(JSON.parse(body), { ...request, server: 'jycdn' });
      return { status: 404, body: { stream: null } };
    }
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.method, 'GET');
    if (path === '/k/m/test-caption') return { body: 'WEBVTT' };
    if (path === '/k/m/test-playlist') return { body: '#EXTM3U\n#EXTINF:6,\nsegment-1.ts\n' };
    if (path === '/k/m/segment-1.ts') { assert.equal(options.headers.Range, 'bytes=0-0'); return { status: 206, body: 'x' }; }
    assert.equal(url, 'https://m.brightside.rest/k/v1/anime/212888/2?audio=dual&server=all&ticket=fixture-route-ticket');
    return { body: { ok: true, streams: [
      { kind: 'hls', url: '/m/test-playlist', captions: [caption] },
      { kind: 'hls', url: '/m/test-playlist-alternate', captions: [caption] },
      { kind: 'hls', url: '/../../outside' },
      { kind: 'hls', url: '//example.org/outside' }
    ] } };
  });
  const [status, result] = await handle('play', target);
  assert.equal(status, 200);
  assert.deepEqual(calls, ['/api/tvapp/v1/play', '/k/v1/anime/212888/2', '/k/m/test-playlist', '/k/m/segment-1.ts']);
  assert.equal(result.server, 'kitsune');
  assert.deepEqual(result.sources, ['https://m.brightside.rest/k/m/test-playlist', 'https://m.brightside.rest/k/m/test-playlist-alternate']);
  assert.ok(result.variants.every(source => source.kind === 'hls'));
  assert.deepEqual(result.subtitles, [{ id: '1', label: 'English (CC)', language: 'en', url: 'https://m.brightside.rest/k/m/test-caption' }]);
  assert.equal(result.site, 'https://watched.cx/tv/324502?s=1&e=2');
  assert.doesNotMatch(JSON.stringify(result), /fixture-route-ticket|fixture-device-session/);
  calls.length = 0;
  assert.deepEqual(await handle('subtitle', { ...target, server: 'kitsune', track: '1' }), [200, { text: 'WEBVTT' }]);
  assert.deepEqual(calls, ['/k/m/test-caption'], 'the subtitle fallback reuses the playback it belongs to');
});

test('does not send tickets to unsupported box hosts, mounts, or paths', async t => {
  const handle = watched(os.tmpdir());
  const route = { mount: 'k', path: '/v1/anime/212888/2', ticket: 'fixture-ticket' };
  let access;
  const mock = upstream(t, () => ({ body: { stream: { placeholder: true }, access,
    servers: [{ id: 'kitsune', name: 'Kitsune', resolver: 'box' }] } }));
  for (access of [
    { boxes: ['example.org'], routes: { kitsune: route } },
    { boxes: ['m.voltality.xyz'], routes: { kitsune: { ...route, mount: 'e' } } },
    { boxes: ['m.voltality.xyz'], routes: { kitsune: { ...route, path: '/v1/../other' } } },
    { boxes: ['m.voltality.xyz'], routes: { kitsune: route }, expiresAt: Date.now() - 1000 }
  ]) {
    assert.deepEqual(await handle('play', { id: 324502, type: 'tv', season: 1, episode: 2 }), [200, { sources: [], servers: [],
      unavailable: true, limited: false, site: 'https://watched.cx/tv/324502?s=1&e=2' }]);
  }
  assert.equal(mock.mock.callCount(), 4);
});

test('every box is asked under brightside.rest first, as the site does; the published host is the fallback', async t => {
  const handle = watched(os.tmpdir()), hosts = [];
  const target = { id: 324502, type: 'tv', season: 1, episode: 2 };
  let mirrorStatus = 404;
  upstream(t, (url, options) => {
    const endpoint = new URL(url);
    if (endpoint.hostname === 'watched.cx') return { body: { stream: { placeholder: true },
      servers: [{ id: 'kitsune', name: 'Kitsune', resolver: 'box' }],
      access: { boxes: ['m.voltality.xyz'], routes: { kitsune: { path: '/v1/anime/212888/2', mount: 'k', ticket: 'fixture-ticket' } } } } };
    if (endpoint.pathname === '/k/m/video') return { body: '#EXTM3U\n#EXTINF:6,\nsegment.ts\n' };
    if (endpoint.pathname === '/k/m/segment.ts') return { status: 206, body: 'x' };
    hosts.push(endpoint.hostname);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(endpoint.searchParams.get('ticket'), 'fixture-ticket');
    assert.equal(endpoint.pathname, '/k/v1/anime/212888/2');
    if (endpoint.hostname === 'm.brightside.rest') return { status: mirrorStatus, body: {} };
    return { body: { ok: true, streams: [{ kind: 'hls', url: '/m/video',
      captions: [{ label: 'English', url: '/m/captions' }] }] } };
  });
  const [status, play] = await handle('play', target);
  assert.equal(status, 200);
  assert.deepEqual(hosts, ['m.brightside.rest', 'm.voltality.xyz']);
  assert.deepEqual(play.sources, ['https://m.voltality.xyz/k/m/video']);
  assert.equal(play.subtitles[0].url, 'https://m.voltality.xyz/k/m/captions');
  hosts.length = 0;
  mirrorStatus = 403;
  const [refusedStatus, refused] = await handle('play', target);
  assert.equal(refusedStatus, 200, 'a refused box ticket leaves the other servers to play, not an error');
  assert.equal(refused.unavailable, true);
  assert.deepEqual(hosts, ['m.brightside.rest']);
});

test('recovers from a temporary anime provider error and preserves rate-limit responses', async t => {
  const handle = watched(os.tmpdir());
  let attempts = 0, limited = false;
  upstream(t, url => {
    const endpoint = new URL(url);
    if (endpoint.hostname === 'watched.cx') return { body: { stream: { placeholder: true },
      servers: [{ id: 'kitsune', name: 'Kitsune', resolver: 'box' }], access: { boxes: ['m.brightside.rest'],
        routes: { kitsune: { path: '/v1/anime/212888/1', mount: 'k', ticket: 'fixture-ticket' } } } } };
    assert.equal(endpoint.hostname, 'm.brightside.rest');
    if (endpoint.pathname === '/k/m/video') return { body: '#EXTM3U\n#EXTINF:6,\nsegment.ts\n' };
    if (endpoint.pathname === '/k/m/segment.ts') return { status: 206, body: 'x' };
    attempts++;
    if (limited) return {status:429,body:{}};
    if (attempts === 1) return {status:503,body:{}};
    return { body: { ok:true,streams:[{kind:'hls',url:'/m/video'}] } };
  });
  const target = {id:324502,type:'tv',season:1,episode:1};
  assert.equal((await handle('play',target))[1].sources.length,1);
  assert.equal(attempts,2);
  limited = true;
  const [status, busy] = await handle('play',target);
  assert.equal(status, 200);
  assert.deepEqual([busy.unavailable, busy.limited], [true, true], 'a server at its limit is reported with the site to try');
  assert.equal(attempts,3);
});

test('the TV submenu receives the site layout: spotlight art, titled rows, title pages and episode stills', async t => {
  const handle = watched(fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-watched-layout-')));
  const show = { id: 324502, type: 'tv', title: 'Overgeared', year: '2026', poster: 'https://image.tmdb.org/t/p/w342/p.jpg',
    backdrop: 'https://image.tmdb.org/t/p/w1280/b.jpg', logo: 'https://image.tmdb.org/t/p/w500/l.png', meta: ['Series', 'Animation', '2026'] };
  let homeCalls = 0;
  upstream(t, url => {
    if (url.endsWith('/home')) {
      homeCalls++;
      return { body: { hero: [show], rails: [{ key: 'top10-shows', title: 'Top 10 Shows Today', kind: 'top10', items: [show] },
        { key: 'empty', title: 'Empty', kind: 'standard', items: [] }, { key: 'x', title: 'Odd', kind: 'other', items: [show] }] } };
    }
    if (url.endsWith('/play')) return { body: { stream: { placeholder: true }, target: { kind: 'vod' } } };
    if (url.endsWith('/title/tv/324502')) {
      return { body: { title: show, genre: 'Animation', extent: '1 Season', rating: null, credits: ['Cast: A', 7],
        seasons: [{ number: 1, name: 'Season 1', count: 10 }, { number: 'x' }], similar: [show, { id: 'bad' }] } };
    }
    assert.ok(url.endsWith('/title/tv/324502/season/1?page=1'));
    return { body: { pages: 1, episodes: [{ number: 1, title: 'Legendary Class', overview: 'Grid…', runtime: 24,
      still: 'https://image.tmdb.org/t/p/w500/s.jpg' }, { number: 2, title: '', still: 'javascript:alert(1)' }] } };
  });
  const [, home] = await handle('home', {});
  assert.equal(home.hero[0].logo, 'https://image.tmdb.org/t/p/w500/l.png');
  assert.deepEqual(home.rails.map(rail => [rail.key, rail.title, rail.kind, rail.items.length]),
    [['top10-shows', 'Top 10 Shows Today', 'top10', 1], ['x', 'Odd', 'standard', 1]]);
  await handle('home', {});
  assert.equal(homeCalls, 1);
  await handle('home', { refresh: true });
  assert.equal(homeCalls, 2, 'Refresh reads the catalog again instead of the five-minute copy');
  const [status, title] = await handle('title', { id: 324502, type: 'tv' });
  assert.equal(status, 200);
  assert.deepEqual([title.title.title, title.genre, title.extent, title.rating, title.credits], ['Overgeared', 'Animation', '1 Season', '', ['Cast: A']]);
  assert.deepEqual(title.seasons, [{ number: 1, name: 'Season 1', count: 10 }]);
  assert.equal(title.similar.length, 1);
  const [, season] = await handle('episodes', { id: 324502, season: 1, page: 1 });
  assert.deepEqual(season.episodes, [
    { number: 1, title: 'Legendary Class', overview: 'Grid…', still: 'https://image.tmdb.org/t/p/w500/s.jpg', runtime: 24 },
    { number: 2, title: 'Episode 2', overview: '', still: '' }
  ]);
  assert.equal((await handle('title', { id: 324502, type: 'person' }))[0], 400);
});

test('playback reaches Raf the way the site does, and asks the box servers in parallel with the API servers', async t => {
  const handle = watched(os.tmpdir()), calls = [];
  const target = { id: 294607, type: 'tv', season: 1, episode: 1 };
  upstream(t, (url, options, body) => {
    const endpoint = new URL(url);
    if (endpoint.hostname === 'watched.cx' && endpoint.pathname.endsWith('/play')) {
      return { body: { stream: { sources: [], kind: 'hls', placeholder: true }, servers: [
        { id: 'vega', name: 'Vega (4K)', resolver: 'api' },
        { id: 'iris', name: 'Iris (multi-audio)', resolver: 'box', audioLookup: true },
        { id: 'margiela', name: 'Raf', resolver: 'box' }
      ], access: { boxes: ['eu.voltality.xyz', 'east.voltality.xyz', 'evil.example.org'], routes: {
        margiela: { path: '/v1/tv/294607/1/1', ticket: 'wt1.raf', mount: 'g' },
        iris: { path: '/v1/tv/294607/1/1', ticket: 'wt1.iris', boxes: ['iris.voltality.xyz'], mount: 'i' }
      }, expiresAt: Date.now() + 3600000 } } };
    }
    calls.push(endpoint.hostname + endpoint.pathname);
    if (endpoint.hostname === 'watched.cx') return { status: 404, body: { stream: null } };
    if (endpoint.hostname.startsWith('iris.')) return { status: 404, body: {} };
    assert.equal(endpoint.hostname, 'clubpenguin.quest');
    if (endpoint.pathname === '/eu/g/m/playlist/') return { body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1920x1080\nhd/\n' };
    if (endpoint.pathname === '/eu/g/m/playlist/hd/') return { body: '#EXTM3U\n#EXTINF:4,\nsegment-a\n' };
    if (endpoint.pathname === '/eu/g/m/playlist/hd/segment-a') return { status: 206, body: 'x' };
    assert.equal(endpoint.pathname, '/eu/g/v1/tv/294607/1/1');
    assert.equal(endpoint.searchParams.get('ticket'), 'wt1.raf');
    assert.equal(endpoint.searchParams.get('server'), 'auto');
    return { body: { ok: true, source: 'h7-a', streams: [{ kind: 'hls', url: '/m/playlist/', captions: [] }] } };
  });
  const [status, play] = await handle('play', target);
  assert.equal(status, 200);
  assert.deepEqual(play.servers.map(s => s.id), ['vega', 'iris', 'margiela'], "Watched's order is kept");
  assert.ok(calls.includes('iris.brightside.rest/i/v1/tv/294607/1/1'));
  assert.ok(calls.includes('watched.cx/api/tvapp/v1/server'));
  assert.ok(calls.includes('clubpenguin.quest/eu/g/m/playlist/hd/segment-a'));
  assert.ok(!calls.some(call => call.startsWith('evil.')));
  assert.equal(play.server, 'margiela');
  assert.deepEqual(play.sources, ['https://clubpenguin.quest/eu/g/m/playlist/']);
  assert.doesNotMatch(JSON.stringify(play), /wt1\./);
});

test('a Raf source whose segments fail is excluded and the box asked for another', async t => {
  const handle = watched(os.tmpdir()), asked = [];
  upstream(t, url => {
    const endpoint = new URL(url);
    if (endpoint.pathname.endsWith('/play')) return { body: { stream: { placeholder: true },
      servers: [{ id: 'margiela', name: 'Raf', resolver: 'box' }],
      access: { boxes: ['eu.voltality.xyz'], routes: { margiela: { path: '/v1/movie/7', ticket: 'raf', mount: 'g' } } } } };
    if (endpoint.pathname === '/eu/g/v1/movie/7') {
      asked.push(endpoint.searchParams.get('exclude'));
      const source = asked.length === 1 ? 'bad' : 'good';
      return { body: { ok: true, source, streams: [{ kind: 'hls', url: '/m/' + source + '/' }] } };
    }
    if (endpoint.pathname.endsWith('/') ) return { body: '#EXTM3U\n#EXTINF:4,\nseg\n' };
    return { status: endpoint.pathname.startsWith('/eu/g/m/bad/') ? 502 : 206, body: 'x' };
  });
  const [status, play] = await handle('play', { id: 7, type: 'movie' });
  assert.equal(status, 200);
  assert.deepEqual(asked, [null, 'bad']);
  assert.deepEqual(play.sources, ['https://clubpenguin.quest/eu/g/m/good/']);
});

test('an anime episode that aired before TMDB lists it is added to the last page', async t => {
  const handle = watched(fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-watched-aired-')));
  const calls = [];
  upstream(t, (url, options, body) => {
    const endpoint = new URL(url);
    calls.push(endpoint.hostname + endpoint.pathname);
    if (endpoint.hostname === 'graphql.anilist.co') {
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(body).variables, { id: 212888 });
      return { body: { data: { Media: { episodes: 12, status: 'RELEASING', nextAiringEpisode: { episode: 12 } } } } };
    }
    if (endpoint.pathname.endsWith('/play')) {
      assert.deepEqual(JSON.parse(body), { tmdbId: 324502, mediaType: 'tv', season: 1, episode: 1 });
      return { body: { stream: { placeholder: true }, target: { kind: 'anime', anilistId: 212888, episode: 1 } } };
    }
    assert.equal(endpoint.pathname, '/api/tvapp/v1/title/tv/324502/season/1');
    return { body: { pages: 1, total: 10, episodes: Array.from({ length: 10 }, (_, i) => ({ number: i + 1, title: 'E' + (i + 1) })) } };
  });
  const [status, season] = await handle('episodes', { id: 324502, season: 1, page: 1, anime: true });
  assert.equal(status, 200);
  assert.deepEqual(season.episodes.slice(-2).map(e => [e.number, e.title, !!e.aired]), [[10, 'E10', false], [11, 'Episode 11', true]]);
  assert.equal(season.total, 11);
  calls.length = 0;
  await handle('episodes', { id: 324502, season: 1, page: 1, anime: true });
  assert.deepEqual(calls, ['watched.cx/api/tvapp/v1/title/tv/324502/season/1'], 'the airing count is kept for 30 minutes');
});

test('a box provider whose segments fail is skipped for the next server', async t => {
  const handle = watched(os.tmpdir()), calls = [];
  upstream(t, (url, options, body) => {
    const endpoint = new URL(url);
    calls.push(endpoint.hostname + endpoint.pathname);
    if (endpoint.pathname.endsWith('/play')) return { body: { stream: { placeholder: true }, servers: [
      { id: 'kitsune', name: 'Kitsune', resolver: 'box' }, { id: 'jycdn', name: 'Phoenix', resolver: 'api' }
    ], access: { boxes: ['m.brightside.rest'], routes: { kitsune: { path: '/v1/anime/212888/10', mount: 'k', ticket: 't' } } } } };
    if (endpoint.pathname.endsWith('/server')) return { body: { stream: { sources: [{ url: 'https://manifest.casa/p/x', quality: '1080p', kind: 'mp4' }] } } };
    if (endpoint.pathname === '/k/v1/anime/212888/10') return { body: { ok: true, streams: [{ kind: 'hls', url: '/m/master' }] } };
    if (endpoint.pathname === '/k/m/master') return { body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n../m/variant\n' };
    if (endpoint.pathname === '/k/m/variant') return { body: '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:6,\nsegment\n' };
    assert.equal(endpoint.pathname, '/k/m/segment');
    return { status: 502, body: { error: 'error' } };
  });
  const [status, play] = await handle('play', { id: 324502, type: 'tv', season: 1, episode: 10 });
  assert.equal(status, 200);
  assert.equal(play.server, 'jycdn');
  assert.deepEqual(play.sources, ['https://manifest.casa/p/x']);
  assert.ok(calls.includes('m.brightside.rest/k/m/segment'));
  calls.length = 0;
  const [, again] = await handle('play', { id: 324502, type: 'tv', season: 1, episode: 11 });
  assert.equal(again.server, 'jycdn');
  assert.ok(!calls.some(call => call.includes('/k/')), 'a box whose segments failed is left out for ten minutes');
  assert.deepEqual(again.servers.map(s => [s.id, s.online]), [['jycdn', true], ['kitsune', false]]);
  calls.length = 0;
  assert.deepEqual(await handle('refresh', {}), [200, { ok: true }]);
  await handle('play', { id: 324502, type: 'tv', season: 1, episode: 11 });
  assert.ok(!calls.some(call => call.includes('/k/')), 'Refresh re-reads the catalogs, not the servers known to fail');
});

test('a slow box server does not hold up the next API server', async t => {
  const handle = watched(os.tmpdir()), order = [];
  t.mock.method(https, 'request', function (url, opts, callback) {
    const req = new PassThrough(), chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('finish', function () {
      const endpoint = new URL(url);
      order.push([endpoint.pathname, Date.now()]);
      let status = 200, body, wait = 0;
      if (endpoint.pathname.endsWith('/play')) body = { stream: { placeholder: true }, servers: [
        { id: 'kitsune', name: 'Kitsune', resolver: 'box' }, { id: 'jycdn', name: 'Phoenix', resolver: 'api' }
      ], access: { boxes: ['m.brightside.rest'], routes: { kitsune: { path: '/v1/anime/1/2', mount: 'k', ticket: 't' } } } };
      else if (endpoint.pathname.endsWith('/server')) body = { stream: { sources: [{ url: 'https://manifest.casa/p/y', kind: 'mp4' }] } };
      else { wait = 4000; status = 404; body = {}; }
      setTimeout(function () {
        const res = new PassThrough();
        res.statusCode = status;
        callback(res);
        res.end(JSON.stringify(body));
      }, wait);
    });
    req.destroy = function () { PassThrough.prototype.destroy.call(this); return this; };
    return req;
  });
  const started = Date.now();
  const [status, play] = await handle('play', { id: 1, type: 'tv', season: 1, episode: 2 });
  assert.equal(status, 200);
  assert.equal(play.server, 'jycdn');
  const server = order.find(([route]) => route === '/api/tvapp/v1/server');
  assert.ok(server && server[1] - started < 3600, 'Phoenix is asked while the box is still busy (after 2.5 s, not 4 s)');
  assert.ok(Date.now() - started < 8000);
});

test('Refresh reads every catalog again, and only animated shows look for aired episodes', async t => {
  const handle = watched(fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-watched-refresh-')));
  const counts = {};
  const show = { id: 1399, type: 'tv', title: 'Drama', meta: ['Series', 'Drama', '2011'] };
  upstream(t, url => {
    const route = new URL(url).pathname.replace('/api/tvapp/v1', '');
    counts[route] = (counts[route] || 0) + 1;
    assert.ok(!route.endsWith('/play'), 'no /play for a show that is not animated (it can open a Phoenix session)');
    if (route === '/home' || route.startsWith('/browse/')) return { body: { hero: [], rails: [{ title: 'Row', items: [show] }] } };
    if (route === '/title/tv/1399') return { body: { title: show, genre: 'Drama', seasons: [{ number: 1, count: 1 }] } };
    return { body: { pages: 1, episodes: [{ number: 1, title: 'Pilot' }] } };
  });
  await handle('home', {}); await handle('category', { category: 'movie' }); await handle('title', { id: 1399, type: 'tv' });
  await handle('home', {}); await handle('category', { category: 'movie' });
  assert.deepEqual([counts['/home'], counts['/browse/movies']], [1, 1]);
  await handle('refresh', {});
  await handle('home', {}); await handle('category', { category: 'movie' }); await handle('title', { id: 1399, type: 'tv' });
  assert.deepEqual([counts['/home'], counts['/browse/movies'], counts['/title/tv/1399']], [2, 2, 2]);
  const [, season] = await handle('episodes', { id: 1399, season: 1, page: 1 });
  assert.deepEqual(season.episodes.map(e => e.number), [1]);
});

test('a server at its stream limit leaves the next server to play', async t => {
  const handle = watched(os.tmpdir()), asked = [];
  upstream(t, (url, options, body) => {
    if (url.endsWith('/play')) return { body: { stream: { placeholder: true }, servers: [
      { id: 'jycdn', name: 'Phoenix', resolver: 'api' }, { id: 'vega', name: 'Vega', resolver: 'api' }] } };
    const server = JSON.parse(body).server;
    asked.push(server);
    if (server === 'jycdn') return { status: 429, body: { stream: null, error: 'Too many streams. Try again later.' } };
    return { body: { stream: { sources: [{ url: 'https://docker.surf/m/movie.mp4', quality: '1080p', kind: 'mp4' }] } } };
  });
  const [status, play] = await handle('play', { id: 550, type: 'movie' });
  assert.equal(status, 200);
  assert.equal(play.server, 'vega');
  assert.deepEqual(asked, ['jycdn', 'vega']);
});
