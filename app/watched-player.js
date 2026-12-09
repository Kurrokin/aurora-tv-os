/* The streaming player shared by the TV submenu (app/tv-submenu.js) and the standalone Watched app.
   It resolves a title through aurorad's /watched/play (or the standalone app's Luna service), ranks the sources,
   picks the TV submenu defaults (highest resolution, English audio, subtitles on at 50%), seeks with the remote and
   the Magic Remote pointer, and records the position in the shared library (A.tvLibrary). */
(function () {
  'use strict';
  var A = window.Aurora, el = A.el, button = A.button;

  function api(action, params) {
    if (A.watchedRequest) return A.watchedRequest(action, params);
    return A.api('/watched/' + action, Object.assign({ localKey: window.auroraLocalKey }, params), 24000);
  }
  function errorText(err) {
    if (err.status === 401 || err.status === 403) return 'Access denied. Check the Watched session and Aurora installation.';
    if (err.status === 404) return 'This title is no longer available.';
    if (err.status === 429) return 'Watched is busy. Try again in a moment.';
    return 'Could not reach Watched. Try again.';
  }
  // The same title in Watched's own player (tv/watched.js sends it too).
  function siteAddress(target) {
    return 'https://watched.cx/' + (target.type === 'tv' ?
      'tv/' + target.id + '?s=' + target.season + '&e=' + target.episode : 'movie/' + target.id);
  }
  var library = {
    record: function () { if (A.tvLibrary) A.tvLibrary.record.apply(A.tvLibrary, arguments); },
    finish: function () { if (A.tvLibrary) A.tvLibrary.finish.apply(A.tvLibrary, arguments); }
  };

  // Remote navigation for the player's option menus.
  function streamNavigation(wrap) {
    var motion = A.streamMotion(wrap);
    var rows = [];
    return {
      setRows: function (groups) { rows = groups.filter(function (group) { return group.nodes.length; }); },
      onFocus: motion.focus,
      onClose: motion.stop,
      onKey: function (direction) {
        var current = A.S.focus, index = -1;
        if (motion.wheelSurface()) {
          var bounds = wrap.getBoundingClientRect();
          var visible = rows.find(function (group) {
            var rect = group.nodes[0].getBoundingClientRect();
            return rect.bottom > bounds.top && rect.top < bounds.bottom;
          });
          if (visible && (!current || !wrap.contains(current))) { A.setFocus(visible.nodes[0]); return true; }
        }
        rows.forEach(function (group, i) { if (group.nodes.indexOf(current) >= 0) index = i; });
        if (index < 0) { if (rows.length) A.setFocus(rows[0].nodes[0]); return true; }
        if (direction === 'up' && rows[index - 1]) A.setFocus(rows[index - 1].nodes[0]);
        if (direction === 'down' && rows[index + 1]) A.setFocus(rows[index + 1].nodes[0]);
        return true;
      }
    };
  }

  function play(title, target, nextEpisode, context) {
    context = context || {};
    var box = el('div', 'full plexPlayer watchedPlayer streamSurface'), video = el('video'), bar = el('div', 'pBar');
    var catalogLayer = A.topLayer();
    if (catalogLayer && catalogLayer.el.classList.contains('watchedPage')) catalogLayer.el.classList.add('streamCovered');
    var status = el('div', 'pState'), actions = el('div', 'pActions'), times = el('div', 'pTimes');
    var timeline = el('input', 'wScrub f');
    timeline.type = 'range'; timeline.min = 0; timeline.max = 0; timeline.step = 1;
    timeline.setAttribute('aria-label', 'Playback position');
    var source, stream = {}, variants = [], loading = false, resolving = false, failed = false, closed = false;
    var timer, startTimer, seekTimer, bufferTimer, pendingPosition = null, lastActivity = 0;
    var seekAttempts = 0;
    var scrubPointer = null, scrubBounds, controlsHiddenByGreen = false;
    var fallback = [], previous, seekTo = 0, autoplay = true, captionRequest = 0, usingSeekUrl = false;
    var lastPosition = 0, lastPaint = 0, lastPointer = 0, opened = 0, attempted = new Set();
    // TV submenu defaults: the highest resolution, English audio when the stream has it, and subtitles on at 50%.
    var speed = 1, fit = 'Fit', captionId = '', captionSize = 50, autoNext = false;
    var audioPreference = '', activeRendition = null, triedServers = new Set(), failedOpens = {};
    var audioChosen = false, captionChosen = false, startAt = context.resumeAt > 0 ? context.resumeAt : 0;
    var lastSaved = 0, finished = false;
    box.appendChild(video);
    var captions = window.auroraCaptions(video, box);
    captions.size(captionSize);
    var toggle = button('btn', 'Play', togglePlayback);
    var gear = button('btn wGear', '⚙ Settings', settings);

    function togglePlayback() {
      if (failed) return resolve();
      if (loading || !video.currentSrc) return;
      if (video.paused) start(); else video.pause();
      reveal(true);
    }
    function clock(seconds) {
      var sec = Math.max(0, Math.floor(seconds || 0));
      var hour = Math.floor(sec / 3600), min = Math.floor(sec % 3600 / 60), rest = sec % 60;
      return (hour ? hour + ':' + String(min).padStart(2, '0') : min) + ':' + String(rest).padStart(2, '0');
    }
    function usableTime(time) {
      // GStreamer can expose its unsigned unknown-time sentinel as finite seconds.
      return Number.isFinite(time) && time >= 0 && time < 18446744073;
    }
    function paint() {
      var ranges = video.seekable, live = !usableTime(video.duration);
      var position = pendingPosition === null ? video.currentTime : pendingPosition;
      var end = live && ranges.length ? ranges.end(ranges.length - 1) : video.duration;
      if (!usableTime(end)) end = 0;
      var start = live && end > 0 ? ranges.start(0) : 0;
      if (scrubPointer === null) {
        var min = String(Math.floor(start)), max = String(Math.ceil(end));
        if (timeline.min !== min) timeline.min = min;
        if (timeline.max !== max) timeline.max = max;
        var value = String(Math.max(+min, Math.min(+max, Math.floor(position || 0))));
        if (timeline.value !== value) timeline.value = value;
      } else position = Number(timeline.value);
      paintPosition(position, start, end, live);
      var label = failed ? 'Retry' : video.paused ? 'Play' : 'Pause';
      if (toggle.textContent !== label) toggle.textContent = label;
    }
    var displayedPosition = '';
    function paintPosition(position, start, end, live) {
      var progress = (end > start ? Math.max(0, Math.min(100, (position - start) / (end - start) * 100)) : 0).toFixed(2) + '%';
      if (progress !== displayedPosition) {
        displayedPosition = progress;
        timeline.style.setProperty('--stream-progress', progress);
      }
      var label = clock(position) + ' / ' + (live && end ? 'Live' : clock(end));
      if (times.textContent !== label) times.textContent = label;
    }
    function hideControls() {
      clearTimeout(timer);
      bar.classList.add('hide'); box.classList.remove('controlsVisible');
      A.setFocus(timeline);
    }
    function reveal(userAction) {
      if (userAction) controlsHiddenByGreen = false;
      if (controlsHiddenByGreen) return;
      clearTimeout(timer);
      bar.classList.remove('hide'); box.classList.add('controlsVisible');
      paint();
      if (scrubPointer === null && !video.paused && !failed && A.topLayer() === layer) timer = setTimeout(function () {
        if (A.topLayer() === layer) hideControls();
      }, 4500);
    }
    function endScrub(e) {
      if (e.pointerId !== scrubPointer) return;
      if (e.type === 'pointerup') {
        updateScrub(e);
        scrubPointer = null;
        seekPosition(Number(timeline.value));
      } else {
        scrubPointer = null;
        reveal();
      }
    }
    function updateScrub(e) {
      if (e.pointerId !== scrubPointer) return;
      var fraction = Math.max(0, Math.min(1, (e.clientX - scrubBounds.left) / scrubBounds.width));
      var min = Number(timeline.min), max = Number(timeline.max);
      timeline.value = Math.round(min + (max - min) * fraction);
      paintPosition(Number(timeline.value), min, max, !usableTime(video.duration));
    }
    function clearSeek() {
      clearTimeout(seekTimer);
      pendingPosition = null;
    }
    function commitSeek() {
      if (pendingPosition === null) return;
      clearTimeout(seekTimer);
      seekAttempts++;
      try { video.currentTime = pendingPosition; } catch (_) { clearSeek(); return; }
      seekTimer = setTimeout(function () {
        if (pendingPosition !== null && Math.abs(video.currentTime - pendingPosition) > 1.5 && seekAttempts < 3) commitSeek();
        else { clearSeek(); paint(); }
      }, 1200);
    }
    function seekPosition(position) {
      if (video.readyState && isFinite(position)) {
        var ranges = video.seekable;
        if (usableTime(video.duration) && video.duration > 0) {
          position = Math.max(0, Math.min(video.duration, position));
        } else if (ranges.length && usableTime(ranges.end(ranges.length - 1)) && ranges.end(ranges.length - 1) > ranges.start(0)) {
          var closest = NaN;
          for (var i = 0; i < ranges.length; i++) {
            var clamped = Math.max(ranges.start(i), Math.min(ranges.end(i), position));
            if (!isFinite(closest) || Math.abs(clamped - position) < Math.abs(closest - position)) closest = clamped;
          }
          position = closest;
        } else {
          if (!loading) status.textContent = 'Seeking is unavailable for this source.';
          reveal(true); return;
        }
        try {
          clearSeek(); pendingPosition = position;
          seekAttempts = 0;
          commitSeek();
        } catch (_) { clearSeek(); }
      }
      reveal(true);
    }
    function seek(seconds) {
      seekPosition((pendingPosition === null ? video.currentTime : pendingPosition) + seconds);
    }
    function unavailable(message) {
      clearTimeout(startTimer); clearBuffer();
      failed = true; loading = false;
      video.pause(); video.removeAttribute('src'); video.load();
      status.textContent = message;
      // Nothing to seek in: the transport buttons and the timeline step aside.
      box.classList.add('pNoSource');
      // Watched's own player streams from servers its TV API does not offer (see tv/watched.js): offer it.
      siteButton.hidden = !A.openSite;
      siteNote.hidden = siteButton.hidden;
      reveal(true);
      if (!siteButton.hidden && A.topLayer() === layer) A.setFocus(siteButton);
    }
    /* The human check: watched.cx can show Cloudflare's "Verify you are human" before it plays (Overgeared episode 11 on
       the C4). Aurora never answers it; the viewer does, on the page in the TV's browser. Back in Aurora (main.js
       backFromSite keeps this player), the player asks Aurora's servers again (visibility below). */
    var siteOpened = false;
    function onSite() {
      if (!A.openSite) return;
      siteOpened = true;
      A.openSite(stream.site || siteAddress(target));
    }
    function nothingPlays(result) {
      var what = target.type === 'tv' ? 'episode' : 'title';
      if (result && result.limited) return 'Phoenix, the server with this ' + what + ', is at its stream limit right now. ' +
        'Try again in a few minutes, or play it on watched.cx.';
      return 'None of Aurora’s servers has this ' + what + ' yet. Watched’s own player may already have it.';
    }
    function start() {
      var request = opened;
      var promise = video.play();
      if (promise) promise.catch(function (err) {
        if (err.name === 'NotAllowedError' && !closed && !failed && request === opened) {
          clearTimeout(startTimer); loading = false; status.textContent = 'Press OK to play.'; reveal();
        }
      });
    }
    function openSource(candidate, position, paused, direct) {
      clearTimeout(startTimer); clearSeek(); clearBuffer();
      opened++; attempted.add(candidate.url);
      source = candidate; seekTo = position; autoplay = !paused; loading = true; failed = false;
      box.classList.remove('pNoSource');
      lastPosition = position;
      status.textContent = 'Opening stream…'; reveal();
      activeRendition = (source.audioRenditions || []).find(function (item) {
        return item.url && audioKey(item.language, item.label) === audioPreference;
      });
      usingSeekUrl = !direct && !activeRendition && !!(source.hlsUrl || source.seekUrl);
      video.src = activeRendition ? activeRendition.url : usingSeekUrl ? source.hlsUrl || source.seekUrl : source.url;
      // Exposed for checks: the opened resolution and audio.
      box.dataset.quality = source.quality || '';
      box.dataset.audio = activeRendition ? (activeRendition.language || activeRendition.label || '') : 'stream';
      if (autoplay) start(); else video.load();
      startTimer = setTimeout(nextSource, 20000);
    }
    function serverOf(item) { return (item && (item.server || stream.server)) || ''; }
    function nextSource() {
      clearTimeout(startTimer); clearBuffer();
      if (closed || failed || resolving) return;
      // A server whose streams fail to open three times in a row (its segments fail) is left with its other
      // qualities, so the next server is tried in seconds instead of after every quality of this one.
      var giveUp = false;
      if (loading) {
        var id = serverOf(source);
        failedOpens[id] = (failedOpens[id] || 0) + 1;
        giveUp = failedOpens[id] >= 3;
        if (giveUp) fallback = fallback.filter(function (item) { return serverOf(item) !== id; });
      }
      if (!giveUp && loading && activeRendition) {
        audioPreference = '';
        return openSource(source, seekTo, !autoplay);
      }
      if (!giveUp && loading && usingSeekUrl) return openSource(source, seekTo, !autoplay, true);
      fallback = fallback.filter(function (item) { return !attempted.has(item.url); });
      if (fallback.length) return openSource(fallback.shift(), seekTo, !autoplay);
      if (previous) {
        var restore = previous; previous = null; stream = restore.stream; variants = stream.variants;
        return openSource(restore.source, restore.at, restore.paused);
      }
      var alternate = (stream.servers || []).find(function (item) { return item.online && !triedServers.has(item.id); });
      if (alternate) return resolve(alternate.id, true);
      unavailable('The player could not open this stream. Watched’s own player may still play it.');
    }
    function clearBuffer() { clearTimeout(bufferTimer); bufferTimer = 0; }
    function waitForPlayback() {
      if (bufferTimer || loading || failed || closed || video.paused || video.ended || document.hidden) return;
      var at = video.currentTime, request = opened;
      bufferTimer = setTimeout(function () {
        bufferTimer = 0;
        if (request !== opened || video.paused || video.ended || closed || document.hidden ||
            Math.abs(video.currentTime - at) > 0.25 || (video.readyState >= 3 && !video.seeking)) return;
        var untried = variants.filter(function (item) { return !attempted.has(item.url); });
        var resolution = function (item) { return Number((String(item.quality).match(/\d{3,4}/) || [0])[0]); };
        var smaller = untried.filter(function (item) { return resolution(item) > 0 && resolution(item) < resolution(source); })
          .sort(function (a, b) { return resolution(b) - resolution(a); });
        fallback = smaller.concat(untried.filter(function (item) { return smaller.indexOf(item) < 0; }));
        if (!fallback.length) { status.textContent = 'Buffering…'; reveal(); return; }
        seekTo = pendingPosition === null ? Math.max(lastPosition, video.currentTime) : pendingPosition;
        nextSource();
      }, 6500);
    }
    function resolve(server, recovering) {
      if (resolving || (loading && !recovering)) return;
      if (!server) triedServers.clear(); else triedServers.add(server);
      var wasFailed = failed;
      resolving = true; failed = false; siteButton.hidden = true; siteNote.hidden = true;
      var first = server ? 'Checking server…' : 'Finding stream…';
      status.textContent = first; reveal();
      // The wait explained: Watched's servers can take a while (a new episode, a busy server), so the count shows it is
      // still working instead of a frozen line.
      var asked = Date.now(), waiting = setInterval(function () {
        if (!resolving || closed) return clearInterval(waiting);
        var seconds = Math.round((Date.now() - asked) / 1000);
        if (seconds >= 4) status.textContent = first + ' ' + seconds + ' s. Still asking Watched’s servers; a new episode ' +
          'or a busy server can take up to 20 seconds.';
      }, 1000);
      api('play', Object.assign({}, target, server ? { server: server } : {})).then(function (result) {
        if (closed) return;
        var options = result.variants || (result.sources || []).map(function (url) { return { url: url, quality: 'Original' }; });
        if (server) options = options.filter(function (item) { return (item.server || result.server) === server; });
        if (!options.length) {
          if (recovering) return true;
          if (!source) { stream = result; return unavailable(nothingPlays(result)); }
          status.textContent = result.limited ? 'That server is at its stream limit. Try again in a few minutes.' :
            'This server did not return a stream for this title.';
          reveal();
          return;
        }
        var at = recovering ? seekTo : source && !wasFailed ? video.currentTime : source ? 0 : startAt;
        var paused = recovering ? !autoplay : source && !wasFailed && video.paused;
        var nextServer = options[0].server || result.server;
        if (nextServer) triedServers.add(nextServer);
        if (source && !recovering && !wasFailed) previous = { source: source, stream: stream, at: at, paused: paused };
        if (source && (source.server || stream.server) !== nextServer) caption('');
        stream = result;
        stream.variants = variants = options;
        var ranked = rankVariants(variants);
        var initial = ranked[0];
        if (!audioChosen) {
          var english = (initial.audioRenditions || []).find(function (item) {
            return item.url && (audioKey(item.language, item.label) === 'en' || /^english\b/i.test(item.label || ''));
          });
          audioPreference = english ? audioKey(english.language, english.label) : '';
        }
        attempted.clear();
        fallback = ranked.slice(1);
        openSource(initial, at, paused);
        if (!captionChosen && !captionId) defaultCaption();
      }).catch(function (err) {
        if (closed) return;
        if (recovering) return true;
        if (!source) unavailable(errorText(err)); else { status.textContent = errorText(err); reveal(); }
      }).then(function (retry) { clearInterval(waiting); resolving = false; if (retry) nextSource(); });
    }
    function height(item) {
      return item.height || Number((String(item.quality || '').match(/(\d{3,4})\s*p\b/i) || [0, 0])[1]);
    }
    // Highest resolution first and lower ones next; adaptive and unlabelled sources follow as fallbacks.
    function rankVariants(list) {
      return list.slice().sort(function (a, b) {
        return height(b) - height(a) ||
          (b.audioRenditions || []).length - (a.audioRenditions || []).length ||
          Number(/^(auto|adaptive)$/i.test(b.quality)) - Number(/^(auto|adaptive)$/i.test(a.quality));
      });
    }
    // English subtitles first (the next English track if one fails to load), otherwise the first track.
    function defaultCaption() {
      var subtitles = stream.subtitles || [];
      var english = subtitles.filter(function (item) {
        return /^en(g)?\b/i.test(item.language || '') || /^english\b/i.test(item.label || '');
      }).filter(function (item) { return !/forced/i.test(item.label || ''); });
      var queue = (english.length ? english : subtitles.slice(0, 1)).slice(0, 3);
      (function next() {
        var pick = queue.shift();
        if (pick && !captionChosen && !closed) caption(pick.id, next);
      })();
    }
    function menu(name, rows, selected) {
      var panel = el('div', 'panel pSettings watchedOptions streamSurface'), wrap = el('div', 'gridWrap pSettingsWrap streamViewport');
      var list = el('div', 'rows'), dialog;
      panel.appendChild(el('h3', '', name)); wrap.appendChild(list); panel.appendChild(wrap);
      rows.forEach(function (item) {
        var option = button('row', undefined, function () { A.popLayer(dialog); item.run(); });
        option.appendChild(el('span', 'rLabel', item.label));
        if (item.value) option.appendChild(el('span', 'rValue', item.value));
        if (selected !== undefined && item.id === selected) option.classList.add('current');
        list.appendChild(option);
      });
      if (!rows.length) list.appendChild(el('p', 'help', 'This stream has no additional options.'));
      var back = button('row', 'Back', function () { A.popLayer(dialog); });
      list.appendChild(back);
      var nav = streamNavigation(wrap);
      nav.setRows(Array.prototype.map.call(list.querySelectorAll('.f'), function (item) { return { nodes: [item] }; }));
      dialog = A.pushLayer({ el: panel, first: '.current', keepBelow: true, onKey: nav.onKey, onFocus: nav.onFocus,
        onClose: function () { nav.onClose(); reveal(); } });
    }
    function pick(name, options, selected, apply) {
      menu(name, options.map(function (item) {
        return { id: item.id, label: item.label, value: item.value, run: function () { apply(item.id); } };
      }), selected);
    }
    function caption(id, automatic) {
      var request = ++captionRequest;
      if (!id) { captions.clear(); captionId = ''; delete box.dataset.caption; return; }
      var track = (stream.subtitles || []).find(function (item) { return item.id === id; });
      if (!track) return;
      /* Phoenix's subtitle links (manifest.casa) answer a request from a page with a redirect to a 1.9 MB decoy video
         (manifest.casa/decoy/clip.mp4), seen on the C4 on 2026-12-08; the backend (Aurora's TV-app client, or the
         standalone app's service) receives the WebVTT text. So the backend reads the subtitle first, and the page's own
         read is only the fallback, which refuses a redirect, a non-text answer or a file without cues. */
      function fetchText() {
        var ctl = window.AbortController ? new AbortController() : null;
        var deadline = ctl && setTimeout(function () { ctl.abort(); }, 8000);
        return fetch(track.url, { signal: ctl && ctl.signal, credentials: 'omit', redirect: 'error' }).then(function (res) {
          var type = res.headers.get('Content-Type') || '';
          if (!res.ok || /^(video|audio|image)\//i.test(type) ||
              Number(res.headers.get('Content-Length')) > 2 * 1024 * 1024) throw new Error('Caption failed');
          return res.text();
        }).then(function (text) {
          clearTimeout(deadline);
          if (text.indexOf('-->') < 0) throw new Error('Caption failed');
          return text;
        }, function (error) {
          clearTimeout(deadline); throw error;
        });
      }
      api('subtitle', Object.assign({}, target, { server: source && source.server, track: id })).then(function (result) {
        if (!result || typeof result.text !== 'string' || result.text.indexOf('-->') < 0) throw new Error('Caption failed');
        return result.text;
      }).catch(fetchText).then(function (text) {
        if (!closed && request === captionRequest) return captions.set(text).then(function () {
          captionId = id; box.dataset.caption = track.language + ':' + track.label;
        });
      }).catch(function () {
        if (closed || request !== captionRequest) return;
        // An automatic default tries its next candidate quietly; a choice from the menu reports the failure.
        if (typeof automatic === 'function') automatic();
        else if (!automatic) { status.textContent = 'Could not load that subtitle.'; reveal(); }
      });
    }
    function audioKey(language, label) {
      var tag = (language || '').toLowerCase().split(/[-_]/)[0];
      return ({ jpn: 'ja', eng: 'en' })[tag] || (tag && tag !== 'und' ? tag : (label || '').toLowerCase());
    }
    function audioInfo() {
      var tracks = Array.prototype.slice.call(video.audioTracks || []), choices = [];
      var renditions = source && source.audioRenditions || [];
      var defaultRendition = renditions.find(function (item) { return item.default; }) || renditions[0];
      var selected = activeRendition && audioKey(activeRendition.language, activeRendition.label);
      renditions.forEach(function (item) {
        if (item.url) choices.push({ id: audioKey(item.language, item.label), label: item.label, rendition: item });
      });
      tracks.forEach(function (track, index) {
        var meta = (stream.audio || []).find(function (item) { return item.index === index; }) || {};
        var key = audioKey(track.language, '') || audioKey(meta.language, '');
        var tag = renditions.find(function (item) { return audioKey(item.language, item.label) === key; });
        if (!key && tracks.length === 1) tag = activeRendition || defaultRendition;
        var id = tag ? audioKey(tag.language, tag.label) : key || 'track-' + index;
        var languageName = { ja: 'Japanese', en: 'English' }[id];
        var label = tag && tag.label || meta.label || languageName || track.label || track.language || 'Track ' + (index + 1);
        var duplicate = choices.find(function (item) { return item.id === id; });
        if (duplicate && duplicate.track) {
          id = 'track-' + index;
          label = track.label || meta.label || label + ' (' + (index + 1) + ')';
        }
        if (!duplicate || duplicate.track) choices.push({ id: id, label: label, track: track });
        if (!activeRendition && track.enabled) selected = id;
      });
      if (!selected && defaultRendition) selected = audioKey(defaultRendition.language, defaultRendition.label);
      if (!choices.length && defaultRendition) choices.push({ id: selected, label: defaultRendition.label });
      var current = choices.find(function (item) { return item.id === selected; });
      return { tracks: tracks, choices: choices, selected: selected,
        label: current && current.label || defaultRendition && defaultRendition.label || 'Stream default' };
    }
    function settings() {
      clearTimeout(timer);
      var servers = (stream.servers || []).filter(function (s) { return s.online; });
      var serverId = source && (source.server || stream.server);
      var qualities = variants.filter(function (item) { return !serverId || !item.server || item.server === serverId; });
      // Different provider mirrors can advertise the same resolution. Keep the active mirror's
      // choices together, and preserve its audio groups when selecting a fixed resolution.
      var master = qualities.find(function (item) { return item === source || (item.qualities || []).indexOf(source && source.url) >= 0; });
      if (master && master.qualities) qualities = [master].concat(qualities.filter(function (item) { return master.qualities.indexOf(item.url) >= 0; }));
      var subtitles = stream.subtitles || [];
      var items = [
        { label: 'Server', value: ((servers.find(function (s) { return s.id === serverId; }) || {}).name || 'Automatic'), run: function () {
          pick('Server', servers.map(function (s) { return { id: s.id, label: s.name }; }), serverId, function (id) {
            if (id === serverId) return;
            var local = variants.find(function (item) { return item.server === id; });
            if (local) switchSource(local); else resolve(id);
          });
        } },
        { label: 'Quality', value: source ? source.quality : 'Automatic', run: function () {
          pick('Quality', qualities.map(function (item, i) { return { id: i, label: item.quality }; }),
            qualities.indexOf(source), function (id) { if (qualities[id] !== source) switchSource(qualities[id]); });
        } },
        { label: 'Audio', value: audioInfo().label, run: function () {
          var audio = audioInfo();
          pick('Audio', audio.choices, audio.selected, function (id) {
            var option = audio.choices.find(function (item) { return item.id === id; });
            if (!option || id === audio.selected || loading || resolving || closed) return;
            audioChosen = true;
            if (option.rendition) {
              audioPreference = id;
              switchSource(source);
            } else {
              audioPreference = '';
              audio.tracks.forEach(function (track) { track.enabled = track === option.track; });
            }
          });
        } },
        { label: 'Subtitles', value: (subtitles.find(function (item) { return item.id === captionId; }) || {}).label || 'Off', run: function () {
          pick('Subtitles', [{ id: '', label: 'Off' }].concat(subtitles), captionId, function (id) {
            captionChosen = true; caption(id);
          });
        } },
        { label: 'Subtitle size', value: captionSize + '%', run: function () {
          pick('Subtitle size', [50, 75, 100, 125, 150].map(function (n) { return { id: n, label: n + '%' }; }),
            captionSize, function (n) { captionSize = n; captions.size(n); });
        } },
        { label: 'Playback speed', value: speed + '×', run: function () {
          pick('Playback speed', [0.5, 0.75, 1, 1.25, 1.5, 2].map(function (n) { return { id: n, label: n + '×' }; }),
            speed, function (n) { try { video.playbackRate = n; speed = n; } catch (_) { status.textContent = 'The TV rejected this speed.'; } });
        } },
        { label: 'Screen fit', value: fit, run: function () {
          fit = fit === 'Fit' ? 'Fill' : 'Fit'; video.style.objectFit = fit === 'Fill' ? 'cover' : 'contain';
        } },
        { label: 'Sound', value: video.muted ? 'Muted' : 'On', run: function () { video.muted = !video.muted; } }
      ];
      if (nextEpisode) items.push({ label: 'Play next episode automatically', value: autoNext ? 'On' : 'Off', run: function () { autoNext = !autoNext; } });
      // Watch this title on watched.cx in the TV's browser (2.5.2): the same trip as "Play on watched.cx" when no server
      // has it. The player pauses while the browser is in front; Home comes back here (main.js backFromSite).
      if (A.openSite) items.push({ label: 'Watch on watched.cx', value: 'Opens the TV’s browser', run: function () {
        video.pause(); onSite();
      } });
      menu('Playback settings', items);
    }
    function switchSource(candidate) {
      if (!candidate || loading || resolving || closed) return;
      previous = { source: source, stream: stream, at: video.currentTime, paused: video.paused };
      attempted.clear();
      fallback = [];
      openSource(candidate, previous.at, previous.paused);
    }
    function advance() { A.popLayer(layer); if (nextEpisode) nextEpisode(); }
    function visibility() {
      if (document.hidden) { video.pause(); return; }
      if (!siteOpened || closed) return;
      siteOpened = false;
      if (failed && !resolving) { status.textContent = 'Back from watched.cx: trying Aurora’s servers again…'; resolve(); }
    }
    video.setAttribute('playsinline', ''); video.preload = 'metadata';
    video.onerror = function () {
      if (!loading) seekTo = lastPosition;
      nextSource();
    };
    video.onwaiting = video.onstalled = waitForPlayback;
    video.onloadedmetadata = function () {
      if (seekTo > 0) { try { video.currentTime = Math.min(seekTo, video.duration); } catch (_) {} }
      try { video.playbackRate = speed; } catch (_) {}
      var tracks = Array.prototype.slice.call(video.audioTracks || []);
      if (!audioChosen && !activeRendition && tracks.length > 1) {
        var english = tracks.find(function (track) { return audioKey(track.language, '') === 'en' || /^english\b/i.test(track.label || ''); });
        if (english && !english.enabled) tracks.forEach(function (track) { track.enabled = track === english; });
        if (english) box.dataset.audio = english.language || 'en';
      }
      paint();
    };
    // Resume positions for the catalog's Continue watching row and episode progress bars.
    function saveProgress(force) {
      // Clips under a minute (trailers) keep no position; emulator checks lower this with short fixture videos.
      if (!context.item || !usableTime(video.duration) || video.duration < (A.watchedMinimumProgress || 60) || loading || failed) return;
      var now = Date.now(), position = pendingPosition === null ? video.currentTime : pendingPosition;
      if (!force && now - lastSaved < 10000) return;
      lastSaved = now;
      if (position >= video.duration * 0.95) {
        if (!finished) { finished = true; library.record(context.item, target, position, video.duration, context.episodeTitle);
          library.finish(context.item, target, context.next); }
        return;
      }
      finished = false;
      if (position >= 5) library.record(context.item, target, position, video.duration, context.episodeTitle);
    }
    video.oncanplay = function () {
      if (loading) failedOpens[serverOf(source)] = 0;
      clearTimeout(startTimer); loading = false; previous = null; status.textContent = ''; paint();
    };
    video.onplaying = function () {
      clearBuffer();
      if (document.hidden) video.pause();
      else { if (!loading) status.textContent = ''; reveal(); }
    };
    video.onpause = function () { clearBuffer(); reveal(); saveProgress(true); };
    video.onseeked = function () {
      if (pendingPosition === null || Math.abs(video.currentTime - pendingPosition) < 1.5) clearSeek();
      else if (seekAttempts < 3) {
        clearTimeout(seekTimer);
        seekTimer = setTimeout(commitSeek, 100);
      }
      paint();
    };
    video.ontimeupdate = function () {
      var now = Date.now();
      if (!video.seeking && !loading) lastPosition = video.currentTime;
      if (now - lastPaint >= 250 && !bar.classList.contains('hide')) { lastPaint = now; paint(); }
      if (A.reportActivity && !video.paused && !document.hidden && now - lastActivity > 5000) {
        lastActivity = now; A.reportActivity();
      }
      if (!video.paused && !video.seeking) saveProgress(false);
    };
    video.onended = function () {
      saveProgress(true);
      if (autoNext && nextEpisode) advance(); else reveal();
    };
    box.addEventListener('pointermove', function () {
      if (A.topLayer() !== layer || Date.now() - lastPointer < 160) return;
      lastPointer = Date.now(); reveal(true);
    });
    bar.appendChild(el('div', 'pTitle', title)); bar.appendChild(timeline); bar.appendChild(times); bar.appendChild(status);
    timeline.run = togglePlayback;
    timeline.onpointerdown = function (e) {
      if (e.button !== 0 || scrubPointer !== null || Number(timeline.max) <= Number(timeline.min)) return;
      scrubBounds = timeline.getBoundingClientRect();
      if (!scrubBounds.width) return;
      // webOS range controls can ignore a drag's final position. Commit the pointer position on release.
      e.preventDefault();
      scrubPointer = e.pointerId;
      A.setFocus(timeline);
      clearTimeout(timer);
      try { if (timeline.setPointerCapture) timeline.setPointerCapture(e.pointerId); } catch (_) {}
      updateScrub(e);
    };
    timeline.oninput = function () {
      paintPosition(Number(timeline.value), Number(timeline.min), Number(timeline.max), !usableTime(video.duration));
    };
    timeline.onchange = function () {
      if (scrubPointer === null) seekPosition(Number(timeline.value));
    };
    window.addEventListener('pointermove', updateScrub);
    window.addEventListener('pointerup', endScrub);
    window.addEventListener('pointercancel', endScrub);
    var rewind = button('btn pNeedsSource', '−10 s', function () { seek(-10); });
    rewind.setAttribute('aria-label', 'Rewind 10 seconds');
    actions.appendChild(rewind);
    actions.appendChild(toggle);
    var fastForward = button('btn pNeedsSource', '+10 s', function () { seek(10); });
    fastForward.setAttribute('aria-label', 'Fast-forward 10 seconds');
    actions.appendChild(fastForward);
    if (nextEpisode) actions.appendChild(button('btn', 'Next episode', advance));
    actions.appendChild(button('btn pNeedsSource', 'Restart', function () { seekPosition(0); }));
    var siteButton = button('btn pSite', 'Play on watched.cx', onSite);
    siteButton.hidden = true;
    actions.insertBefore(siteButton, actions.firstChild);
    var siteNote = el('div', 'pSiteNote', 'watched.cx may first ask you to confirm you are human. Do that on the page; ' +
      'Aurora does not answer it for you. Press Home there to come back here, and Aurora tries its servers again.');
    siteNote.hidden = true;
    bar.insertBefore(siteNote, status.nextSibling);
    actions.appendChild(gear);
    actions.appendChild(button('btn', 'Back', function () { A.popLayer(layer); }));
    bar.appendChild(actions); box.appendChild(bar);
    var layer = A.pushLayer({ el: box, first: '.wScrub', onMedia: function (key, e) {
      if (key === 404) {
        if (!e.repeat) {
          if (bar.classList.contains('hide')) reveal(true);
          else { controlsHiddenByGreen = true; hideControls(); }
        }
      } else if (key === 415) { start(); reveal(true); }
      else if (key === 19) { video.pause(); reveal(true); }
      else if (key === 412 || key === 417) seek(key === 412 ? -10 : 10);
      else if (key === 413) A.popLayer(layer); else return false;
      return true;
    }, onKey: function (dir) {
      var hidden = bar.classList.contains('hide');
      reveal(true);
      if (hidden) A.setFocus(timeline);
      if ((dir === 'left' || dir === 'right') && (hidden || A.S.focus === timeline)) {
        seek(dir === 'left' ? -10 : 10); return true;
      }
      if (dir === 'down' && A.S.focus === timeline) { A.setFocus(toggle); return true; }
      if (actions.contains(A.S.focus)) {
        if (dir === 'up' && !box.classList.contains('pNoSource')) A.setFocus(timeline);
        else if (dir === 'left' || dir === 'right') {
          var next = dir === 'left' ? A.S.focus.previousElementSibling : A.S.focus.nextElementSibling;
          var skip = function (node) { return node.hidden || (box.classList.contains('pNoSource') && node.classList.contains('pNeedsSource')); };
          while (next && skip(next)) next = dir === 'left' ? next.previousElementSibling : next.nextElementSibling;
          if (next) A.setFocus(next);
        }
        return true;
      }
      return false;
    }, onClose: function () {
      saveProgress(true);
      closed = true; clearTimeout(timer); clearTimeout(startTimer); clearSeek(); clearBuffer(); captions.clear();
      if (catalogLayer) catalogLayer.el.classList.remove('streamCovered');
      if (context.onClose) context.onClose();
      window.removeEventListener('pointermove', updateScrub);
      window.removeEventListener('pointerup', endScrub);
      window.removeEventListener('pointercancel', endScrub);
      document.removeEventListener('visibilitychange', visibility);
      video.onerror = video.onended = video.onpause = video.onplaying = video.ontimeupdate = video.oncanplay =
        video.onloadedmetadata = video.onseeked = video.onwaiting = video.onstalled = null;
      video.pause(); video.removeAttribute('src'); video.load();
    } });
    document.addEventListener('visibilitychange', visibility);
    resolve();
  }

  A.watchedPlay = play;
})();
