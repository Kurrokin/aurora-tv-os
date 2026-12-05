'use strict';
const { randomBytes } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const audioRenditions = require('./watched-hls');

const HOSTS = new Set(['docker.surf', 'manifest.casa']);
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

  function remember(entry, extension) {
    const token = randomBytes(18).toString('hex');
    entries.set(token, { ...entry, extension, expires: Date.now() + TTL });
    if (entries.size > 256) entries.delete(entries.keys().next().value);
    return ROUTE + token + extension;
  }

  function register(source) {
    if (!URL.canParse(source)) return '';
    const url = new URL(source);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !HOSTS.has(url.hostname)) return '';
    return remember({ url: url.href }, '.mp4');
  }

  async function attach(variants, origin) {
    await Promise.all(variants.map(async source => {
      if (source.kind === 'hls') {
        const tracks = await audioRenditions(source.url, fetchMedia);
        if (tracks.length) source.audioRenditions = tracks.map(({ manifest, ...track }) => ({ ...track,
          ...(manifest && { url: origin + remember({ manifest }, '.m3u8') }) }));
      } else {
        const route = register(source.url);
        if (route) source.seekUrl = origin + route;
      }
    }));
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
    const route = /^\/watched-media\/([a-f0-9]{36})(\.mp4|\.m3u8)$/.exec(pathname);
    const token = route?.[1];
    const entry = entries.get(token);
    if (!entry || entry.expires < Date.now()) {
      entries.delete(token);
      res.writeHead(404).end();
      return;
    }
    if (entry.extension !== route[2]) { res.writeHead(404).end(); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (entry.manifest) {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': Buffer.byteLength(entry.manifest),
        'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
      res.end(req.method === 'HEAD' ? undefined : entry.manifest);
      return;
    }
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    try {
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
