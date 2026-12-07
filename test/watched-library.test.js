'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const createLibrary = require('../tv/watched-library');

function tempBase(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-library-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the TV submenu library keeps only valid watchlist titles and resume positions', () => {
  const clean = createLibrary.sanitize({
    updated: 5,
    watchlist: [
      { id: 7, type: 'movie', title: 'Kept', poster: 'https://image.tmdb.org/p.jpg', added: 3 },
      { id: 7, type: 'movie', title: 'Duplicate' },
      { id: 8, type: 'tv', title: 'Unsafe art', poster: 'http://example.org/p.jpg', backdrop: 'file:///etc/passwd' },
      { id: 0, type: 'movie', title: 'No id' },
      { id: 9, type: 'person', title: 'Wrong type' }
    ],
    progress: [
      { id: 21, type: 'tv', title: 'Show', season: 1, episode: 3, position: 610.44, duration: 1440, updated: 9,
        episodes: { '1:2': [1400, 1440], '1:3': [610, 1440], bad: [1, 2], '1:4': 'x' } },
      { id: 22, type: 'tv', title: 'No episode', position: 10, duration: 20, updated: 8 },
      { id: 23, type: 'movie', title: 'Movie', position: -4, duration: 'long', updated: 10 }
    ]
  });
  assert.deepEqual(clean.watchlist.map(item => [item.id, item.title, item.poster || '', item.backdrop || '']),
    [[7, 'Kept', 'https://image.tmdb.org/p.jpg', ''], [8, 'Unsafe art', '', '']]);
  assert.deepEqual(clean.progress.map(item => [item.id, item.position, item.duration]), [[23, 0, 0], [21, 610.4, 1440]]);
  assert.deepEqual(clean.progress[1].episodes, { '1:2': [1400, 1440], '1:3': [610, 1440] });
  assert.equal(clean.updated, 5);
});

test('the launcher and the Watched app share one library, and an older copy cannot replace a newer one', t => {
  const library = createLibrary(tempBase(t));
  assert.deepEqual(library.read(), { watchlist: [], progress: [], updated: 0 });
  const newer = library.write({ updated: 200, watchlist: [{ id: 1, type: 'movie', title: 'Newer', added: 200 }], progress: [] });
  assert.equal(newer.watchlist[0].title, 'Newer');
  const kept = library.write({ updated: 100, watchlist: [{ id: 2, type: 'movie', title: 'Older' }], progress: [] });
  assert.equal(kept.watchlist[0].title, 'Newer');
  assert.equal(library.read().updated, 200);
  library.write({ updated: 300, watchlist: [], progress: [{ id: 5, type: 'movie', title: 'M', position: 90, duration: 6000, updated: 300 }] });
  assert.deepEqual(library.read().progress.map(item => [item.id, item.position]), [[5, 90]]);
});
