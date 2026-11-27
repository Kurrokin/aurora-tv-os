'use strict';
/* node test/plex.test.js : names of downloaded files -> show / film names used to find their posters (tv/plex.js) */
const assert = require('assert');
const plex = require('../tv/plex.js');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n     ', e.message); }
}
const p = plex.parseName, n = plex.norm;

test('episode file with release tags', function () {
  assert.deepStrictEqual(p('animal.control.s05e01.1080p.web.h264-cakes[EZTVx.to]'), { name: 'Animal Control', season: 5, episode: 1, tv: true });
});
test('episode file in title case keeps its capitals', function () {
  const r = p('Avatar.Seven.Havens.S01E03.1080p.WEB.h264-GRACE[EZTVx.to]');
  assert.strictEqual(r.name, 'Avatar Seven Havens'); assert.strictEqual(r.season, 1); assert.strictEqual(r.episode, 3);
});
test('1x05 episode numbering', function () {
  const r = p('Ghosts.US.2x05.720p.HDTV');
  assert.strictEqual(r.name, 'Ghosts US'); assert.strictEqual(r.season, 2); assert.strictEqual(r.episode, 5);
});
test('a show year before the episode is kept apart from the name', function () {
  assert.deepStrictEqual(p('Ghosts 2021 S06E02 1080p AMZN WEB-DL DDP5 1 H 264 DUAL-BiOMA[EZTVx.to]'),
    { name: 'Ghosts', year: 2021, season: 6, episode: 2, tv: true });
  assert.strictEqual(p('Mushoku.Tensei.Jobless.Reincarnation.2021.S03E01.REPACK.1080p.CR.WEB-DL').name, 'Mushoku Tensei Jobless Reincarnation');
  assert.strictEqual(n('Mushoku Tensei Jobless Reincarnation'), n('Mushoku Tensei: Jobless Reincarnation'));
});
test('film with year', function () {
  assert.deepStrictEqual(p('Boy.Kills.World.2024.1080p.WEBRip.x264.mkv'), { name: 'Boy Kills World', year: 2024, tv: false });
});
test('film with year in brackets', function () {
  const r = p('Dune Part Two (2024) [2160p]');
  assert.strictEqual(r.name, 'Dune Part Two'); assert.strictEqual(r.year, 2024);
});
test('film without a year stops at the quality tag', function () {
  assert.strictEqual(p('some.movie.1080p.bluray').name, 'Some Movie');
});
test('a name that starts with a year is not cut to nothing', function () {
  assert.strictEqual(p('2012.2009.1080p').name, '2012');
});
test('titles match across punctuation, "The" and country tags', function () {
  assert.strictEqual(n('Avatar: Seven Havens'), n('Avatar Seven Havens'));
  assert.strictEqual(n("It's Always Sunny in Philadelphia"), n('Its Always Sunny in Philadelphia'));
  assert.strictEqual(n('The Office'), n('Office'));
  assert.strictEqual(n('Ghosts (US)'), n('Ghosts US'));
});
test('item(): an episode shows its show poster, not a frame of the episode', function () {
  const it = plex({ base: require('os').tmpdir(), fs: { readFileSync: function () { throw new Error('none'); }, writeFileSync: function () {}, chmodSync: function () {} } })
    .item({ ratingKey: '9', type: 'episode', title: 'Pilot', grandparentTitle: 'Show', parentIndex: 1, index: 1,
      thumb: '/library/metadata/9/thumb/1', grandparentThumb: '/library/metadata/2/thumb/5' });
  assert.ok(it.poster.indexOf(encodeURIComponent('/library/metadata/2/thumb/5')) > 0, it.poster);
  assert.ok(it.poster.indexOf('/plex/img?src=') === 0, 'goes through the poster cache');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
