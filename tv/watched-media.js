'use strict';
const { randomBytes } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const audioRenditions = require('./watched-hls');

const HOSTS = new Set(['docker.surf', 'manifest.casa']);
const HLS_HOSTS = new Set(['m.voltality.xyz', 'm.brightside.rest']);
const ROUTE = '/watched-media/';
const TTL = 12 * 60 * 60 * 1000;

function contentRange(value) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(value || '');
  if (!match) return null;
  const [start, end, size] = match.slice(1).map(Number);
  if (!Number.isSafeInteger(size) || start > end || end >= size) return null;
  return { start, end, size };
}

function requestedRange(value, size) {
  if (value === undefined) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || !(match[1] || match[2])) return null;
  const first = Number(match[1]), last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
  if (!match[1]) return last > 0 ? { start: Math.max(0, size - last), end: size - 1 } : null;
  const end = match[2] ? Math.min(last, size - 1) : size - 1;
  return first <= end ? { start: first, end } : null;
}

module.exports = function createWatchedMedia(fetchMedia = fetch) {
  const entries = new Map();
  const playlists = new Map();

  function remember(entry, extension) {
    const token = randomBytes(18).toString('hex');
    entries.set(token, { ...entry, extension, expires: Date.now() + TTL });
    if (entries.size > 4096) entries.delete(entries.keys().next().value);
    return ROUTE + token + extension;
  }

  function hlsRoute(value, base, extension) {
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !HLS_HOSTS.has(url.hostname))
      throw new Error('Unexpected HLS media host');
    const key = extension + url.href;
    const previous = playlists.get(key);
    if (previous && entries.get(previous.token)?.expires > Date.now()) return previous.route;
    const route = remember({ url: url.href, hls: true }, extension);
    playlists.set(key, { route, token: route.slice(ROUTE.length, -extension.length) });
    if (playlists.size > 4096) playlists.delete(playlists.keys().next().value);
    return route;
  }

  function relayPlaylist(text, base, token) {
    let variant = false;
    function route(value, extension) {
      const url = new URL(value, base);
      if (url.protocol !== 'https:' || url.port || url.username || url.password || !HLS_HOSTS.has(url.hostname))
        throw new Error('Unexpected HLS media host');
      return ROUTE + token + '/' + Buffer.from(url.href).toString('base64url') + extension;
    }
    return text.split(/\r?\n/).map(line => {
      if (line.startsWith('#EXT-X-STREAM-INF:')) variant = true;
      if (line && !line.startsWith('#')) {
        const result = route(line, variant ? '.m3u8' : '.ts');
        variant = false;
        return result;
      }
      const extension = /^#EXT-X-(?:SESSION-)?KEY:/.test(line) ? '.key' :
        line.startsWith('#EXT-X-MAP:') ? '.mp4' : line.startsWith('#EXT-X-MEDIA:') ? '.m3u8' : '.ts';
      return line.replace(/\bURI="([^"]+)"/g, (_, value) => 'URI="' + route(value, extension) + '"');
    }).join('\n');
  }

  function register(source) {
    if (!URL.canParse(source)) return '';
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !HOSTS.has(url.hostname)) return '';
    return remember({ url: url.href }, '.mp4');
  }

  async function attach(variants, origin) {
    const additions = [];
    const audioOptions = tracks => tracks.map(({ manifest, ...track }) => ({ ...track,
      ...(manifest && { url: origin + remember({ manifest }, '.m3u8') }) }));
    await Promise.all(variants.map(async source => {
      if (source.kind === 'hls') {
        if (HLS_HOSTS.has(new URL(source.url).hostname)) source.hlsUrl = origin + hlsRoute(source.url, undefined, '.m3u8');
        const tracks = await audioRenditions(source.url, fetchMedia);
        if (tracks.length) source.audioRenditions = audioOptions(tracks);
        if (tracks.qualities?.length) {
          source.quality = 'Auto';
          source.qualities = tracks.qualities.map(item => {
            const url = origin + remember({ manifest: item.manifest }, '.m3u8');
            const option = { ...source, url, hlsUrl: url, quality: item.quality, height: item.height,
              audioRenditions: audioOptions(item.audio) };
            delete option.qualities;
            additions.push(option);
            return url;
          });
        } else if (/^Source \d+$/i.test(source.quality || '') || !source.quality) source.quality = 'Auto';
      } else {
        const route = register(source.url);
        if (route) source.seekUrl = origin + route;
      }
    }));
    variants.push(...additions);
  }

  async function request(entry, start, end, signal) {
    const response = await fetchMedia(entry.url, { redirect: 'error', signal, headers: {
      Range: 'bytes=' + start + '-' + end, 'Accept-Encoding': 'identity'
    } });
    const range = contentRange(response.headers.get('content-range'));
    const encoding = response.headers.get('content-encoding');
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (response.status !== 206 || !range || range.start !== start || range.end > end ||
      (entry.size && range.size !== entry.size) || (encoding && encoding !== 'identity') ||
      type !== 'video/mp4' || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error('Watched provider did not return the expected MP4 range');
    }
    return { ...range, body: response.body };
  }

  async function* stream(entry, part, end, signal) {
    while (true) {
      let bytes = 0;
      const length = part.end - part.start + 1;
      for await (const chunk of part.body) {
        bytes += chunk.length;
        if (bytes > length) throw new Error('Watched provider returned excess bytes');
        yield chunk;
      }
      if (bytes !== length) throw new Error('Watched provider ended a range early');
      if (part.end === end) return;
      part = await request(entry, part.end + 1, end, signal);
    }
  }

  async function serve(req, res, pathname) {
    const route = /^\/watched-media\/([a-f0-9]{36})(?:\/([a-z\d_-]{1,16384}))?(\.mp4|\.m3u8|\.ts|\.key)$/i.exec(pathname);
    const token = route?.[1];
    let entry = entries.get(token);
    if (!entry || entry.expires < Date.now()) {
      entries.delete(token);
      res.writeHead(404).end();
      return;
    }
    if (route[2]) {
      const url = Buffer.from(route[2], 'base64url').toString('utf8');
      if ((!entry.hls && !entry.manifest) || !URL.canParse(url)) { res.writeHead(404).end(); return; }
      const target = new URL(url);
      if (target.protocol !== 'https:' || target.port || target.username || target.password || !HLS_HOSTS.has(target.hostname)) {
        res.writeHead(404).end(); return;
      }
      entry = { ...entry, manifest: null, hls: true, url: target.href, extension: route[3] };
    } else if (entry.extension !== route[3]) { res.writeHead(404).end(); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (entry.manifest) {
      const manifest = relayPlaylist(entry.manifest, undefined, token);
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': Buffer.byteLength(manifest),
        'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
      res.end(req.method === 'HEAD' ? undefined : manifest);
      return;
    }
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    try {
      if (entry.hls) {
        const response = await fetchMedia(entry.url, { redirect: 'error', signal: AbortSignal.any([
          controller.signal, AbortSignal.timeout(15000)
        ]), headers: { 'Accept-Encoding': 'identity', ...(req.headers.range ? { Range: req.headers.range } : {}) } });
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          res.writeHead(response.status === 404 ? 404 : 502).end();
          return;
        }
        const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
        if (entry.extension === '.m3u8') {
          const chunks = [];
          let size = 0;
          for await (const chunk of response.body) {
            size += chunk.length;
            if (size > 512 * 1024) throw new Error('HLS playlist too large');
            chunks.push(chunk);
          }
          const text = Buffer.concat(chunks).toString('utf8');
          if (!text.startsWith('#EXTM3U')) throw new Error('Invalid HLS playlist');
          const manifest = relayPlaylist(text, entry.url, token);
          res.writeHead(200, { ...headers, 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': Buffer.byteLength(manifest) });
          res.end(req.method === 'HEAD' ? undefined : manifest);
        } else {
          headers['Content-Type'] = entry.extension === '.key' ? 'application/octet-stream' :
            entry.extension === '.mp4' ? 'video/mp4' : 'video/mp2t';
          for (const name of ['content-length', 'content-range', 'accept-ranges']) {
            const value = response.headers.get(name);
            if (value) headers[name] = value;
          }
          res.writeHead(response.status, headers);
          if (req.method === 'HEAD') { await response.body.cancel(); res.end(); }
          else await pipeline(Readable.fromWeb(response.body), res);
        }
        return;
      }
      if (!entry.size) {
        const probe = await request(entry, 0, 0, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]));
        entry.size = probe.size;
        await probe.body.cancel();
      }
      const range = requestedRange(req.headers.range, entry.size);
      if (!range) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + entry.size }).end();
        return;
      }
      const { start, end } = range;
      const headers = { 'Content-Type': 'video/mp4', 'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
      const status = req.headers.range === undefined ? 200 : 206;
      if (status === 206) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + entry.size;
      if (req.method === 'HEAD') {
        res.writeHead(status, headers).end();
        return;
      }
      const part = await request(entry, start, end, controller.signal);
      res.writeHead(status, headers);
      await pipeline(Readable.from(stream(entry, part, end, controller.signal)), res);
    } catch (err) {
      if (res.destroyed) return;
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    }
  }

  return { register, attach, serve };
};
