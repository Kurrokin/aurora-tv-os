'use strict';
/*
 * Aurora's Plex library: sign-in by code (plex.tv/link), the user's server, its libraries, and playback URLs.
 *
 * No password ever passes through Aurora: the launcher shows a 4-character code, the user enters it at plex.tv/link,
 * and Plex hands this TV a token. The token is kept in plex.json (root only) next to aurorad and is never committed.
 * Playback URLs carry the server's token because the launcher's <video> element fetches them from the server directly;
 * they are only given to the local launcher (aurorad listens on 127.0.0.1).
 *
 * Endpoints (under /plex/): status, link, unlink, sections, items?section=&start=&size=, ondeck, episodes?show=,
 * play?key=, progress (POST {key, time, duration, state}).
 */
const crypto = require('crypto');

const PRODUCT = 'Aurora';
const VERSION = '1.4.0';
const PLEX_TV = 'https://plex.tv';
const CLIENTS = 'https://clients.plex.tv';
// Containers and codecs the TV's own player takes as they are; anything else goes through the server's transcoder
const DIRECT_CONTAINERS = ['mp4', 'm4v', 'mov', 'mkv', 'webm'];
const DIRECT_VIDEO = ['h264', 'hevc', 'h265', 'vp9', 'av1', 'mpeg4'];
const DIRECT_AUDIO = ['aac', 'ac3', 'eac3', 'mp3', 'opus', 'flac', 'mp2', 'vorbis'];

function create(opts) {
  opts = opts || {};
  const fs = opts.fs || require('fs');
  const path = opts.path || require('path');
  const base = opts.base || '/media/developer/aurora';
  const log = opts.log || function () { console.log.apply(console, ['[plex]'].concat([].slice.call(arguments))); };
  const doFetch = opts.fetch || globalThis.fetch;
  const FILE = path.join(base, 'plex.json');

  function load() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { return {}; } }
  let st = load();
  function save() {
    try { fs.writeFileSync(FILE, JSON.stringify(st, null, 2), { mode: 0o600 }); fs.chmodSync(FILE, 0o600); } catch (e) { log('could not save', e.message); }
  }
  if (!st.clientId) { st.clientId = 'aurora-' + crypto.randomBytes(12).toString('hex'); save(); }

  function headers(token) {
    const h = { Accept: 'application/json', 'X-Plex-Product': PRODUCT, 'X-Plex-Version': VERSION,
      'X-Plex-Client-Identifier': st.clientId, 'X-Plex-Platform': 'webOS', 'X-Plex-Device': 'LG TV', 'X-Plex-Device-Name': 'Aurora (LG TV)' };
    if (token) h['X-Plex-Token'] = token;
    return h;
  }
  async function req(url, o) {
    o = o || {};
    const r = await doFetch(url, { method: o.method || 'GET', headers: headers(o.token), signal: AbortSignal.timeout(o.timeout || 10000) });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    const text = await r.text();
    return text ? JSON.parse(text) : {};
  }

  /* ---------------- sign-in by code ---------------- */
  let pin = null, pinTimer = null;
  async function startLink() {
    const j = await req(PLEX_TV + '/api/v2/pins?strong=false', { method: 'POST' });
    pin = { id: j.id, code: j.code, expiresAt: Date.now() + (j.expiresIn || 900) * 1000 };
    clearInterval(pinTimer);
    pinTimer = setInterval(pollLink, 2000);
    return { code: pin.code, url: 'plex.tv/link', expiresIn: Math.round((pin.expiresAt - Date.now()) / 1000) };
  }
  async function pollLink() {
    if (!pin) return clearInterval(pinTimer);
    if (Date.now() > pin.expiresAt) { pin = null; return clearInterval(pinTimer); }
    try {
      const j = await req(PLEX_TV + '/api/v2/pins/' + pin.id);
      if (!j.authToken) return;
      clearInterval(pinTimer); pin = null;
      st.token = j.authToken; st.server = null; save();
      log('linked to Plex');
      await chooseServer().catch(function (e) { log('no server yet:', e.message); });
    } catch (e) { if (e.status === 404) { pin = null; clearInterval(pinTimer); } }
  }

  /* ---------------- the server ---------------- */
  // The owned server first; for each, a local connection first, then remote, relay last. The first that answers wins.
  async function chooseServer() {
    if (!st.token) throw new Error('not linked');
    const list = await req(CLIENTS + '/api/v2/resources?includeHttps=1&includeRelay=1', { token: st.token, timeout: 15000 });
    const servers = (list || []).filter(function (r) { return String(r.provides || '').split(',').indexOf('server') >= 0; })
      .sort(function (a, b) { return (b.owned ? 1 : 0) - (a.owned ? 1 : 0); });
    for (const s of servers) {
      const conns = (s.connections || []).slice().sort(function (a, b) {
        const rank = function (c) { return c.relay ? 2 : c.local ? 0 : 1; };
        return rank(a) - rank(b);
      });
      for (const c of conns) {
        try {
          await req(c.uri + '/identity', { token: s.accessToken || st.token, timeout: 3500 });
          st.server = { name: s.name, id: s.clientIdentifier, uri: c.uri, token: s.accessToken || st.token, local: !!c.local, relay: !!c.relay };
          save();
          log('server', s.name, c.local ? '(local)' : c.relay ? '(relay)' : '(remote)');
          return st.server;
        } catch (e) { /* next */ }
      }
    }
    throw new Error('no reachable Plex server on this account');
  }
  async function server() { return st.server || chooseServer(); }
  // A call to the server; if the saved address stopped answering, look the server up again once
  async function pms(p, o) {
    let s = await server();
    try { return await req(s.uri + p, Object.assign({ token: s.token }, o)); }
    catch (e) {
      if (e.status === 401 || e.name === 'TimeoutError' || /fetch failed|ECONN|ENOTFOUND|EHOST/.test(String(e.message))) {
        st.server = null; s = await chooseServer();
        return req(s.uri + p, Object.assign({ token: s.token }, o));
      }
      throw e;
    }
  }

  /* ---------------- library ---------------- */
  function img(s, thumb, w, h) {
    if (!thumb) return '';
    return s.uri + '/photo/:/transcode?width=' + w + '&height=' + h + '&minSize=1&upscale=1&url=' + encodeURIComponent(thumb) +
      '&X-Plex-Token=' + encodeURIComponent(s.token);
  }
  function item(s, m) {
    const show = m.type === 'show', ep = m.type === 'episode';
    return {
      key: m.ratingKey, type: m.type, title: m.title, year: m.year || null,
      show: ep ? m.grandparentTitle : undefined, season: ep ? m.parentIndex : undefined, episode: ep ? m.index : undefined,
      summary: m.summary || '', duration: m.duration || 0, offset: m.viewOffset || 0,
      watched: show ? (m.leafCount && m.viewedLeafCount >= m.leafCount) : !!m.viewCount,
      left: show ? Math.max(0, (m.leafCount || 0) - (m.viewedLeafCount || 0)) : undefined,
      poster: img(s, ep ? (m.grandparentThumb || m.parentThumb || m.thumb) : m.thumb, 300, 450),
      still: ep ? img(s, m.thumb, 480, 270) : undefined,
      art: img(s, m.art || m.grandparentArt, 1280, 720)
    };
  }
  async function sections() {
    const s = await server(), j = await pms('/library/sections');
    return ((j.MediaContainer && j.MediaContainer.Directory) || [])
      .filter(function (d) { return d.type === 'movie' || d.type === 'show'; })
      .map(function (d) { return { key: d.key, title: d.title, type: d.type }; });
  }
  async function items(q) {
    const s = await server();
    const start = Math.max(0, parseInt(q.start, 10) || 0), size = Math.min(120, Math.max(1, parseInt(q.size, 10) || 60));
    if (!/^\d+$/.test(String(q.section || ''))) throw Object.assign(new Error('section must be a number'), { status: 400 });
    const j = await pms('/library/sections/' + q.section + '/all?sort=addedAt:desc&X-Plex-Container-Start=' + start + '&X-Plex-Container-Size=' + size);
    const mc = j.MediaContainer || {};
    return { total: mc.totalSize || (mc.Metadata || []).length, items: (mc.Metadata || []).map(function (m) { return item(s, m); }) };
  }
  async function ondeck() {
    const s = await server(), j = await pms('/library/onDeck');
    return { items: ((j.MediaContainer && j.MediaContainer.Metadata) || []).map(function (m) { return item(s, m); }) };
  }
  async function episodes(q) {
    if (!/^\d+$/.test(String(q.show || ''))) throw Object.assign(new Error('show must be a number'), { status: 400 });
    const s = await server(), j = await pms('/library/metadata/' + q.show + '/allLeaves');
    const list = ((j.MediaContainer && j.MediaContainer.Metadata) || []).map(function (m) { return item(s, m); });
    const next = list.findIndex(function (e) { return !e.watched; });
    return { items: list, next: next < 0 ? 0 : next };
  }

  /* ---------------- playback ---------------- */
  function canDirectPlay(media) {
    if (!media) return false;
    return DIRECT_CONTAINERS.indexOf(String(media.container || '').toLowerCase()) >= 0 &&
      DIRECT_VIDEO.indexOf(String(media.videoCodec || '').toLowerCase()) >= 0 &&
      DIRECT_AUDIO.indexOf(String(media.audioCodec || '').toLowerCase()) >= 0;
  }
  function hlsUrl(s, key, offsetSec, session) {
    const p = new URLSearchParams({
      path: '/library/metadata/' + key, mediaIndex: '0', partIndex: '0', protocol: 'hls', fastSeek: '1',
      directPlay: '0', directStream: '1', directStreamAudio: '0', videoQuality: '100', maxVideoBitrate: '20000',
      videoResolution: '1920x1080', subtitleSize: '100', audioBoost: '100', location: s.local ? 'lan' : 'wan',
      offset: String(Math.max(0, Math.floor(offsetSec || 0))), session: session, 'X-Plex-Session-Identifier': session,
      'X-Plex-Client-Identifier': st.clientId, 'X-Plex-Product': 'Plex Web', 'X-Plex-Platform': 'Chrome', 'X-Plex-Device': 'webOS',
      'X-Plex-Token': s.token
    });
    return s.uri + '/video/:/transcode/universal/start.m3u8?' + p.toString();
  }
  async function play(q) {
    if (!/^\d+$/.test(String(q.key || ''))) throw Object.assign(new Error('key must be a number'), { status: 400 });
    const s = await server(), j = await pms('/library/metadata/' + q.key);
    const m = ((j.MediaContainer && j.MediaContainer.Metadata) || [])[0];
    if (!m) throw Object.assign(new Error('not found'), { status: 404 });
    const media = (m.Media || [])[0], part = media && (media.Part || [])[0];
    const session = crypto.randomBytes(8).toString('hex');
    const offset = (m.viewOffset || 0) / 1000;
    return {
      key: m.ratingKey, title: m.type === 'episode' ? m.grandparentTitle + ' · S' + m.parentIndex + ' E' + m.index + ' · ' + m.title : m.title,
      duration: m.duration || (media && media.duration) || 0, offset: offset, session: session,
      direct: part && canDirectPlay(media) ? s.uri + part.key + '?X-Plex-Token=' + encodeURIComponent(s.token) : null,
      // starts at `offset`; the launcher swaps the offset parameter to start the stream elsewhere
      hls: hlsUrl(s, m.ratingKey, offset, session),
      media: media ? { container: media.container, video: media.videoCodec, audio: media.audioCodec, resolution: media.videoResolution } : null
    };
  }
  // Where the user is, so Plex shows "continue watching" and marks things watched
  async function progress(b) {
    if (!b || !/^\d+$/.test(String(b.key || ''))) throw Object.assign(new Error('key must be a number'), { status: 400 });
    const state = ['playing', 'paused', 'stopped'].indexOf(b.state) >= 0 ? b.state : 'playing';
    const time = Math.max(0, Math.round(+b.time || 0)), duration = Math.max(0, Math.round(+b.duration || 0));
    await pms('/:/timeline?ratingKey=' + b.key + '&key=' + encodeURIComponent('/library/metadata/' + b.key) +
      '&state=' + state + '&time=' + time + '&duration=' + duration + '&identifier=com.plexapp.plugins.library', { timeout: 6000 });
    if (state === 'stopped' && duration && time / duration > 0.92) {
      await pms('/:/scrobble?identifier=com.plexapp.plugins.library&key=' + b.key, { timeout: 6000 });
      return { ok: true, watched: true };
    }
    return { ok: true };
  }

  async function status() {
    return { linked: !!st.token, linking: pin ? { code: pin.code, url: 'plex.tv/link' } : null,
      server: st.server ? { name: st.server.name, local: st.server.local, relay: st.server.relay } : null };
  }

  // [httpStatus, body]
  async function handle(name, q, body) {
    try {
      switch (name) {
        case 'status': return [200, await status()];
        case 'link': return [200, await startLink()];
        case 'unlink': st.token = null; st.server = null; pin = null; clearInterval(pinTimer); save(); return [200, { ok: true }];
        case 'sections': return [200, { sections: await sections() }];
        case 'items': return [200, await items(q)];
        case 'ondeck': return [200, await ondeck()];
        case 'episodes': return [200, await episodes(q)];
        case 'play': return [200, await play(q)];
        case 'progress': return [200, await progress(body)];
        default: return [404, { error: 'unknown' }];
      }
    } catch (e) {
      if (/not linked/.test(e.message)) return [409, { error: 'not linked' }];
      log(name, 'failed:', e.message);
      return [e.status && e.status < 500 ? e.status : 502, { error: e.message }];
    }
  }

  return { handle: handle, canDirectPlay: canDirectPlay, hlsUrl: hlsUrl, item: item, _state: function () { return st; } };
}

module.exports = create;
