/* The TV submenu's watchlist and playback positions, shared by the launcher's TV tab and the Watched app. */
'use strict';
const fs = require('fs');
const path = require('path');

const LIMITS = { watchlist: 300, progress: 100, episodes: 400 };

function integer(value, min) { return Number.isSafeInteger(value) && value >= min; }
function seconds(value) { return Number.isFinite(value) && value >= 0 && value < 1e6 ? Math.round(value * 10) / 10 : 0; }
function text(value, max) { return typeof value === 'string' ? value.slice(0, max) : ''; }
function image(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href.slice(0, 600) : '';
  } catch (_) { return ''; }
}

function title(item) {
  if (!item || !integer(item.id, 1) || !['movie', 'tv'].includes(item.type) || !text(item.title, 200)) return null;
  const out = { id: item.id, type: item.type, title: text(item.title, 200) };
  for (const key of ['poster', 'backdrop', 'logo']) if (image(item[key])) out[key] = image(item[key]);
  if (text(String(item.year || ''), 8)) out.year = text(String(item.year), 8);
  if (text(item.overview, 600)) out.overview = text(item.overview, 600);
  if (item.anime === true) out.anime = true;
  return out;
}

function sanitize(input) {
  const library = { watchlist: [], progress: [], updated: 0 };
  if (!input || typeof input !== 'object') return library;
  library.updated = integer(input.updated, 0) ? input.updated : 0;
  const seen = new Set();
  for (const raw of Array.isArray(input.watchlist) ? input.watchlist : []) {
    const item = title(raw);
    if (!item || seen.has(item.type + ':' + item.id)) continue;
    seen.add(item.type + ':' + item.id);
    item.added = integer(raw.added, 0) ? raw.added : 0;
    library.watchlist.push(item);
    if (library.watchlist.length >= LIMITS.watchlist) break;
  }
  seen.clear();
  for (const raw of Array.isArray(input.progress) ? input.progress : []) {
    const item = title(raw);
    if (!item || seen.has(item.type + ':' + item.id)) continue;
    seen.add(item.type + ':' + item.id);
    item.position = seconds(raw.position);
    item.duration = seconds(raw.duration);
    item.updated = integer(raw.updated, 0) ? raw.updated : 0;
    if (item.type === 'tv') {
      if (!integer(raw.season, 0) || !integer(raw.episode, 1)) continue;
      item.season = raw.season;
      item.episode = raw.episode;
      if (text(raw.episodeTitle, 200)) item.episodeTitle = text(raw.episodeTitle, 200);
      item.episodes = {};
      const marks = raw.episodes && typeof raw.episodes === 'object' ? Object.entries(raw.episodes) : [];
      for (const [key, value] of marks.slice(-LIMITS.episodes)) {
        if (!/^\d{1,4}:\d{1,5}$/.test(key) || !Array.isArray(value)) continue;
        item.episodes[key] = [seconds(value[0]), seconds(value[1])];
      }
    }
    library.progress.push(item);
  }
  library.progress.sort((a, b) => b.updated - a.updated);
  library.progress = library.progress.slice(0, LIMITS.progress);
  return library;
}

module.exports = function (base) {
  const file = path.join(base, 'watched-library.json');
  function read() {
    try { return sanitize(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) { return sanitize(null); }
  }
  function write(input) {
    const next = sanitize(input), current = read();
    // A device that has been offline must not replace a newer list written by the other app.
    if (next.updated < current.updated) return current;
    const temp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(next));
    fs.renameSync(temp, file);
    return next;
  }
  return { read, write };
};
module.exports.sanitize = sanitize;
