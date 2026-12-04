/* Watched catalog and direct playback for Aurora's TV tab. */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const SITE = 'https://watched.cx';
const API = SITE + '/api/tvapp/v1';
const CATEGORIES = { tv: '/shows', movie: '/movies', anime: '/anime' };
const TEXT_HOSTS = new Set(['watched.cx', 'm.voltality.xyz']);

function integer(value, min) {
  return Number.isSafeInteger(value) && value >= min;
}

function httpsUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch (_) { return ''; }
}

function titles(list) {
  return (list || []).filter(t => t && integer(t.id, 1) && ['movie', 'tv'].includes(t.type) && t.title)
    .map(t => ({ id: t.id, type: t.type, title: t.title, year: t.year, poster: httpsUrl(t.poster),
      backdrop: httpsUrl(t.backdrop), overview: t.overview, meta: t.meta }));
}

function siteProps(html, key) {
  const chunks = [];
  for (const match of html.matchAll(/self\.__next_f\.push\((\[[^\r\n]*?\])\)<\/script>/g)) {
    try {
      const payload = JSON.parse(match[1]);
      if (payload[0] === 1 && typeof payload[1] === 'string') chunks.push(payload[1]);
    } catch (_) {}
  }
  const data = chunks.join(''), marker = '"' + key + '":{';
  const start = data.indexOf(marker) + marker.length - 1;
  if (start < marker.length - 1) return null;
  let depth = 0, quoted = false;
  for (let i = start; i < data.length; i++) {
    const ch = data[i];
    if (quoted && ch === '\\') { i++; continue; }
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === '{') depth++;
    if (ch === '}' && --depth === 0) {
      try { return JSON.parse(data.slice(start, i + 1)); } catch (_) { return null; }
    }
  }
  return null;
}

function image(url, size) {
  return typeof url === 'string' && /^\/[\w.-]+$/.test(url) ? 'https://image.tmdb.org/t/p/' + size + url : httpsUrl(url);
}

function siteCatalog(html, category) {
  if (category !== 'anime') {
    const rows = siteProps(html, 'initialPage')?.results;
    return { items: titles((Array.isArray(rows) ? rows : []).map(item => ({
      id: item.id, type: category, title: item.title || item.name, overview: item.overview,
      year: String(item.release_date || item.first_air_date || '').slice(0, 4),
      poster: image(item.poster_path, 'w342'), backdrop: image(item.backdrop_path, 'w1280')
    }))) };
  }
  const initial = siteProps(html, 'initial');
  const rows = Array.isArray(initial?.rows) ? initial.rows : [];
  const linked = new Map(), used = new Set(), items = [];
  for (const match of html.matchAll(/href="\/tv\/(\d+)\?s=(\d+)&amp;e=\d+&amp;back=%2Fanime%2F(\d+)"/g))
    linked.set(Number(match[3]), { id: Number(match[1]), season: Number(match[2]) });
  for (const row of rows) {
    for (const item of Array.isArray(row.media) ? row.media : []) {
      const title = item?.title?.english || item?.title?.romaji;
      if (!title || !integer(item.id, 1) || used.has(item.id)) continue;
      used.add(item.id);
      const target = linked.get(item.id);
      items.push({ id: target?.id || item.id, season: target?.season, type: target ? 'tv' : 'anime',
        animeId: item.id, title, poster: httpsUrl(item.coverImage?.large || item.coverImage?.extraLarge),
        backdrop: httpsUrl(item.bannerImage), year: item.seasonYear });
    }
  }
  return { items };
}

function playback(result) {
  const stream = result.stream;
  if (!stream || stream.placeholder || stream.unavailable) return { sources: [] };
  const variants = (stream.sources || []).map(s => ({ url: httpsUrl(s.url), quality: s.quality || 'Original',
    server: s.server || stream.server || '' })).filter(s => s.url);
  const subtitles = (stream.subtitles || []).map(t => ({ id: String(t.id), label: t.label,
    language: t.language, url: httpsUrl(t.url) })).filter(t => t.url);
  const audio = (stream.audio || []).filter(t => integer(t.index, 0)).map(t => ({
    index: t.index, label: t.label || t.language, language: t.language }));
  return { sources: variants.map(s => s.url), variants: variants, subtitles: subtitles, audio: audio,
    defaultAudio: stream.defaultAudio, server: stream.server,
    servers: (result.servers || []).filter(s => s && s.id && s.name).map(s => ({ id: s.id, name: s.name, online: s.online !== false })) };
}

module.exports = function (base) {
  const tokenFile = path.join(base, 'watched.token');
  const catalogCache = new Map();
  function catalog(key, load) {
    const cached = catalogCache.get(key);
    if (cached && cached.expiry > Date.now()) return cached.pending;
    const pending = Promise.resolve().then(load).catch(err => { catalogCache.delete(key); throw err; });
    catalogCache.set(key, { pending, expiry: Date.now() + 5 * 60000 });
    return pending;
  }

  async function request(route, body) {
    const headers = { Accept: 'application/json' };
    try {
      const token = fs.readFileSync(tokenFile, 'utf8').trim();
      if (token) headers.Authorization = 'Bearer ' + token;
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
    if (body) headers['Content-Type'] = 'application/json';
    return JSON.parse(await download(API + route, headers, body));
  }
  function download(url, headers, body) {
    return new Promise(function (resolve, reject) {
      const req = https.request(url, { method: body ? 'POST' : 'GET', headers }, function (res) {
        res.on('error', reject);
        if (res.statusCode !== 200) {
          res.resume();
          const err = new Error('Watched request failed');
          err.status = res.statusCode;
          reject(err);
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('data', function (chunk) {
          size += chunk.length;
          if (size > 4 * 1024 * 1024) {
            req.destroy(new Error('Watched response too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
      });
      const deadline = setTimeout(function () { req.destroy(new Error('Watched request timed out')); }, 20000);
      req.on('error', reject);
      req.on('close', function () { clearTimeout(deadline); });
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }

  return async function handle(action, b) {
    try {
      if (action === 'home') {
        return [200, await catalog('home', async () => {
          const home = await request('/home');
          const rails = (home.rails || []).map(r => ({ title: r.title, items: titles(r.items) }));
          return { rails: rails.filter(r => r.items.length), hero: titles(home.hero || []) };
        })];
      }
      if (action === 'category' && Object.hasOwn(CATEGORIES, b.category)) {
        return [200, await catalog(b.category, async () => {
          try {
            const data = siteCatalog(await download(SITE + CATEGORIES[b.category], { Accept: 'text/html' }), b.category);
            if (data.items.length) return data;
            if (b.category === 'anime') throw new Error('Watched anime category contained no titles');
          } catch (err) { if (b.category === 'anime') throw err; }
          const feed = await request('/home');
          const seen = new Set();
          return { items: titles((feed.rails || []).flatMap(rail => rail.items || [])).filter(item => {
            if (item.type !== b.category || seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
          }) };
        })];
      }
      if (action === 'search' && typeof b.query === 'string' && b.query.trim() && b.query.length <= 100) {
        const results = await request('/search?q=' + encodeURIComponent(b.query.trim()));
        return [200, { items: titles(results.items) }];
      }
      if (!integer(b.id, 1)) return [400, { error: 'Invalid title' }];
      if (action === 'seasons') {
        const title = await request('/title/tv/' + b.id);
        return [200, { seasons: (title.seasons || []).filter(s => integer(s.number, 0))
          .map(s => ({ number: s.number, name: s.name })) }];
      }
      if (action === 'episodes' && integer(b.season, 0) && integer(b.page, 1)) {
        const season = await request('/title/tv/' + b.id + '/season/' + b.season + '?page=' + b.page);
        return [200, { episodes: (season.episodes || []).filter(e => integer(e.number, 1))
          .map(e => ({ number: e.number, title: e.title })), more: season.pages > b.page }];
      }
      if ((action === 'play' || action === 'subtitle') && ['movie', 'tv'].includes(b.type)) {
        const target = { tmdbId: b.id, mediaType: b.type };
        if (b.type === 'tv') {
          if (!integer(b.season, 0) || !integer(b.episode, 1)) return [400, { error: 'Invalid episode' }];
          target.season = b.season;
          target.episode = b.episode;
        }
        if (typeof b.server === 'string' && /^[a-z0-9-]{1,32}$/i.test(b.server)) target.server = b.server;
        const play = playback(await request('/play', target));
        if (action === 'play') return [200, play];
        const track = (play.subtitles || []).find(t => t.id === b.track);
        if (!track || !TEXT_HOSTS.has(new URL(track.url).hostname)) return [404, { error: 'Subtitle is unavailable' }];
        return [200, { text: await download(track.url, { Accept: 'text/vtt, text/plain' }) }];
      }
      return [400, { error: 'Invalid Watched request' }];
    } catch (err) {
      const status = [401, 403, 404, 429].includes(err.status) ? err.status : 502;
      return [status, { error: 'Watched request failed' }];
    }
  };
};
