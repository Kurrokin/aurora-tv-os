'use strict';

// Watched's box providers: m., eu., east., west., streamed. and iris. on voltality.xyz or brightside.rest (the site
// rewrites every box to brightside.rest since December 2026), and clubpenguin.quest, where the site reaches Raf's
// regional boxes (/eu/g, /east/g, /west/g).
const BOX_HOST = /^(?:(?:[a-z\d](?:[a-z\d-]{0,38}[a-z\d])?\.)?(?:voltality\.xyz|brightside\.rest)|clubpenguin\.quest)$/i;
function boxHost(hostname) { return typeof hostname === 'string' && BOX_HOST.test(hostname); }
const LIMIT = 128 * 1024;

function location(value, base) {
  if (!URL.canParse(value, base)) return '';
  const url = new URL(value, base);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port && boxHost(url.hostname) ? url.href : '';
}

function attributes(line) {
  const result = {};
  for (const [, key, quoted, value] of line.matchAll(/([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g)) {
    result[key] = quoted ?? value;
  }
  return result;
}

function parseMaster(text, url) {
  if (!text.startsWith('#EXTM3U')) return [];
  const lines = text.trim().split(/\r?\n/);
  const audio = lines.map((line, index) => {
    if (!line.startsWith('#EXT-X-MEDIA:')) return null;
    const fields = attributes(line);
    return fields.TYPE === 'AUDIO' && fields.NAME && fields['GROUP-ID'] ? { ...fields, index } : null;
  }).filter(Boolean);
  const tracks = new Map();
  for (const row of audio) {
    const key = (row.LANGUAGE || row.NAME).toLowerCase();
    if (!tracks.has(key) || row.DEFAULT === 'YES') {
      tracks.set(key, { language: row.LANGUAGE || '', label: row.NAME, default: row.DEFAULT === 'YES' });
    }
  }
  const result = [...tracks.values()];
  if (result.length < 2 || !lines.some(line => line.startsWith('#EXT-X-STREAM-INF:'))) return result;

  // Preserve adaptive variants and subtitles, but expose just the selected audio in this master.
  for (const [key, track] of tracks) {
    const rows = new Map();
    for (const row of audio) {
      if (!row.URI || (row.LANGUAGE || row.NAME).toLowerCase() !== key) continue;
      if (!rows.has(row['GROUP-ID']) || row.DEFAULT === 'YES') rows.set(row['GROUP-ID'], row);
    }
    const selected = new Set([...rows.values()].map(row => row.index));
    const removed = new Set();
    for (const row of audio) if (!selected.has(row.index)) removed.add(row.index);
    let variants = 0;
    for (const [index, line] of lines.entries()) {
      if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
      const group = attributes(line).AUDIO;
      const uri = lines[index + 1];
      const hasUri = uri && !uri.startsWith('#');
      if (rows.has(group) && hasUri) variants++;
      else { removed.add(index); if (hasUri) removed.add(index + 1); }
    }
    if (!variants) continue;
    let valid = true;
    const absolute = value => {
      const safe = location(value, url);
      if (!safe) valid = false;
      return safe;
    };
    const output = lines.map((line, index) => {
      if (removed.has(index)) return null;
      if (selected.has(index)) {
        const fields = line.slice(13).match(/(?:"[^"]*"|[^",])+/g) || [];
        line = '#EXT-X-MEDIA:' + fields.filter(field => !/^(DEFAULT|AUTOSELECT)=/.test(field))
          .concat(['DEFAULT=YES', 'AUTOSELECT=YES']).join(',');
      }
      if (line && !line.startsWith('#')) return absolute(line);
      return line.replace(/\bURI="([^"]*)"/g, (_, value) => 'URI="' + absolute(value) + '"');
    }).filter(line => line !== null);
    if (valid) track.manifest = output.join('\n') + '\n';
  }
  return result;
}

function qualityMasters(text, url) {
  if (!text.startsWith('#EXTM3U')) return [];
  const lines = text.trim().split(/\r?\n/), streams = [], sizes = new Set();
  for (const [index, line] of lines.entries()) {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const fields = attributes(line), resolution = /^(\d+)x(\d+)$/.exec(fields.RESOLUTION || '');
    const uri = lines[index + 1];
    if (!uri || uri.startsWith('#')) return [];
    const height = resolution && Number(resolution[2]);
    if (!height || height > 16384 || !location(uri, url)) return [];
    sizes.add(height); streams.push({ index, height });
  }
  return [...sizes].sort((a, b) => b - a).flatMap(height => {
    const removed = new Set();
    streams.forEach(stream => {
      if (stream.height !== height) { removed.add(stream.index); removed.add(stream.index + 1); }
    });
    let valid = true;
    const absolute = value => { const safe = location(value, url); if (!safe) valid = false; return safe; };
    const output = lines.filter((_, index) => !removed.has(index)).map(line =>
      line && !line.startsWith('#') ? absolute(line) :
        line.replace(/\bURI="([^"]*)"/g, (_, value) => 'URI="' + absolute(value) + '"'));
    return valid ? [{ quality: height + 'p', height, manifest: output.join('\n') + '\n' }] : [];
  });
}

async function audioRenditions(source, fetchMedia) {
  const url = location(source);
  if (!url) return [];
  try {
    const response = await fetchMedia(url, { redirect: 'error', signal: AbortSignal.timeout(2300),
      headers: { Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL' } });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > LIMIT) {
      await response.body?.cancel();
      return [];
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > LIMIT) return [];
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    const tracks = parseMaster(text, url);
    tracks.qualities = qualityMasters(text, url).map(quality => ({ ...quality,
      audio: parseMaster(quality.manifest, url) }));
    return tracks;
  } catch (_) { return []; }
}

module.exports = audioRenditions;
module.exports.boxHost = boxHost;
