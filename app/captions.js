/* Render text captions above HTML video without changing its playback URL. */
(function () {
  'use strict';
  window.auroraCaptions = function (video, container) {
    var label = document.createElement('div'), current = null, pending = null;
    label.className = 'videoCaptions';
    label.hidden = true;
    container.appendChild(label);
    function release(node) {
      if (!node) return;
      node.track.oncuechange = null;
      node.track.mode = 'disabled';
      URL.revokeObjectURL(node.src);
      node.remove();
    }
    function paint() {
      var cues = current && current.track.activeCues;
      label.textContent = cues ? Array.prototype.map.call(cues, function (cue) {
        return cue.getCueAsHTML ? cue.getCueAsHTML().textContent : cue.text;
      }).join('\n') : '';
      label.hidden = !label.textContent;
    }
    function clear() {
      if (pending) pending.cancelCaption();
      release(current); current = null; paint();
    }
    function set(raw) {
      if (!raw) { clear(); return Promise.resolve(); }
      var text = raw.trim().replace(/\r\n?/g, '\n');
      if (!/^WEBVTT\b/.test(text)) {
        if (!/\d\d:\d\d:\d\d[,.]\d{3}\s*-->/.test(text)) return Promise.reject(new Error('Unsupported caption format'));
        text = 'WEBVTT\n\n' + text.replace(/(\d\d:\d\d:\d\d),(\d{3})/g, '$1.$2');
      }
      if (pending) pending.cancelCaption();
      return new Promise(function (resolve, reject) {
        var node = document.createElement('track'), timer, finished = false;
        node.kind = 'subtitles';
        node.src = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
        pending = node;
        function finish(error) {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          node.onload = node.onerror = null;
          if (pending === node) pending = null;
          if (error) { release(node); reject(error); return; }
          release(current); current = node;
          current.track.oncuechange = paint; paint(); resolve();
        }
        node.cancelCaption = function () { finish(new Error('Caption cancelled')); };
        node.onload = function () { finish(); };
        node.onerror = function () { finish(new Error('Could not display captions')); };
        timer = setTimeout(function () { finish(new Error('Caption load timed out')); }, 5000);
        video.appendChild(node);
        node.track.mode = 'hidden';
      });
    }
    return { set: set, clear: clear, size: function (value) { label.style.fontSize = 48 * value / 100 + 'px'; } };
  };
})();
