/* Watched's catalog and player inside the TV tab. */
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

  // Each catalog page is a launcher layer. BACK restores its caller and the selected item.
  function page(title, load, draw, search) {
    var box = el('div', 'full watchedPage'), bar = el('div', 'watchedHeading');
    var wrap = el('div', 'gridWrap'), list = el('div', 'rows'), layer;
    bar.appendChild(el('h2', '', title));
    if (search) bar.appendChild(button('btn', 'Search', function () {
      A.askText('Search Watched', '', function (query) {
        page('Results for “' + query + '”', function () { return api('search', { query: query }); }, posters);
      }, 100);
    }));
    bar.appendChild(button('btn', 'Back', function () { A.popLayer(layer); }));
    box.appendChild(bar); wrap.appendChild(list); box.appendChild(wrap);
    layer = A.pushLayer({ el: box, onKey: function (dir) {
      var focus = A.S.focus, rail = focus && focus.closest('.watchedRail');
      if (!rail || (dir !== 'left' && dir !== 'right')) return false;
      var next = dir === 'left' ? focus.previousElementSibling : focus.nextElementSibling;
      if (next) A.setFocus(next);
      return true;
    } });
    function refresh() {
      list.textContent = 'Loading…';
      if (A.topLayer() === layer) A.setFocus(bar.querySelector('.f'));
      Promise.resolve().then(load).then(function (result) {
        if (!box.isConnected) return;
        list.textContent = '';
        draw(list, result);
        if (!list.children.length) list.textContent = 'No results.';
        if (A.topLayer() === layer && A.S.focus === bar.querySelector('.f') && list.querySelector('.f')) {
          A.setFocus(list.querySelector('.f'));
        }
      }).catch(function (err) {
        if (!box.isConnected) return;
        list.className = 'rows';
        list.textContent = errorText(err);
        var retry = button('btn', 'Try again', refresh);
        list.appendChild(retry);
        if (A.topLayer() === layer) A.setFocus(retry);
      });
    }
    refresh();
  }

  function openTitle(item) {
    if (item.type === 'tv') seasons(item);
    else play(item.title, { type: 'movie', id: item.id });
  }
  function poster(item) {
      var card = button('poster', undefined, function () { openTitle(item); });
      var pic = el('div', 'pPic');
      if (item.poster) {
        var image = el('img'); image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.src = item.poster;
        pic.appendChild(image);
      }
      card.appendChild(pic); card.appendChild(el('div', 'pName', item.title));
      card.appendChild(el('div', 'pSub', [item.type === 'tv' ? 'Series' : 'Movie', item.year].filter(Boolean).join(' · ')));
      return card;
  }
  function posters(list, data) {
    list.className = 'grid posters';
    data.items.forEach(function (item) { list.appendChild(poster(item)); });
  }
  function seasons(item) {
    page(item.title, function () { return api('seasons', { id: item.id }); }, function (list, result) {
      result.seasons.forEach(function (s) {
        list.appendChild(button('row', s.name || 'Season ' + s.number, function () { episodes(item, s.number, 1); }));
      });
    });
  }
  function episodes(item, season, number) {
    page(item.title + ' · Season ' + season, function () {
      return api('episodes', { id: item.id, season: season, page: number });
    }, function (list, result) {
      function startEpisode(ep, index) {
        var name = ep.number + '. ' + ep.title;
        var next = result.episodes[index + 1];
        play(item.title + ' · ' + name, { type: 'tv', id: item.id, season: season, episode: ep.number },
          next ? function () { startEpisode(next, index + 1); } : null);
      }
      result.episodes.forEach(function (ep, index) {
        list.appendChild(button('row', ep.number + '. ' + ep.title, function () { startEpisode(ep, index); }));
      });
      if (result.more) list.appendChild(button('row', 'More episodes', function () { episodes(item, season, number + 1); }));
    });
  }
  A.hooks.watched = function () {
    page('Watched', function () { return api('home'); }, function (list, home) {
      list.className = 'watchedShelves';
      var hero = home.hero && home.hero[0];
      if (hero) {
        var feature = el('section', 'watchedFeature');
        if (hero.backdrop) {
          var banner = el('img'); banner.src = hero.backdrop; banner.alt = ''; banner.decoding = 'async';
          feature.appendChild(banner);
        }
        var text = el('div', 'watchedFeatureText');
        text.appendChild(el('h3', '', hero.title));
        if (hero.overview) text.appendChild(el('p', '', hero.overview));
        text.appendChild(button('btn', hero.type === 'tv' ? 'View episodes' : 'Play', function () { openTitle(hero); }));
        feature.appendChild(text); list.appendChild(feature);
      }
      home.rails.forEach(function (rail) {
        var section = el('section', 'watchedShelf'), tiles = el('div', 'watchedRail');
        var heading = el('div', 'watchedShelfHeading');
        heading.appendChild(el('h3', '', rail.title));
        heading.appendChild(button('btn', 'View all', function () { page(rail.title, function () { return rail; }, posters); }));
        rail.items.slice(0, 12).forEach(function (item) { tiles.appendChild(poster(item)); });
        section.appendChild(heading); section.appendChild(tiles); list.appendChild(section);
      });
    }, true);
  };

  function play(title, target, nextEpisode) {
    var box = el('div', 'full plexPlayer watchedPlayer'), video = el('video'), bar = el('div', 'pBar');
    var status = el('div', 'pState'), actions = el('div', 'pActions'), times = el('div', 'pTimes');
    var timeline = el('input', 'wScrub f');
    timeline.type = 'range'; timeline.min = 0; timeline.max = 0; timeline.step = 1;
    timeline.setAttribute('aria-label', 'Playback position');
    var source, stream = {}, variants = [], loading = false, resolving = false, failed = false, closed = false;
    var timer, startTimer, seekTimer, pendingPosition = null, lastActivity = 0;
    var fallback = [], previous, seekTo = 0, autoplay = true, captionRequest = 0;
    var speed = 1, fit = 'Fit', captionId = '', captionSize = 100, autoNext = false;
    box.appendChild(video);
    var captions = window.auroraCaptions(video, box);
    var toggle = button('btn', 'Play', togglePlayback);
    var gear = button('btn wGear', '⚙ Settings', settings);

    function togglePlayback() {
      if (failed) return resolve();
      if (loading || !video.currentSrc) return;
      if (video.paused) start(); else video.pause();
      reveal();
    }
    function clock(seconds) {
      var sec = Math.max(0, Math.floor(seconds || 0));
      var hour = Math.floor(sec / 3600), min = Math.floor(sec % 3600 / 60), rest = sec % 60;
      return (hour ? hour + ':' + String(min).padStart(2, '0') : min) + ':' + String(rest).padStart(2, '0');
    }
    function paint() {
      var ranges = video.seekable, live = !isFinite(video.duration);
      var position = pendingPosition === null ? video.currentTime : pendingPosition;
      var start = live && ranges.length ? ranges.start(0) : 0;
      var end = live ? (ranges.length ? ranges.end(ranges.length - 1) : 0) : video.duration;
      timeline.min = Math.floor(start); timeline.max = Math.ceil(end);
      timeline.value = Math.max(start, Math.min(end, Math.floor(position || 0)));
      times.textContent = clock(position) + ' / ' + (live && end ? 'Live' : clock(end));
      toggle.textContent = failed ? 'Retry' : video.paused ? 'Play' : 'Pause';
    }
    function reveal() {
      clearTimeout(timer);
      bar.classList.remove('hide'); box.classList.add('controlsVisible');
      paint();
      if (!video.paused && !failed && A.topLayer() === layer) timer = setTimeout(function () {
        if (A.topLayer() !== layer) return;
        bar.classList.add('hide'); box.classList.remove('controlsVisible');
        A.setFocus(timeline);
      }, 4500);
    }
    function clearSeek() {
      clearTimeout(seekTimer);
      pendingPosition = null;
    }
    function seekPosition(position) {
      if (video.readyState && isFinite(position)) {
        var ranges = video.seekable;
        if (ranges.length && ranges.end(ranges.length - 1) > ranges.start(0)) {
          var closest = NaN;
          for (var i = 0; i < ranges.length; i++) {
            var clamped = Math.max(ranges.start(i), Math.min(ranges.end(i), position));
            if (!isFinite(closest) || Math.abs(clamped - position) < Math.abs(closest - position)) closest = clamped;
          }
          position = closest;
        } else if (isFinite(video.duration) && video.duration > 0) {
          position = Math.max(0, Math.min(video.duration, position));
        } else {
          reveal(); return;
        }
        try {
          clearSeek(); pendingPosition = position;
          video.currentTime = position;
          seekTimer = setTimeout(function () { clearSeek(); paint(); }, 2000);
        } catch (_) { clearSeek(); }
      }
      reveal();
    }
    function seek(seconds) {
      seekPosition((pendingPosition === null ? video.currentTime : pendingPosition) + seconds);
    }
    function unavailable(message) {
      clearTimeout(startTimer);
      failed = true; loading = false;
      video.pause(); video.removeAttribute('src'); video.load();
      status.textContent = message; reveal();
    }
    function start() {
      var promise = video.play();
      if (promise) promise.catch(function (err) {
        if (err.name === 'NotAllowedError' && !closed && !failed) {
          clearTimeout(startTimer); loading = false; status.textContent = 'Press OK to play.'; reveal();
        }
      });
    }
    function openSource(candidate, position, paused) {
      clearTimeout(startTimer); clearSeek();
      source = candidate; seekTo = position; autoplay = !paused; loading = true; failed = false;
      status.textContent = 'Opening stream…'; reveal();
      video.src = source.url;
      if (autoplay) start(); else video.load();
      startTimer = setTimeout(nextSource, 20000);
    }
    function nextSource() {
      clearTimeout(startTimer);
      if (closed || failed) return;
      if (fallback.length) return openSource(fallback.shift(), seekTo, !autoplay);
      if (previous) {
        var restore = previous; previous = null; stream = restore.stream; variants = stream.variants;
        return openSource(restore.source, restore.at, restore.paused);
      }
      unavailable('The player could not open this stream.');
    }
    function resolve(server) {
      if (resolving || loading) return;
      resolving = true; failed = false;
      status.textContent = server ? 'Checking server…' : 'Finding stream…'; reveal();
      api('play', Object.assign({}, target, server ? { server: server } : {})).then(function (result) {
        if (closed) return;
        var options = result.variants || (result.sources || []).map(function (url) { return { url: url, quality: 'Original' }; });
        if (server) options = options.filter(function (item) { return (item.server || result.server) === server; });
        if (!options.length) {
          if (!source) return unavailable('Watched has no playable stream for this title.');
          status.textContent = 'This server did not return a stream for this title.'; reveal();
          return;
        }
        var at = source ? video.currentTime : 0, paused = source && video.paused;
        if (source && !failed) previous = { source: source, stream: stream, at: at, paused: paused };
        stream = result;
        stream.variants = variants = options;
        fallback = variants.slice(1);
        openSource(variants[0], at, paused);
      }).catch(function (err) {
        if (closed) return;
        if (!source) unavailable(errorText(err)); else { status.textContent = errorText(err); reveal(); }
      }).then(function () { resolving = false; });
    }
    function menu(name, rows, selected) {
      var panel = el('div', 'panel pSettings watchedOptions'), wrap = el('div', 'gridWrap pSettingsWrap');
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
      dialog = A.pushLayer({ el: panel, first: '.current', keepBelow: true, onClose: reveal });
    }
    function pick(name, options, selected, apply) {
      menu(name, options.map(function (item) {
        return { id: item.id, label: item.label, value: item.value, run: function () { apply(item.id); } };
      }), selected);
    }
    function caption(id) {
      var request = ++captionRequest;
      if (!id) { captions.clear(); captionId = ''; return; }
      var track = (stream.subtitles || []).find(function (item) { return item.id === id; });
      if (!track) return;
      function fetchText() {
        var ctl = window.AbortController ? new AbortController() : null;
        var deadline = ctl && setTimeout(function () { ctl.abort(); }, 8000);
        return fetch(track.url, { signal: ctl && ctl.signal, credentials: 'omit' }).then(function (res) {
          if (!res.ok || Number(res.headers.get('Content-Length')) > 2 * 1024 * 1024) throw new Error('Caption failed');
          return res.text();
        }).then(function (text) { clearTimeout(deadline); return text; }, function (error) {
          clearTimeout(deadline); throw error;
        });
      }
      fetchText().catch(function () {
        return api('subtitle', Object.assign({}, target, { server: source && source.server, track: id }))
          .then(function (result) { return result.text; });
      }).then(function (text) {
        if (!closed && request === captionRequest) return captions.set(text).then(function () { captionId = id; });
      }).catch(function () { if (!closed && request === captionRequest) { status.textContent = 'Could not load that subtitle.'; reveal(); } });
    }
    function settings() {
      clearTimeout(timer);
      var servers = (stream.servers || []).filter(function (s) { return s.online; });
      var serverId = source && (source.server || stream.server);
      var audios = Array.prototype.slice.call(video.audioTracks || []);
      var enabledAudio = audios.findIndex(function (t) { return t.enabled; });
      var qualities = variants.filter(function (item) { return !serverId || !item.server || item.server === serverId; });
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
        { label: 'Audio', value: audios.length ? 'Track ' + (enabledAudio + 1) : 'Stream default', run: function () {
          pick('Audio', audios.map(function (track, i) {
            return { id: i, label: track.label || ((stream.audio || []).find(function (item) { return item.index === i; }) || {}).label ||
              track.language || 'Track ' + (i + 1) };
          }), enabledAudio, function (id) { audios.forEach(function (track, i) { track.enabled = i === id; }); });
        } },
        { label: 'Subtitles', value: (subtitles.find(function (item) { return item.id === captionId; }) || {}).label || 'Off', run: function () {
          pick('Subtitles', [{ id: '', label: 'Off' }].concat(subtitles), captionId, caption);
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
      menu('Playback settings', items);
    }
    function switchSource(candidate) {
      if (!candidate || loading || resolving || closed) return;
      previous = { source: source, stream: stream, at: video.currentTime, paused: video.paused };
      fallback = [];
      openSource(candidate, previous.at, previous.paused);
    }
    function advance() { A.popLayer(layer); if (nextEpisode) nextEpisode(); }
    function visibility() { if (document.hidden) video.pause(); }
    video.setAttribute('playsinline', ''); video.preload = 'metadata';
    video.onerror = nextSource;
    video.onloadedmetadata = function () {
      if (seekTo > 0) { try { video.currentTime = Math.min(seekTo, video.duration); } catch (_) {} }
      try { video.playbackRate = speed; } catch (_) {}
      paint();
    };
    video.oncanplay = function () {
      clearTimeout(startTimer); loading = false; previous = null; status.textContent = ''; paint();
    };
    video.onplaying = function () { if (document.hidden) video.pause(); else reveal(); };
    video.onpause = reveal;
    video.onseeked = function () {
      if (pendingPosition === null || Math.abs(video.currentTime - pendingPosition) < 1.5) clearSeek();
      paint();
    };
    video.ontimeupdate = function () {
      if (!bar.classList.contains('hide')) paint();
      if (A.reportActivity && !video.paused && !document.hidden && Date.now() - lastActivity > 5000) {
        lastActivity = Date.now(); A.reportActivity();
      }
    };
    video.onended = function () { if (autoNext && nextEpisode) advance(); else reveal(); };
    box.addEventListener('pointermove', function () { if (A.topLayer() === layer) reveal(); });
    bar.appendChild(el('div', 'pTitle', title)); bar.appendChild(timeline); bar.appendChild(times); bar.appendChild(status);
    timeline.run = togglePlayback;
    timeline.oninput = function () { seekPosition(Number(timeline.value)); };
    actions.appendChild(button('btn', '−10 s', function () { seek(-10); }));
    actions.appendChild(toggle);
    actions.appendChild(button('btn', '+10 s', function () { seek(10); }));
    if (nextEpisode) actions.appendChild(button('btn', 'Next episode', advance));
    actions.appendChild(button('btn', 'Restart', function () { seekPosition(0); }));
    actions.appendChild(gear);
    actions.appendChild(button('btn', 'Back', function () { A.popLayer(layer); }));
    bar.appendChild(actions); box.appendChild(bar);
    var layer = A.pushLayer({ el: box, first: '.wScrub', onMedia: function (key) {
      if (key === 415) start(); else if (key === 19) video.pause();
      else if (key === 412 || key === 417) seek(key === 412 ? -10 : 10);
      else if (key === 413) A.popLayer(layer); else return false;
      return true;
    }, onKey: function (dir) {
      var hidden = bar.classList.contains('hide');
      reveal();
      if (hidden) A.setFocus(timeline);
      if ((dir === 'left' || dir === 'right') && (hidden || A.S.focus === timeline)) {
        seek(dir === 'left' ? -10 : 10); return true;
      }
      if (dir === 'down' && A.S.focus === timeline) { A.setFocus(toggle); return true; }
      if (actions.contains(A.S.focus)) {
        if (dir === 'up') A.setFocus(timeline);
        else if (dir === 'left' || dir === 'right') {
          var next = dir === 'left' ? A.S.focus.previousElementSibling : A.S.focus.nextElementSibling;
          if (next) A.setFocus(next);
        }
        return true;
      }
      return false;
    }, onClose: function () {
      closed = true; clearTimeout(timer); clearTimeout(startTimer); clearSeek(); captions.clear();
      document.removeEventListener('visibilitychange', visibility);
      video.onerror = video.onended = video.onpause = video.onplaying = video.ontimeupdate = video.oncanplay =
        video.onloadedmetadata = video.onseeked = null;
      video.pause(); video.removeAttribute('src'); video.load();
    } });
    document.addEventListener('visibilitychange', visibility);
    resolve();
  }


})();
