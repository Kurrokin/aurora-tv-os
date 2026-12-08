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

test('keeps adaptive playback and lets webOS open an individual advertised HLS audio rendition', async t => {
  const manifest = '#EXTM3U\n#EXT-X-VERSION:6\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="main",NAME="Japanese",LANGUAGE="jpn",DEFAULT=YES,URI="ja/index.m3u8"\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="main",NAME="English, Stereo",LANGUAGE="eng",DEFAULT=NO,URI="en/index.m3u8"\n' +
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",URI="/captions.m3u8"\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=1400000,AUDIO="main",SUBTITLES="subs"\nhi.m3u8\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=600000,AUDIO="main"\nlow.m3u8\n';
  const media = createMedia(async (url, options) => {
    assert.equal(url, 'https://m.brightside.rest/k/master');
    assert.equal(options.redirect, 'error');
    return new Response(manifest);
  });
  const server = http.createServer((req, res) => media.serve(req, res, req.url));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const variants = [{ kind: 'hls', url: 'https://m.brightside.rest/k/master' },
    { kind: 'hls', url: 'https://m.brightside.rest.example.org/k/master' },
    { kind: 'mp4', url: 'https://docker.surf/movie.mp4' }];
  await media.attach(variants, origin);
  const [jp, en] = variants[0].audioRenditions;
  assert.equal(jp.label, 'Japanese');
  assert.equal(jp.default, true);
  assert.equal(en.label, 'English, Stereo');
  assert.equal(en.default, false);
  assert.equal(variants[0].seekUrl, undefined);
  assert.equal(variants[1].audioRenditions, undefined);
  assert.match(variants[2].seekUrl, /\.mp4$/);
  const response = await fetch(en.url);
  assert.equal(response.headers.get('content-type'), 'application/vnd.apple.mpegurl');
  const text = await response.text();
  assert.match(text, /LANGUAGE="eng",URI="\/watched-media\/[a-f0-9]{36}\/[a-zA-Z0-9_-]+\.m3u8",DEFAULT=YES,AUTOSELECT=YES/);
  assert.doesNotMatch(text, /LANGUAGE="jpn"/);
  assert.equal((text.match(/^\/watched-media\/[a-f0-9]{36}\/[a-zA-Z0-9_-]+\.m3u8$/gm)||[]).length,2);
  assert.match(text, /TYPE=SUBTITLES[^\n]*URI="\/watched-media\/[a-f0-9]{36}\/[a-zA-Z0-9_-]+\.m3u8"/);
  assert.equal((await fetch(en.url.replace(/\.m3u8$/, '.mp4'))).status, 404);
});

test('lists only advertised HLS resolutions and preserves both languages at every quality', async t => {
  const master = '#EXTM3U\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Japanese",LANGUAGE="jpn",DEFAULT=YES,URI="ja.m3u8"\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="eng",URI="en.m3u8"\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080,AUDIO="a"\nhi.m3u8\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1280x720,AUDIO="a"\nlo.m3u8\n';
  let reads = 0;
  const media = createMedia(async () => { reads++; return new Response(master); });
  const server = http.createServer((req, res) => media.serve(req, res, req.url));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const variants = [{ kind: 'hls', quality: 'Source 2', url: 'https://m.brightside.rest/k/master' }];
  await media.attach(variants, 'http://127.0.0.1:' + server.address().port);
  assert.equal(reads, 1);
  assert.deepEqual(variants.map(item => item.quality), ['Auto', '1080p', '720p']);
  for (const source of variants.slice(1)) {
    assert.deepEqual(source.audioRenditions.map(track => track.language), ['jpn', 'eng']);
    const text = await fetch(source.hlsUrl).then(r => r.text());
    assert.equal((text.match(/#EXT-X-STREAM-INF:/g) || []).length, 1);
    assert.match(text, new RegExp('RESOLUTION=' + (source.height === 1080 ? '1920x1080' : '1280x720')));
    assert.match(text, /LANGUAGE="eng"/);
    const english = await fetch(source.audioRenditions[1].url).then(r => r.text());
    assert.match(english, /LANGUAGE="eng"/);
    assert.doesNotMatch(english, /LANGUAGE="jpn"/);
    assert.equal((english.match(/#EXT-X-STREAM-INF:/g) || []).length, 1);
  }
});

test('retains the direct HLS stream when an alternate audio playlist cannot be safely constructed', async () => {
  const media = createMedia(async () => new Response('#EXTM3U\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="main",NAME="Japanese",LANGUAGE="jpn",DEFAULT=YES,URI="j.m3u8"\n' +
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="main",NAME="English",LANGUAGE="eng",URI="e.m3u8"\n' +
    '#EXT-X-STREAM-INF:BANDWIDTH=1000000,AUDIO="main"\nhttps://unapproved.example/stream.m3u8\n'));
  const source = { kind: 'hls', url: 'https://m.brightside.rest/k/master' };
  await media.attach([source], 'http://127.0.0.1:7777');
  assert.deepEqual(source.audioRenditions, [
    { label: 'Japanese', language: 'jpn', default: true }, { label: 'English', language: 'eng', default: false },
  ]);
  assert.equal(source.url, 'https://m.brightside.rest/k/master');
  assert.equal(source.seekUrl, undefined);
});

test('relays HLS playlists, AES keys and provider segments with native webOS media types', async t => {
  const encrypted = Buffer.from([7, 2, 4, 9, 3, 1]);
  const key = Buffer.alloc(16, 3);
  const media = createMedia(async url => {
    if (url === 'https://m.brightside.rest/k/master') return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\n/m/video\n');
    if (url === 'https://m.brightside.rest/m/video') return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:6\n' +
      '#EXT-X-KEY:METHOD=AES-128,URI="/m/key"\n#EXTINF:6,\n/m/segment.png\n#EXT-X-ENDLIST\n');
    if (url === 'https://m.brightside.rest/m/key') return new Response(key);
    assert.equal(url,'https://m.brightside.rest/m/segment.png');
    return new Response(encrypted, {headers:{'Content-Type':'application/octet-stream','Content-Length':encrypted.length}});
  });
  const server = http.createServer((req,res)=>media.serve(req,res,req.url));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin = 'http://127.0.0.1:'+server.address().port;
  const source = {kind:'hls',url:'https://m.brightside.rest/k/master'};
  await media.attach([source],origin);
  const master = await fetch(source.hlsUrl).then(r=>r.text());
  const child = master.split('\n').find(line=>line.startsWith('/watched-media/'));
  const playlist = await fetch(origin+child).then(r=>r.text());
  const keyPath = /URI="([^"]+)"/.exec(playlist)[1];
  assert.match(keyPath,/\.key$/);
  assert.deepEqual(Buffer.from(await fetch(origin+keyPath).then(r=>r.arrayBuffer())),key);
  const segmentPath = playlist.split('\n').find(line=>line.startsWith('/watched-media/'));
  assert.match(segmentPath,/\.ts$/);
  const result = await fetch(origin+segmentPath);
  assert.equal(result.headers.get('content-type'),'video/mp2t');
  assert.deepEqual(Buffer.from(await result.arrayBuffer()),encrypted);
});

test('large HLS playlists preserve the playback capability for later audio changes', async t => {
  const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nlarge.m3u8\n';
  const large='#EXTM3U\n#EXT-X-TARGETDURATION:6\n'+Array.from({length:5000},(_,i)=>'#EXTINF:6,\nsegment-'+i+'.png\n').join('')+'#EXT-X-ENDLIST\n';
  const media=createMedia(async url=>new Response(url.endsWith('/master')?master:large));
  const server=http.createServer((req,res)=>media.serve(req,res,req.url));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const source={kind:'hls',url:'https://m.brightside.rest/k/master'};
  await media.attach([source],origin);
  const text=await fetch(source.hlsUrl).then(r=>r.text());
  const child=text.split('\n').find(line=>line.startsWith('/watched-media/'));
  const playlist=await fetch(origin+child).then(r=>r.text());
  assert.equal((playlist.match(/#EXTINF:/g)||[]).length,5000);
  assert.equal((await fetch(source.hlsUrl)).status,200);
  const forbidden=Buffer.from('https://example.org/private').toString('base64url');
  const invalid=child.replace(/\/[^/]+\.m3u8$/,'/'+forbidden+'.m3u8');
  assert.equal((await fetch(origin+invalid)).status,404);
});

test('the regional box hosts are relayed, look-alike hosts are not', () => {
  const { boxHost } = require('../tv/watched-hls');
  for (const host of ['m.voltality.xyz', 'eu.voltality.xyz', 'east.voltality.xyz', 'iris.voltality.xyz', 'm.brightside.rest'])
    assert.equal(boxHost(host), true, host);
  for (const host of ['voltality.xyz.example.org', 'm.brightside.rest.example.org', 'a.b.voltality.xyz', 'evilvoltality.xyz', ''])
    assert.equal(boxHost(host), false, host);
});
