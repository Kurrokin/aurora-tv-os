/* Watched catalog and direct playback for Aurora's TV tab. */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const SITE = 'https://watched.cx';
const API = SITE + '/api/tvapp/v1';
const CATEGORIES = { tv: 'shows', movie: 'movies', anime: 'anime' };
const BOX_HOSTS = ['m.voltality.xyz', 'm.brightside.rest'];
const TEXT_HOSTS = new Set(['watched.cx', ...BOX_HOSTS]);
const BOX_MOUNTS = { kitsune: 'k', trojan: 't', margiela: 'g', astra: 'a', onyx: 'o' };

function integer(value, min) {
  return Number.isSafeInteger(value) && value >= min;
}

function httpsUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch (_) { return ''; }
}

function text(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function titles(list) {
  return (list || []).filter(t => t && integer(t.id, 1) && ['movie', 'tv'].includes(t.type) && t.title)
    .map(t => ({ id: t.id, type: t.type, title: t.title, year: t.year, poster: httpsUrl(t.poster),
      backdrop: httpsUrl(t.backdrop), logo: httpsUrl(t.logo), overview: t.overview, meta: t.meta }));
}

// The site's TV interface shows a featured spotlight above titled rows.
function feed(source) {
  const rails = (source.rails || []).map(r => ({ key: text(r.key, 40), title: text(r.title, 80),
    kind: r.kind === 'top10' ? 'top10' : 'standard', items: titles(r.items) })).filter(r => r.items.length);
  return { hero: titles(source.hero || []), rails };
}

function details(result) {
  const title = titles([result.title])[0];
  if (!title) return null;
  const seasons = (result.seasons || []).filter(s => s && integer(s.number, 0))
    .map(s => ({ number: s.number, name: text(s.name, 60) || 'Season ' + s.number,
      ...(integer(s.count, 0) ? { count: s.count } : {}) }));
  return { title, genre: text(result.genre, 80), extent: text(result.extent, 40),
    rating: typeof result.rating === 'string' || typeof result.rating === 'number' ? String(result.rating).slice(0, 12) : '',
    credits: (result.credits || []).filter(c => typeof c === 'string').slice(0, 3).map(c => c.slice(0, 200)),
    seasons, similar: titles(result.similar).slice(0, 30) };
}

function playback(stream, servers, selected) {
  if (!stream || stream.placeholder || stream.unavailable) return { sources: [], servers };
  const server = selected || stream.server;
  const variants = (stream.sources || []).map(s => ({ url: httpsUrl(s.url), quality: s.quality || 'Original',
    server: server || s.server || '', ...(s.kind ? { kind: s.kind } : {}) })).filter(s => s.url);
  const subtitles = (stream.subtitles || []).map(t => ({ id: String(t.id), label: t.label,
    language: t.language, url: httpsUrl(t.url) })).filter(t => t.url);
  const audio = (stream.audio || []).filter(t => integer(t.index, 0)).map(t => ({
    index: t.index, label: t.label || t.language, language: t.language }));
  return { sources: variants.map(s => s.url), variants: variants, subtitles: subtitles, audio: audio,
    defaultAudio: stream.defaultAudio, server, servers };
}

function boxRoute(access, id) {
  if (!Object.hasOwn(BOX_MOUNTS, id)) return null;
  const route = access?.routes?.[id], mount = BOX_MOUNTS[id];
  const boxes = route?.boxes ?? access?.boxes;
  if (!route || (route.mount != null && route.mount !== mount) || !Array.isArray(boxes) ||
    !BOX_HOSTS.some(host => boxes.includes(host)) ||
    !/^\/v1(?:\/[a-z\d_-]+)+$/i.test(route.path || '') ||
    !/^[a-z\d_.-]{1,4096}$/i.test(route.ticket || '')) return null;
  if (Number.isFinite(access.expiresAt) && access.expiresAt <= Date.now()) return null;
  // Watched's web client publishes both host families. Older TV responses still advertise Voltality.
  return BOX_HOSTS.slice().sort((a, b) => Number(boxes.includes(b)) - Number(boxes.includes(a))).map(host => {
    const base = 'https://' + host + '/' + mount;
    const url = new URL(base + route.path);
    if (id === 'kitsune') {
      url.searchParams.set('audio', 'dual');
      url.searchParams.set('server', 'all');
    }
    url.searchParams.set('ticket', route.ticket);
    return { base, url: url.href };
  });
}

function boxMediaUrl(value, base) {
  if (typeof value !== 'string') return '';
  if (!/^\/(?![\/\\])/.test(value)) return httpsUrl(value);
  const resolved = httpsUrl(base + value);
  return resolved.startsWith(base + '/') ? resolved : '';
}

function boxStream(response, base) {
  if (!response?.ok || !Array.isArray(response.streams)) return null;
  const sources = [], subtitles = [], seen = new Set();
  for (const stream of response.streams) {
    const url = boxMediaUrl(stream?.url, base);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    sources.push({ url, kind: stream.kind, quality: stream.quality || (stream.kind === 'hls' ? 'Auto' : 'Original') });
    for (const caption of Array.isArray(stream.captions) ? stream.captions : []) {
      const url = boxMediaUrl(caption?.url, base);
      const language = caption?.language, label = caption?.label || caption?.name || language;
      if (!url || !label || subtitles.some(item => item.label === label && item.language === language)) continue;
      subtitles.push({ id: String(subtitles.length + 1), label, language, url });
    }
  }
  return { sources, subtitles };
}

module.exports = function (base) {
  const tokenFile = path.join(base, 'watched.token');
  const catalogCache = new Map();
  function catalog(key, load, refresh) {
    const cached = catalogCache.get(key);
    // Refresh replaces a settled entry; a request already in flight is shared.
    if (cached && cached.expiry > Date.now() && (!refresh || cached.pendingNow)) return cached.pending;
    const entry = { expiry: Date.now() + 5 * 60000, pendingNow: true };
    entry.pending = Promise.resolve().then(load).then(value => { entry.pendingNow = false; return value; }, err => {
      if (catalogCache.get(key) === entry) catalogCache.delete(key);
      throw err;
    });
    catalogCache.set(key, entry);
    return entry.pending;
  }

  async function request(route, body, timeout = 20000) {
    const headers = { Accept: 'application/json' };
    try {
      const token = fs.readFileSync(tokenFile, 'utf8').trim();
      if (token) headers.Authorization = 'Bearer ' + token;
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
    if (body) headers['Content-Type'] = 'application/json';
    if (route === '/play') headers['X-Watched-Provider-Routes'] = '1';
    return JSON.parse(await download(API + route, headers, body, timeout));
  }
  function download(url, headers, body, timeout = 20000) {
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
      const deadline = setTimeout(function () { req.destroy(new Error('Watched request timed out')); }, timeout);
      req.on('error', reject);
      req.on('close', function () { clearTimeout(deadline); });
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }

  async function resolveBox(routes, timeout) {
    const until = Date.now() + timeout;
    for (const [index, route] of routes.entries()) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const remaining = until - Date.now();
        if (remaining < 400) break;
        const legacy = route.base.startsWith('https://m.voltality.xyz/') && index < routes.length - 1;
        const wait = Math.min(legacy ? 2500 : attempt === 0 ? 9000 : remaining, remaining);
        try {
          const result = await download(route.url, { Accept: 'application/json' }, null, wait);
          const stream = boxStream(JSON.parse(result), route.base);
          if (stream?.sources.length) return stream;
          break;
        } catch (err) {
          if ([401, 403, 429].includes(err.status)) throw err;
          if (err.status === 404 || err.code === 'ENOTFOUND' || legacy) break;
        }
      }
    }
    return null;
  }

  async function resolvePlayback(target, preferred) {
    const deadline = Date.now() + 21000;
    const initial = await request('/play', target, 6000);
    const offered = (initial.servers || []).filter(s => s && typeof s.name === 'string' &&
      /^[a-z0-9-]{1,32}$/i.test(s.id || ''));
    const apiServers = offered.filter(s => !s.resolver || s.resolver === 'api');
    const boxed = new Map();
    for (const server of offered.filter(s => s.resolver === 'box')) {
      const route = boxRoute(initial.access, server.id);
      if (route) boxed.set(server.id, route);
    }
    const servers = (boxed.has('kitsune') ? offered.filter(s => boxed.has(s.id)).concat(apiServers) : apiServers)
      .map(s => ({ id: s.id, name: s.name, online: s.online !== false }));
    const direct = playback(initial.stream, servers);
    if (!preferred && direct.sources.length) return direct;
    let denied;
    for (const server of servers) {
      if (!server.online || (preferred && server.id !== preferred)) continue;
      const timeLeft = deadline - Date.now();
      if (timeLeft < 500) break;
      try {
        const routes = boxed.get(server.id);
        const timeout = Math.min(routes ? 14000 : 8000, timeLeft);
        const stream = routes ? await resolveBox(routes, timeout) :
          (await request('/server', { ...target, server: server.id }, timeout)).stream;
        const candidate = playback(stream, servers, server.id);
        if (candidate.sources.length) return candidate;
      } catch (err) {
        if (err.status === 429) throw err;
        if (err.status === 401 || err.status === 403) denied = err;
      }
    }
    if (denied) throw denied;
    return { sources: [], servers };
  }

  return async function handle(action, b) {
    try {
      const refresh = b.refresh === true;
      if (action === 'home') {
        return [200, await catalog('home', async () => feed(await request('/home')), refresh)];
      }
      if (action === 'category' && Object.hasOwn(CATEGORIES, b.category)) {
        return [200, await catalog(b.category, async () => {
          const source = await request('/browse/' + CATEGORIES[b.category]);
          const anime = item => b.category === 'anime' ? { ...item, anime: true } : item;
          const page = feed(source);
          page.hero = page.hero.map(anime);
          page.rails.forEach(rail => { rail.items = rail.items.map(anime); });
          const seen = new Set();
          page.items = [...page.hero, ...page.rails.flatMap(rail => rail.items)].filter(item => {
            const key = item.type + ':' + item.id;
            if ((b.category !== 'anime' && item.type !== b.category) || seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          return page;
        }, refresh)];
      }
      if (action === 'search' && typeof b.query === 'string' && b.query.trim() && b.query.length <= 100) {
        const results = await request('/search?q=' + encodeURIComponent(b.query.trim()));
        return [200, { items: titles(results.items) }];
      }
      if (!integer(b.id, 1)) return [400, { error: 'Invalid title' }];
      if (action === 'title' && ['movie', 'tv'].includes(b.type)) {
        return [200, await catalog('title:' + b.type + ':' + b.id, async () => {
          const result = details(await request('/title/' + b.type + '/' + b.id));
          if (!result) { const err = new Error('Watched title is unavailable'); err.status = 404; throw err; }
          return result;
        }, refresh)];
      }
      if (action === 'seasons') {
        const title = await request('/title/tv/' + b.id);
        return [200, { seasons: (title.seasons || []).filter(s => integer(s.number, 0))
          .map(s => ({ number: s.number, name: s.name })) }];
      }
      if (action === 'episodes' && integer(b.season, 0) && integer(b.page, 1)) {
        const season = await request('/title/tv/' + b.id + '/season/' + b.season + '?page=' + b.page);
        return [200, { episodes: (season.episodes || []).filter(e => integer(e.number, 1))
          .map(e => ({ number: e.number, title: text(e.title, 200) || 'Episode ' + e.number,
            overview: text(e.overview, 400), still: httpsUrl(e.still),
            ...(integer(e.runtime, 1) ? { runtime: e.runtime } : {}) })), more: season.pages > b.page }];
      }
      if ((action === 'play' || action === 'subtitle') && ['movie', 'tv'].includes(b.type)) {
        const target = { tmdbId: b.id, mediaType: b.type };
        if (b.type === 'tv') {
          if (!integer(b.season, 0) || !integer(b.episode, 1)) return [400, { error: 'Invalid episode' }];
          target.season = b.season;
          target.episode = b.episode;
        }
        const server = typeof b.server === 'string' && /^[a-z0-9-]{1,32}$/i.test(b.server) ? b.server : '';
        const play = await resolvePlayback(target, server);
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
