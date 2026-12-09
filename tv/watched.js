/* Watched catalog and playback for Aurora's TV submenu (aurorad, and the standalone Watched app's Luna service).

   Catalog: Watched's TV API (/api/tvapp/v1): Home, the Movies, Shows and Anime pages, title pages, seasons and search.
   Copies are kept for five minutes; `refresh` forgets every copy at once (the submenu's Refresh).

   Playback (2.5.0): /play names the servers Watched offers for a title. API servers (Phoenix, Vega) answer /server;
   box servers (Kitsune, Raf, Iris...) answer at the signed route /play publishes. Box servers are asked in parallel
   (they cost nothing); API servers one at a time, in Watched's order, because every Phoenix answer opens one of the
   few stream sessions Phoenix allows a household ("Too many streams"). A box server whose video segments fail (Kitsune
   answered HTTP 502 for every segment from 2026-12-07) is left out for ten minutes instead of costing seconds at every
   play. A title none of the servers can play comes back with `unavailable` and the address of the same episode in
   Watched's own player (`site`): the site also streams from servers its TV API does not offer (Tanuki and Prism, behind
   the site's browser check), which is where an anime episode lands days before Phoenix has it. */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const SITE = 'https://watched.cx';
const API = SITE + '/api/tvapp/v1';
const ANILIST = 'https://graphql.anilist.co';
const CATEGORIES = { tv: 'shows', movie: 'movies', anime: 'anime' };
const { boxHost } = require('./watched-hls');
// The mounts the site publishes for its box providers (December 2026). A provider Watched adds later may name a
// one-letter mount itself.
const BOX_MOUNTS = { kitsune: 'k', tanuki: 'n', trojan: 't', margiela: 'g', astra: 'a', onyx: 'o', iris: 'i', prism: 'p' };
// Where the site itself reaches Raf's regional boxes (eu., east., west.): https://clubpenguin.quest/<region>/g.
const RAF_HOST = 'clubpenguin.quest';
const CATALOG_MS = 5 * 60000, DOWN_MS = 10 * 60000, MISSING_MS = 10 * 60000;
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
    .map(t => ({ id: t.id, type: t.type, title: text(t.title, 200), year: t.year, poster: httpsUrl(t.poster),
      backdrop: httpsUrl(t.backdrop), logo: httpsUrl(t.logo), overview: text(t.overview, 1200), meta: t.meta }));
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

function animated(result) {
  const meta = Array.isArray(result?.title?.meta) ? result.title.meta : [];
  return /animation|anime/i.test(result?.genre || '') || meta.some(m => typeof m === 'string' && /animation|anime/i.test(m));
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

// The same title in Watched's own player.
function siteAddress(target) {
  return target.mediaType === 'tv' ? SITE + '/tv/' + target.tmdbId + '?s=' + target.season + '&e=' + target.episode :
    SITE + '/movie/' + target.tmdbId;
}

/* The signed routes Watched publishes for its box providers, as the bases to ask, best first. The site reaches every
   box under brightside.rest (m.voltality.xyz and iris.voltality.xyz no longer resolve) and Raf's regional boxes under
   clubpenguin.quest; the published host is kept as the last fallback. */
function boxRoute(access, id) {
  if (!/^[a-z0-9-]{1,32}$/i.test(id || '')) return null;
  const route = access?.routes?.[id];
  const mount = Object.hasOwn(BOX_MOUNTS, id) ? BOX_MOUNTS[id] : /^[a-z]$/.test(route?.mount || '') ? route.mount : '';
  const boxes = route?.boxes ?? access?.boxes;
  if (!route || !mount || (route.mount != null && route.mount !== mount) || !Array.isArray(boxes) ||
    !/^\/v1(?:\/[a-z\d_-]+)+$/i.test(route.path || '') ||
    !/^[a-z\d_.-]{1,4096}$/i.test(route.ticket || '')) return null;
  if (Number.isFinite(access.expiresAt) && access.expiresAt <= Date.now()) return null;
  const bases = [];
  const add = base => { if (!bases.includes(base)) bases.push(base); };
  for (const box of boxes) {
    if (typeof box !== 'string' || !boxHost(box)) continue;
    const host = box.toLowerCase(), label = host.split('.')[0];
    const region = /^(eu|east|west)\.(?:voltality\.xyz|brightside\.rest)$/.exec(host);
    if (id === 'margiela' && region) add('https://' + RAF_HOST + '/' + region[1] + '/g');
    if (host !== RAF_HOST) add('https://' + label + '.brightside.rest/' + mount);
    add('https://' + host + '/' + mount);
  }
  if (!bases.length) return null;
  return { path: route.path, ticket: route.ticket, bases: bases.slice(0, 6) };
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
    const height = Number.isInteger(stream.height) && stream.height > 0 ? stream.height + 'p' : '';
    sources.push({ url, kind: stream.kind, quality: stream.quality || height || (stream.kind === 'hls' ? 'Auto' : 'Original') });
    for (const caption of Array.isArray(stream.captions) ? stream.captions : []) {
      const url = boxMediaUrl(caption?.url, base);
      const language = caption?.language || caption?.lang, label = caption?.label || caption?.name || language;
      if (!url || !label || subtitles.some(item => item.label === label && item.language === language)) continue;
      subtitles.push({ id: String(subtitles.length + 1), label, language, url });
    }
  }
  return { sources, subtitles, source: typeof response.source === 'string' && /^[\w-]{1,40}$/.test(response.source) ? response.source : '' };
}

module.exports = function (base) {
  const tokenFile = path.join(base, 'watched.token');
  const catalogCache = new Map();
  function catalog(key, load, refresh) {
    const cached = catalogCache.get(key);
    // Refresh replaces a settled entry; a request already in flight is shared.
    if (cached && cached.expiry > Date.now() && (!refresh || cached.pendingNow)) return cached.pending;
    const entry = { expiry: Date.now() + CATALOG_MS, pendingNow: true };
    entry.pending = Promise.resolve().then(load).then(value => { entry.pendingNow = false; return value; }, err => {
      if (catalogCache.get(key) === entry) catalogCache.delete(key);
      throw err;
    });
    catalogCache.set(key, entry);
    if (catalogCache.size > 400) catalogCache.delete(catalogCache.keys().next().value);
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
  function title(type, id, refresh) {
    return catalog('title:' + type + ':' + id, async () => {
      const result = details(await request('/title/' + type + '/' + id));
      if (!result) { const err = new Error('Watched title is unavailable'); err.status = 404; throw err; }
      return result;
    }, refresh);
  }

  /* Watched lists a show's episodes from TMDB, which can be days behind an airing anime. For an anime season, the last
     episode that has aired, in the season's TMDB numbering, or 0. Only for animated shows (a /play request for any
     other show can open a Phoenix stream session); kept for 30 minutes per season; nothing personal goes to AniList. */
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

  /* A box provider can list its playlists while every segment fails (Kitsune, December 2026). Read the first media
     playlist and ask for one byte of its first segment. 'failed' (an HTTP error from the box) leaves the provider out;
     network trouble is not held against it. */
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
  async function segmentCheck(source, wait) {
    if (source.kind !== 'hls') return 'ok';
    const media = text => text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
    try {
      let base = source.url, text = await download(base, { Accept: 'application/vnd.apple.mpegurl' }, null, wait);
      if (/#EXT-X-STREAM-INF/.test(text) && media(text)[0]) {
        base = new URL(media(text)[0], base).href;
        if (!boxHost(new URL(base).hostname)) return 'ok';
        text = await download(base, { Accept: 'application/vnd.apple.mpegurl' }, null, wait);
      }
      const first = media(text)[0];
      if (!text.startsWith('#EXTM3U') || !first) return 'failed';
      const segment = new URL(first, base);
      if (segment.protocol !== 'https:' || !boxHost(segment.hostname)) return 'ok';
      const status = await statusOf(segment.href, wait);
      return status === 0 || status < 400 ? 'ok' : 'failed';
    } catch (err) { return err.status >= 400 ? 'failed' : 'ok'; }
  }

  const missingHosts = new Map();     // box hosts whose name did not resolve: skipped for ten minutes
  const downUntil = new Map();        // box providers whose segments failed: left out for ten minutes
  const recentPlays = new Map();
  function isDown(id) { return (downUntil.get(id) || 0) > Date.now(); }

  /* One box provider: each base in turn; on a base, a source whose segments fail is excluded and the box asked for
     another (as the site does), up to three times. Returns a stream, or null (a refused ticket included: the other
     servers may still play). Throws only a box at its limit (429). */
  async function resolveBox(id, route, until) {
    let segmentsFailed = false;
    for (const base of route.bases) {
      const host = new URL(base).hostname;
      if (missingHosts.get(host) > Date.now()) continue;
      const exclude = [];
      let retried = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const wait = Math.min(9000, until - Date.now());
        if (wait < 400) return null;
        const url = new URL(base + route.path);
        if (id === 'kitsune') { url.searchParams.set('audio', 'dual'); url.searchParams.set('server', 'all'); }
        else url.searchParams.set('server', 'auto');
        if (exclude.length) url.searchParams.set('exclude', exclude.join(','));
        url.searchParams.set('ticket', route.ticket);
        let stream;
        try {
          stream = boxStream(JSON.parse(await download(url.href, { Accept: 'application/json' }, null, wait)), base);
        } catch (err) {
          if (err.status === 429) throw err;
          if (err.status === 401 || err.status === 403) return null;
          if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') { missingHosts.set(host, Date.now() + MISSING_MS); break; }
          // A box that is busy for a moment (HTTP 5xx, a timeout) is asked once more before the next one.
          if (!retried && !(err.status < 500)) { retried = true; attempt--; continue; }
          break;
        }
        if (!stream?.sources.length) break;
        const verdict = await segmentCheck(stream.sources[0], Math.max(1500, Math.min(5000, until - Date.now())));
        if (verdict === 'ok') return stream;
        segmentsFailed = true;
        if (!stream.source || id === 'kitsune') break;
        exclude.push(stream.source);
      }
    }
    if (segmentsFailed) downUntil.set(id, Date.now() + DOWN_MS);
    return null;
  }

  async function resolvePlayback(target, preferred) {
    const until = Date.now() + 21000;
    const initial = await request('/play', target, 8000);
    const offered = (initial.servers || []).filter(s => s && typeof s.name === 'string' && /^[a-z0-9-]{1,32}$/i.test(s.id || ''));
    const routes = new Map();
    for (const server of offered.filter(s => s.resolver === 'box')) {
      const route = boxRoute(initial.access, server.id);
      if (route) routes.set(server.id, route);
    }
    const usable = offered.filter(s => s.resolver !== 'box' || routes.has(s.id));
    // Watched's order, with providers whose segments just failed at the end (and shown as offline).
    const servers = usable.filter(s => !isDown(s.id)).concat(usable.filter(s => isDown(s.id)))
      .map(s => ({ id: s.id, name: s.name, online: s.online !== false && (!isDown(s.id) || s.id === preferred) }));
    const site = siteAddress(target);
    const direct = playback(initial.stream, servers);
    if (!preferred && direct.sources.length) return Object.assign(direct, { site });
    const wanted = servers.filter(s => preferred ? s.id === preferred : s.online);
    // Box providers are asked at once, in parallel; API servers in order, only until one plays.
    const jobs = new Map(), asked = new Map();
    for (const server of wanted) {
      if (!routes.has(server.id)) continue;
      const job = resolveBox(server.id, routes.get(server.id), until);
      job.catch(() => {});
      jobs.set(server.id, job);
    }
    function ask(server) {
      if (!asked.has(server.id)) {
        const answer = request('/server', { ...target, server: server.id }, Math.max(500, Math.min(9000, until - Date.now())))
          .then(reply => reply.stream);
        answer.catch(() => {});
        asked.set(server.id, answer);
      }
      return asked.get(server.id);
    }
    let denied, limited;
    for (const [index, server] of wanted.entries()) {
      if (Date.now() > until - 300) break;
      try {
        let pending;
        if (jobs.has(server.id)) {
          // A box that is slow to answer (Kitsune's playlists list fine but its segments fail, on a TV whose DNS takes
          // seconds) does not hold up the next API server: after 2.5 s that one is asked as well.
          const next = wanted.slice(index + 1).find(other => !jobs.has(other.id));
          if (next && !(await Promise.race([jobs.get(server.id).then(() => true, () => true),
            new Promise(done => setTimeout(done, 2500, false))]))) ask(next);
          pending = jobs.get(server.id);
        } else pending = ask(server);
        const stream = await pending;
        const candidate = playback(stream, servers, server.id);
        if (candidate.sources.length) return Object.assign(candidate, { site });
      } catch (err) {
        // A server at its stream limit (Phoenix answers 429 "Too many streams") leaves the others to try.
        if (err.status === 429) limited = err;
        if (err.status === 401 || err.status === 403) denied = err;
      }
    }
    if (denied) throw denied;
    return { sources: [], servers: servers.map(s => ({ ...s, online: s.online && !isDown(s.id) })),
      unavailable: true, limited: !!limited, site };
  }

  return async function handle(action, b) {
    b = b || {};
    try {
      const refresh = b.refresh === true;
      if (action === 'refresh') {
        // The submenu's Refresh: every catalog, title and season copy is read again. Servers known to be failing stay
        // left out for their ten minutes (asking them again cost the next play about ten seconds on the C4).
        catalogCache.clear(); airedCache.clear();
        return [200, { ok: true }];
      }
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
        return [200, await title(b.type, b.id, refresh)];
      }
      if (action === 'seasons') {
        const show = await title('tv', b.id, refresh);
        return [200, { seasons: show.seasons.map(s => ({ number: s.number, name: s.name })) }];
      }
      if (action === 'episodes' && integer(b.season, 0) && integer(b.page, 1)) {
        // Only an animated show can have aired episodes TMDB does not list yet.
        const anime = b.season > 0 && (b.anime === true || animated(await title('tv', b.id).catch(() => null)));
        const extra = anime ? animeAired(b.id, b.season) : Promise.resolve(0);
        const season = await request('/title/tv/' + b.id + '/season/' + b.season + '?page=' + b.page);
        const episodes = (season.episodes || []).filter(e => integer(e.number, 1))
          .map(e => ({ number: e.number, title: text(e.title, 200) || 'Episode ' + e.number,
            overview: text(e.overview, 400), still: httpsUrl(e.still),
            ...(integer(e.runtime, 1) ? { runtime: e.runtime } : {}) }));
        const more = season.pages > b.page;
        let total = integer(season.total, 0) ? season.total : 0;
        const last = episodes[episodes.length - 1];
        if (!more && last && anime) {
          // An anime episode that has aired but is not on TMDB yet: Watched's anime servers can already stream it.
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
