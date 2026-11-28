'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const createPlex = require('../tv/plex');

function fixture({ relay = false, englishFirst = true, subtitles = false } = {}) {
  const requests = [];
  const english = { id: 2, streamType: 2, languageCode: 'eng', label: 'English' };
  const japanese = { id: 3, streamType: 2, languageCode: 'jpn', label: 'Japanese' };
  const first = englishFirst ? english : japanese;
  first.selected = true;
  const streams = [first, englishFirst ? japanese : english,
    { id: 4, streamType: 3, displayTitle: 'English SDH', selected: subtitles }];
  const plex = createPlex({
    fs: { readFileSync: () => JSON.stringify({
      clientId: 'test', token: 'test', server: { uri: 'https://plex.example', token: 'test', local: !relay, relay }
    }) },
    fetch: async (url, options) => {
      const parsed = new URL(url);
      if (options.method === 'PUT') requests.push(parsed);
      else {
        assert.equal(parsed.pathname, '/library/metadata/10');
        return new Response(JSON.stringify({ MediaContainer: { Metadata: [{
          ratingKey: '10', title: 'Example', duration: 600000, viewOffset: 33000,
          Media: [{ container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', Part: [{
            id: 25, key: '/library/parts/25/file.mp4', Stream: streams
          }] }]
        }] } }));
      }
      return new Response(null, { status: 204 });
    },
    log: () => {}
  });
  return { requests, play: options => plex.handle('play', { key: '10' }, options) };
}

test('Original uses the file and keeps Plex resume position', async () => {
  const p = fixture();
  const [status, play] = await p.play();
  assert.equal(status, 200);
  assert.equal(play.offset, 33);
  assert.equal(play.settings.audioId, '2');
  assert.equal(new URL(play.direct).pathname, '/library/parts/25/file.mp4');
  assert.equal(new URL(play.hls).searchParams.has('maxVideoBitrate'), false);
  assert.equal(p.requests.length, 0);
});

test('prefers English on a secondary track and keeps an explicit audio choice', async () => {
  const p = fixture({ englishFirst: false });
  const [, selected] = await p.play();
  assert.equal(selected.direct, null);
  assert.equal(selected.settings.audioId, '2');
  assert.equal(p.requests[0].searchParams.get('audioStreamID'), '2');
  assert.equal(new URL(selected.hls).searchParams.get('directStream'), '1');
  const [, manual] = await p.play({ audioId: '3' });
  assert.equal(manual.settings.audioId, '3');
});

test('passes track, subtitle size and quality choices to Plex', async () => {
  const p = fixture();
  const [status, play] = await p.play({ audioId: '3', subtitleId: '4', subtitleSize: 150, quality: '480p' });
  assert.equal(status, 200);
  assert.equal(p.requests[0].searchParams.get('audioStreamID'), '3');
  assert.equal(p.requests[0].searchParams.get('subtitleStreamID'), '4');
  assert.equal(play.direct, null);
  const params = new URL(play.hls).searchParams;
  assert.equal(params.get('subtitleSize'), '150');
  assert.equal(params.get('subtitles'), 'burn');
  assert.equal(params.get('videoResolution'), '720x480');
});

test('turns off a selected subtitle and rejects tracks from outside the file', async () => {
  const p = fixture({ subtitles: true });
  const [, play] = await p.play({ subtitleId: '0' });
  assert.equal(p.requests[0].searchParams.get('subtitleStreamID'), '0');
  assert.equal(new URL(play.hls).searchParams.has('subtitles'), false);
  assert.equal((await p.play({ audioId: '999' }))[0], 400);
  assert.equal(p.requests.length, 1);
});

test('Plex Relay offers lower-bandwidth modes', async () => {
  const [, play] = await fixture({ relay: true }).play({ quality: 'original' });
  assert.deepEqual(play.qualities.map(item => item.id), ['720p', '480p']);
  assert.equal(play.settings.quality, '720p');
  assert.equal(play.direct, null);
  assert.equal(new URL(play.hls).searchParams.get('maxVideoBitrate'), '2000');
});
