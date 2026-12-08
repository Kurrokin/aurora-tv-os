/* Watched catalog and direct playback for Aurora's TV tab. */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const SITE = 'https://watched.cx';
const API = SITE + '/api/tvapp/v1';
const ANILIST = 'https://graphql.anilist.co';
const CATEGORIES = { tv: 'shows', movie: 'movies', anime: 'anime' };
const { boxHost } = require('./watched-hls');
// The host family Watched's older TV responses advertised, and the one its web client publishes beside it.
const LEGACY_BOX = 'm.voltality.xyz', LEGACY_MIRROR = 'm.brightside.rest';
// Known providers keep their published mount; a provider Watched adds later may name a one-letter mount itself.
const BOX_MOUNTS = { kitsune: 'k', trojan: 't', margiela: 'g', astra: 'a', onyx: 'o', iris: 'i' };
// Hosts the subtitle fallback may read: Watched, its box providers and the Phoenix and Vega media hosts.
function textHost(hostname) { return ['watched.cx', 'manifest.casa', 'docker.surf'].includes(hostname) || boxHost(hostname); }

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

// The signed routes Watched publishes for its box providers. Since December 2026 the boxes are regional
// (eu., east., west.voltality.xyz) and a route may name its own boxes (iris.voltality.xyz); older responses
// advertised m.voltality.xyz, whose mirror m.brightside.rest is tried after it.
function boxRoute(access, id) {
  if (!/^[a-z0-9-]{1,32}$/i.test(id || '')) return null;
  const route = access?.routes?.[id];
  const mount = Object.hasOwn(BOX_MOUNTS, id) ? BOX_MOUNTS[id] : /^[a-z]$/.test(route?.mount || '') ? route.mount : '';
  const boxes = route?.boxes ?? access?.boxes;
  if (!route || !mount || (route.mount != null && route.mount !== mount) || !Array.isArray(boxes) ||
    !/^\/v1(?:\/[a-z\d_-]+)+$/i.test(route.path || '') ||
    !/^[a-z\d_.-]{1,4096}$/i.test(route.ticket || '')) return null;
  if (Number.isFinite(access.expiresAt) && access.expiresAt <= Date.now()) return null;
  const hosts = [];
  for (const host of boxes) {
    if (typeof host === 'string' && boxHost(host) && !hosts.includes(host.toLowerCase())) hosts.push(host.toLowerCase());
  }
  if (!hosts.length) return null;
  if (hosts.includes(LEGACY_BOX) && !hosts.includes(LEGACY_MIRROR)) hosts.splice(hosts.indexOf(LEGACY_BOX) + 1, 0, LEGACY_MIRROR);
  return hosts.slice(0, 6).map(host => {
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

  /* Watched lists a show's episodes from TMDB, which can be days behind an airing anime, while its anime provider
     (AniList numbering) already streams the new episode. For an anime season, the last episode that has aired, in the
     season's TMDB numbering, or 0. Kept for 30 minutes per season; nothing personal is sent to AniList. */
  const airedCache = new Map();
  function animeAired(id, season) {
    const key = id + ':' + season, cached = airedCache.get(key);
    if (cached && cached.expiry > Date.now()) return cached.pending;
    const entry = { expiry: Date.now() + 30 * 60000 };
    entry.pending = (async () => {
      const play = await request('/play', { tmdbId: id, mediaType: 'tv', season, episode: 1 }, 6000);
      const target = play && play.target;
      if (!target || target.kind !== 'anime' || !integer(target.anilistId, 1) || !integer(target.episode, 1)) return 0;
      const reply = JSON.parse(await download(ANILIST, { Accept: 'application/json', 'Content-Type': 'application/json' },
        { query: 'query($id:Int){Media(id:$id,type:ANIME){episodes status nextAiringEpisode{episode}}}',
          variables: { id: target.anilistId } }, 6000));
      const media = reply && reply.data && reply.data.Media;
      if (!media) return 0;
      const next = media.nextAiringEpisode && media.nextAiringEpisode.episode;
      const aired = integer(next, 2) ? next - 1 : media.status === 'FINISHED' && integer(media.episodes, 1) ? media.episodes : 0;
      // TMDB's episode 1 of this season is AniList's target.episode.
      return aired ? Math.max(0, aired - (target.episode - 1)) : 0;
    })().catch(() => { entry.expiry = Date.now() + 5 * 60000; return 0; });
    airedCache.set(key, entry);
    if (airedCache.size > 300) airedCache.delete(airedCache.keys().next().value);
    return entry.pending;
  }

  /* A box provider can list its playlists while every segment fails (Kitsune answered HTTP 502 for each segment on
     2026-12-08), which the TV only finds out source by source, a minute later. Read the first media playlist and ask
     for one byte of its first segment: an HTTP error there skips the provider. Network trouble is not held against it. */
  function statusOf(url, wait) {
    return new Promise(function (resolve) {
      const req = https.request(url, { method: 'GET', headers: { Range: 'bytes=0-0', 'Accept-Encoding': 'identity' } }, function (res) {
        resolve(res.statusCode); res.resume(); req.destroy();
      });
      const timer = setTimeout(function () { req.destroy(); resolve(0); }, wait);
      req.on('error', function () { resolve(0); });
      req.on('close', function () { clearTimeout(timer); });
      req.end();
    });
  }
  async function segmentWorks(source, wait) {
    if (source.kind !== 'hls') return true;
    const media = text => text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
    try {
      let base = source.url, text = await download(base, { Accept: 'application/vnd.apple.mpegurl' }, null, wait);
      if (/#EXT-X-STREAM-INF/.test(text) && media(text)[0]) {
        base = new URL(media(text)[0], base).href;
        if (!boxHost(new URL(base).hostname)) return true;
        text = await download(base, { Accept: 'application/vnd.apple.mpegurl' }, null, wait);
      }
      const first = media(text)[0];
      if (!text.startsWith('#EXTM3U') || !first) return false;
      const segment = new URL(first, base);
      if (segment.protocol !== 'https:' || !boxHost(segment.hostname)) return true;
      const status = await statusOf(segment.href, wait);
      return status === 0 || status < 400;
    } catch (err) { return !(err.status >= 400); }
  }

  // Box hosts whose name did not resolve (iris.voltality.xyz on 2026-12-08) are skipped for ten minutes: the TV's DNS
  // takes seconds to answer that a name does not exist.
  const missingHosts = new Map();
  const recentPlays = new Map();
  async function resolveBox(routes, timeout) {
    const until = Date.now() + timeout;
    for (const [index, route] of routes.entries()) {
      const host = new URL(route.base).hostname;
      if (missingHosts.get(host) > Date.now()) continue;
      for (let attempt = 0; attempt < 2; attempt++) {
        const remaining = until - Date.now();
        if (remaining < 400) break;
        const legacy = route.base.startsWith('https://m.voltality.xyz/') && index < routes.length - 1;
        const wait = Math.min(legacy ? 2500 : attempt === 0 ? 9000 : remaining, remaining);
        try {
          const result = await download(route.url, { Accept: 'application/json' }, null, wait);
          const stream = boxStream(JSON.parse(result), route.base);
          if (stream?.sources.length && await segmentWorks(stream.sources[0], Math.max(1500, Math.min(5000, until - Date.now())))) {
            return stream;
          }
          break;
        } catch (err) {
          if ([401, 403, 429].includes(err.status)) throw err;
          if (err.code === 'ENOTFOUND') missingHosts.set(host, Date.now() + 10 * 60000);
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
    // Multi-audio providers first (they carry both anime languages), then the API servers in Watched's order,
    // then the other box providers as fallbacks.
    const multi = s => boxed.has(s.id) && (s.id === 'kitsune' || s.audioLookup === true);
    const servers = offered.filter(multi).concat(apiServers, offered.filter(s => boxed.has(s.id) && !multi(s)))
      .map(s => ({ id: s.id, name: s.name, online: s.online !== false }));
    const direct = playback(initial.stream, servers);
    if (!preferred && direct.sources.length) return direct;
    let denied, limited;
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
        // A server at its stream limit (Phoenix answers 429 "Too many streams") leaves the others to try.
        if (err.status === 429) limited = err;
        if (err.status === 401 || err.status === 403) denied = err;
      }
    }
    if (denied) throw denied;
    if (limited) throw limited;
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
        const extra = b.season > 0 ? animeAired(b.id, b.season) : Promise.resolve(0);
        const season = await request('/title/tv/' + b.id + '/season/' + b.season + '?page=' + b.page);
        const episodes = (season.episodes || []).filter(e => integer(e.number, 1))
          .map(e => ({ number: e.number, title: text(e.title, 200) || 'Episode ' + e.number,
            overview: text(e.overview, 400), still: httpsUrl(e.still),
            ...(integer(e.runtime, 1) ? { runtime: e.runtime } : {}) }));
        const more = season.pages > b.page;
        let total = integer(season.total, 0) ? season.total : 0;
        const last = episodes[episodes.length - 1];
        if (!more && last) {
          // An anime episode that has aired but is not on TMDB yet: Watched's anime provider already streams it.
          const aired = await Promise.race([extra, new Promise(done => setTimeout(done, 4000, 0))]);
          for (let n = last.number + 1; n <= Math.min(aired, last.number + 30); n++) {
            episodes.push({ number: n, title: 'Episode ' + n, overview: '', still: '', aired: true });
            total++;
          }
        }
        return [200, { episodes, more,
          // Long seasons (daily shows, long anime) run to dozens of 40-episode pages; the newest are on the last.
          ...(integer(season.pages, 0) ? { pages: Math.min(season.pages, 500) } : {}),
          ...(total ? { total } : {}) }];
      }
      if ((action === 'play' || action === 'subtitle') && ['movie', 'tv'].includes(b.type)) {
        const target = { tmdbId: b.id, mediaType: b.type };
        if (b.type === 'tv') {
          if (!integer(b.season, 0) || !integer(b.episode, 1)) return [400, { error: 'Invalid episode' }];
          target.season = b.season;
          target.episode = b.episode;
        }
        const server = typeof b.server === 'string' && /^[a-z0-9-]{1,32}$/i.test(b.server) ? b.server : '';
        const key = JSON.stringify(target);
        if (action === 'play') {
          const play = await resolvePlayback(target, server);
          // Kept for the subtitle fallback: resolving again opens another stream session (Phoenix allows few).
          if (play.sources.length) recentPlays.set(key, { play, at: Date.now() });
          if (recentPlays.size > 20) recentPlays.delete(recentPlays.keys().next().value);
          return [200, play];
        }
        const kept = recentPlays.get(key);
        const play = kept && Date.now() - kept.at < 30 * 60000 && (kept.play.subtitles || []).some(t => t.id === b.track) ?
          kept.play : await resolvePlayback(target, server);
        const track = (play.subtitles || []).find(t => t.id === b.track);
        if (!track || !textHost(new URL(track.url).hostname)) return [404, { error: 'Subtitle is unavailable' }];
        return [200, { text: await download(track.url, { Accept: 'text/vtt, text/plain' }) }];
      }
      return [400, { error: 'Invalid Watched request' }];
    } catch (err) {
      const status = [401, 403, 404, 429].includes(err.status) ? err.status : 502;
      return [status, { error: 'Watched request failed' }];
    }
  };
};
