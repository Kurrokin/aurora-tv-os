/* Render text captions above HTML video without changing its playback URL.
   WebVTT (and SRT) is parsed here and the cues are timed from the video's own clock, so captions do not depend on
   the TV's <track> support: on the LG C4 a blob <track> never loaded, and every subtitle failed quietly. */
(function () {
  'use strict';
  var ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '' };
  function seconds(stamp) {
    var m = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(stamp.trim());
    if (!m) return NaN;
    return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] + '00').slice(0, 3)) / 1000;
  }
  function clean(line) {
    return line.replace(/<[^>]*>/g, '').replace(/&(#\d+|#x[\da-f]+|\w+);/gi, function (all, name) {
      if (name[0] === '#') {
        var code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
      }
      var key = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(ENTITIES, key) ? ENTITIES[key] : all;
    });
  }
  // The cues of a WebVTT or SRT text, sorted by start time.
  function parse(raw) {
    var cues = [];
    raw.replace(/\r\n?/g, '\n').split(/\n{2,}/).forEach(function (block) {
      var lines = block.split('\n'), at = -1;
      for (var i = 0; i < lines.length; i++) if (lines[i].indexOf('-->') >= 0) { at = i; break; }
      if (at < 0) return;
      var times = lines[at].split('-->'), start = seconds(times[0]), end = seconds((times[1] || '').trim().split(/\s+/)[0] || '');
      if (!(start >= 0) || !(end > start)) return;
      var text = lines.slice(at + 1).map(clean).join('\n').trim();
      if (text) cues.push({ start: start, end: end, text: text });
    });
    return cues.sort(function (a, b) { return a.start - b.start; });
  }

  window.auroraCaptionCues = parse;
  window.auroraCaptions = function (video, container) {
    var label = document.createElement('div'), cues = null, timer = 0, shown = '';
    label.className = 'videoCaptions';
    label.hidden = true;
    container.appendChild(label);
    function paint() {
      var text = '';
      if (cues && cues.length) {
        var t = video.currentTime, lines = [];
        // Cues are sorted by start: stop at the first one that starts later.
        for (var i = 0; i < cues.length && cues[i].start <= t; i++) if (cues[i].end > t) lines.push(cues[i].text);
        text = lines.join('\n');
      }
      if (text !== shown) { shown = text; label.textContent = text; label.hidden = !text; }
    }
    function tick() {
      clearInterval(timer); timer = 0;
      if (cues && !video.paused) timer = setInterval(paint, 200);
      paint();
    }
    ['play', 'playing', 'pause', 'seeked', 'timeupdate', 'emptied'].forEach(function (name) {
      video.addEventListener(name, name === 'timeupdate' ? paint : tick);
    });
    function clear() {
      cues = null; clearInterval(timer); timer = 0; paint();
    }
    function set(raw) {
      if (!raw) { clear(); return Promise.resolve(); }
      var list = parse(String(raw));
      if (!list.length) return Promise.reject(new Error('Unsupported caption format'));
      cues = list;
      tick();
      return Promise.resolve();
    }
    return { set: set, clear: clear, size: function (value) { label.style.fontSize = 48 * value / 100 + 'px'; } };
  };
})();
