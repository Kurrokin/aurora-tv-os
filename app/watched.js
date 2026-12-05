/* Watched's catalog and player inside the TV tab. */
(function () {
  'use strict';
  var A = window.Aurora, el = A.el, button = A.button;

  A.hooks.streamingTheme = function (settings) {
    var theme = settings && settings.streamingTheme;
    var base = settings && (settings.overallTheme === 'mylook' ? settings.mylookBase : settings.overallTheme);
    if (['aurora', 'glass', 'cinema'].indexOf(theme) < 0)
      theme = base === 'glass' ? 'glass' : 'aurora';
    document.body.dataset.streamingTheme = theme;
  };
  A.hooks.streamingTheme(A.cfg);

  function streamNavigation(wrap) {
    var motion = A.streamMotion(wrap);
    var rows = [], positions = new Map(), preferredColumn = null, verticalFocus = null;
    function setRows(groups) {
      positions.clear(); preferredColumn = null; verticalFocus = null;
      rows = groups.filter(function (group) { return group.nodes.length; });
      rows.forEach(function (group, row) {
        group.nodes.forEach(function (node, col) { positions.set(node, { row: row, col: col }); });
      });
    }
    function centerX(node) {
      var rect = node.getBoundingClientRect();
      return (rect.left + rect.right) / 2;
    }
    function atX(group, x) {
      var tiles = group.tiles && group.tiles.length ? group.tiles : group.nodes;
      if (tiles.length === 1) return tiles[0];
      var first = centerX(tiles[0]), step = centerX(tiles[1]) - first;
      return tiles[Math.max(0, Math.min(tiles.length - 1, step ? Math.round((x - first) / step) : 0))];
    }
    function wheelAnchor(surface, current) {
      var bounds = surface.getBoundingClientRect(), pos = current && current.getBoundingClientRect();
      if (current && surface.contains(current) && pos.left < bounds.right && pos.right > bounds.left &&
        pos.top < bounds.bottom && pos.bottom > bounds.top) return null;
      var x = (bounds.left + bounds.right) / 2;
      if (surface !== wrap) {
        var rail = rows.find(function (group) { return group.rail === surface; });
        return rail && atX(rail, x);
      }
      var center = (bounds.top + bounds.bottom) / 2, closest, distance = Infinity;
      rows.forEach(function (group) {
        if (!wrap.contains(group.nodes[0])) return;
        var rect = group.nodes[0].getBoundingClientRect();
        if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) return;
        var gap = Math.abs((rect.top + rect.bottom) / 2 - center);
        if (gap < distance) { distance = gap; closest = group; }
      });
      return closest && atX(closest, x);
    }
    return {
      setRows: setRows,
      onFocus: motion.focus,
      onClose: motion.stop,
      onKey: function (direction) {
        var current = A.S.focus, wheel = motion.wheelSurface();
        if (wheel) {
          preferredColumn = null; verticalFocus = null;
          var anchor = wheelAnchor(wheel, current);
          if (anchor) { A.setFocus(anchor); return true; }
        }
        var pos = positions.get(current);
        if (!pos) { if (rows.length) A.setFocus(rows[0].nodes[0]); return true; }
        var horizontal = direction === 'left' || direction === 'right';
        var step = direction === 'left' || direction === 'up' ? -1 : 1;
        var group = rows[pos.row], target;
        if (horizontal) {
          preferredColumn = null; verticalFocus = null;
          target = group.nodes[pos.col + step];
        } else {
          var next = rows[pos.row + step];
          if (next) {
            if (group.header) target = next.nodes[0];
            else if (group.rail && next.rail) target = atX(next, centerX(current));
            else {
              if (current !== verticalFocus || preferredColumn === null || next.rail || group.rail) preferredColumn = pos.col;
              target = next.nodes[Math.min(preferredColumn, (next.tiles || next.nodes).length - 1)];
            }
            verticalFocus = target;
          }
        }
        if (target) A.setFocus(target);
        return true;
      }
    };
  }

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
  function page(title, load, draw, home) {
    var box = el('div', 'full watchedPage streamSurface' + (home ? ' streamHome' : ''));
    var bar = el('header', 'watchedHeading'), wrap = el('div', 'gridWrap streamViewport');
    var list = el('div', 'rows streamRows'), layer, section = 'home', revision = 0;
    var brand = el('div', 'streamBrand'), mark = el('span', 'streamMark');
    mark.setAttribute('aria-hidden', 'true');
    brand.appendChild(mark);
    brand.appendChild(el('h2', '', title));
    bar.appendChild(brand);
    var controls = el('nav', 'streamHeaderActions');
    controls.setAttribute('aria-label', 'Streaming navigation');
    if (home) [['home', 'Home'], ['tv', 'TV'], ['movie', 'Movies'], ['anime', 'Anime']].forEach(function (tab) {
      var node = button('btn streamCategory', tab[1], function () {
        if (section === tab[0]) return;
        section = tab[0]; refresh(false);
      });
      node.dataset.category = tab[0];
      if (node.tagName !== 'BUTTON') node.setAttribute('role', 'button');
      controls.appendChild(node);
    });
    if (home) controls.appendChild(button('btn streamSearchButton', 'Search', function () {
      A.askText('Search Aurora Streaming', '', function (query) {
        page('Results for “' + query + '”', function () { return api('search', { query: query }); }, posters);
      }, 100);
      var search = A.topLayer();
      if (search && search !== layer) search.el.classList.add('streamSurface', 'streamSearch');
    }));
    controls.appendChild(button('btn', 'Back', function () { A.popLayer(layer); }));
    bar.appendChild(controls);
    box.appendChild(bar); wrap.appendChild(list); box.appendChild(wrap);
    var nav = streamNavigation(wrap), header = { nodes: Array.prototype.slice.call(controls.children), header: true };
    function mapContent() {
      var groups = [header];
      if (home && list.classList.contains('watchedShelves')) {
        var featured = list.querySelector('.watchedFeature');
        if (featured) groups.push({ nodes: Array.prototype.slice.call(featured.querySelectorAll('.f')) });
        Array.prototype.forEach.call(list.querySelectorAll('.watchedShelf'), function (shelf) {
          var rail = shelf.querySelector('.watchedRail');
          var tiles = Array.prototype.slice.call(rail.children);
          groups.push({ rail: rail, tiles: tiles, nodes: tiles.concat(shelf.querySelector('.watchedShelfHeading .f')) });
        });
      } else {
        var nodes = Array.prototype.slice.call(list.querySelectorAll('.f'));
        var columns = list.classList.contains('streamResults') ?
          Number(getComputedStyle(list).getPropertyValue('--stream-columns')) || 1 : 1;
        for (var i = 0; i < nodes.length; i += columns) groups.push({ nodes: nodes.slice(i, i + columns) });
      }
      nav.setRows(groups);
    }
    layer = A.pushLayer({ el: box, onKey: nav.onKey, onFocus: nav.onFocus, onClose: nav.onClose });
    function refresh(moveFocus) {
      var current = ++revision, active = section, selected = controls.querySelector('[data-category="' + active + '"]');
      Array.prototype.forEach.call(controls.querySelectorAll('.streamCategory'), function (item) {
        item.setAttribute('aria-current', item === selected ? 'page' : 'false');
      });
      list.className = 'rows streamRows';
      list.textContent = 'Loading…';
      wrap.scrollTop = 0;
      nav.setRows([header]);
      if (A.topLayer() === layer && (moveFocus || list.contains(A.S.focus))) A.setFocus(selected || bar.querySelector('.f'));
      var get = home && active !== 'home' ? function () { return api('category', { category: active }); } : load;
      Promise.resolve().then(get).then(function (result) {
        if (!box.isConnected || revision !== current) return;
        list.textContent = '';
        (home && active !== 'home' ? posters : draw)(list, result);
        mapContent();
        if (!list.children.length) list.textContent = 'No results.';
        if (moveFocus && A.topLayer() === layer && A.S.focus === bar.querySelector('.f') && list.querySelector('.f')) {
          A.setFocus(list.querySelector('.f'));
        }
      }).catch(function (err) {
        if (!box.isConnected || revision !== current) return;
        list.className = 'rows streamRows streamFailure';
        list.textContent = errorText(err);
        var retry = button('btn', 'Try again', function () { refresh(true); });
        list.appendChild(retry);
        mapContent();
        if (A.topLayer() === layer) A.setFocus(retry);
      });
    }
    refresh(true);
  }

  function openTitle(item) {
    if (item.type === 'tv') seasons(item);
    else play(item.title, { type: 'movie', id: item.id });
  }
  function poster(item) {
    var card = button('poster streamPoster', undefined, function () { openTitle(item); });
    var pic = el('div', 'pPic');
    function noArt() { pic.appendChild(el('span', 'streamLetter', item.title.charAt(0))); }
    if (item.poster) {
      var image = el('img'); image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
      image.onerror = function () { image.remove(); noArt(); };
      image.src = item.poster;
      pic.appendChild(image);
    } else noArt();
    card.appendChild(pic); card.appendChild(el('div', 'pName', item.title));
    card.appendChild(el('div', 'pSub', titleMeta(item)));
    return card;
  }
  function titleMeta(item) { return [item.anime ? 'Anime' : item.type === 'tv' ? 'Series' : 'Movie', item.year].filter(Boolean).join(' · '); }
  function posters(list, data) {
    list.className = 'grid posters streamResults';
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

  function feature(items) {
    var frame = el('section', 'watchedFeature'), index = 0;
    var banner = el('img', 'streamHeroArt');
    banner.alt = ''; banner.decoding = 'async';
    var text = el('div', 'watchedFeatureText'), meta = el('div', 'streamHeroMeta');
    var name = el('h3'), description = el('p'), actions = el('div', 'streamHeroActions');
    var launch = button('btn streamPrimary', 'Play', function () { openTitle(items[index]); });
    text.appendChild(meta); text.appendChild(name); text.appendChild(description); text.appendChild(actions);
    actions.appendChild(launch);
    frame.appendChild(banner); frame.appendChild(text);
    function show(step) {
      index = (index + step + items.length) % items.length;
      var item = items[index], art = item.backdrop || item.poster;
      banner.hidden = !art;
      if (art) banner.src = art;
      else banner.removeAttribute('src');
      name.textContent = item.title; meta.textContent = titleMeta(item);
      description.textContent = item.overview || ''; description.hidden = !item.overview;
      launch.textContent = item.type === 'tv' ? 'View episodes' : 'Play';
      if (counter) counter.textContent = (index + 1) + ' / ' + items.length;
    }
    var counter;
    if (items.length > 1) {
      var pager = el('div', 'streamHeroPager');
      var previous = button('btn', '‹', function () { show(-1); });
      var next = button('btn', '›', function () { show(1); });
      previous.setAttribute('aria-label', 'Previous featured title');
      next.setAttribute('aria-label', 'Next featured title');
      counter = el('span', 'streamHeroCounter');
      counter.setAttribute('aria-live', 'polite');
      pager.appendChild(previous); pager.appendChild(counter); pager.appendChild(next);
      frame.appendChild(pager);
    }
    show(0);
    return frame;
  }

  A.hooks.watched = function () {
    page('Aurora Streaming', function () { return api('home'); }, function (list, home) {
      list.className = 'watchedShelves';
      if (home.hero && home.hero.length) list.appendChild(feature(home.hero.slice(0, 4)));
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
    var speed = 1, fit = 'Fit', captionId = '', captionSize = 100, autoNext = false;
    var audioPreference = '', activeRendition = null, triedServers = new Set();
    box.appendChild(video);
    var captions = window.auroraCaptions(video, box);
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
      status.textContent = message; reveal(true);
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
      lastPosition = position;
      status.textContent = 'Opening stream…'; reveal();
      activeRendition = (source.audioRenditions || []).find(function (item) {
        return item.url && audioKey(item.language, item.label) === audioPreference;
      });
      usingSeekUrl = !direct && !activeRendition && !!(source.hlsUrl || source.seekUrl);
      video.src = activeRendition ? activeRendition.url : usingSeekUrl ? source.hlsUrl || source.seekUrl : source.url;
      if (autoplay) start(); else video.load();
      startTimer = setTimeout(nextSource, 20000);
    }
    function nextSource() {
      clearTimeout(startTimer); clearBuffer();
      if (closed || failed || resolving) return;
      if (loading && activeRendition) {
        audioPreference = '';
        return openSource(source, seekTo, !autoplay);
      }
      if (loading && usingSeekUrl) return openSource(source, seekTo, !autoplay, true);
      fallback = fallback.filter(function (item) { return !attempted.has(item.url); });
      if (fallback.length) return openSource(fallback.shift(), seekTo, !autoplay);
      if (previous) {
        var restore = previous; previous = null; stream = restore.stream; variants = stream.variants;
        return openSource(restore.source, restore.at, restore.paused);
      }
      var alternate = (stream.servers || []).find(function (item) { return item.online && !triedServers.has(item.id); });
      if (alternate) return resolve(alternate.id, true);
      unavailable('The player could not open this stream.');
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
      resolving = true; failed = false;
      status.textContent = server ? 'Checking server…' : 'Finding stream…'; reveal();
      api('play', Object.assign({}, target, server ? { server: server } : {})).then(function (result) {
        if (closed) return;
        var options = result.variants || (result.sources || []).map(function (url) { return { url: url, quality: 'Original' }; });
        if (server) options = options.filter(function (item) { return (item.server || result.server) === server; });
        if (!options.length) {
          if (recovering) return true;
          if (!source) { stream = result; return unavailable('Watched has no playable source for this title right now.'); }
          status.textContent = 'This server did not return a stream for this title.'; reveal();
          return;
        }
        var at = recovering ? seekTo : source && !wasFailed ? video.currentTime : 0;
        var paused = recovering ? !autoplay : source && !wasFailed && video.paused;
        var nextServer = options[0].server || result.server;
        if (nextServer) triedServers.add(nextServer);
        if (source && !recovering && !wasFailed) previous = { source: source, stream: stream, at: at, paused: paused };
        if (source && (source.server || stream.server) !== nextServer) caption('');
        stream = result;
        stream.variants = variants = options;
        var initial = variants.slice().sort(function (a, b) {
          return (b.audioRenditions || []).length - (a.audioRenditions || []).length ||
            Number(/^(auto|adaptive)$/i.test(b.quality)) - Number(/^(auto|adaptive)$/i.test(a.quality));
        })[0];
        attempted.clear();
        fallback = variants.filter(function (item) { return item.url !== initial.url; });
        openSource(initial, at, paused);
      }).catch(function (err) {
        if (closed) return;
        if (recovering) return true;
        if (!source) unavailable(errorText(err)); else { status.textContent = errorText(err); reveal(); }
      }).then(function (retry) { resolving = false; if (retry) nextSource(); });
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
      attempted.clear();
      fallback = [];
      openSource(candidate, previous.at, previous.paused);
    }
    function advance() { A.popLayer(layer); if (nextEpisode) nextEpisode(); }
    function visibility() { if (document.hidden) video.pause(); }
    video.setAttribute('playsinline', ''); video.preload = 'metadata';
    video.onerror = function () {
      if (!loading) seekTo = lastPosition;
      nextSource();
    };
    video.onwaiting = video.onstalled = waitForPlayback;
    video.onloadedmetadata = function () {
      if (seekTo > 0) { try { video.currentTime = Math.min(seekTo, video.duration); } catch (_) {} }
      try { video.playbackRate = speed; } catch (_) {}
      paint();
    };
    video.oncanplay = function () {
      clearTimeout(startTimer); loading = false; previous = null; status.textContent = ''; paint();
    };
    video.onplaying = function () {
      clearBuffer();
      if (document.hidden) video.pause();
      else { if (!loading) status.textContent = ''; reveal(); }
    };
    video.onpause = function () { clearBuffer(); reveal(); };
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
    };
    video.onended = function () { if (autoNext && nextEpisode) advance(); else reveal(); };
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
    var rewind = button('btn', '−10 s', function () { seek(-10); });
    rewind.setAttribute('aria-label', 'Rewind 10 seconds');
    actions.appendChild(rewind);
    actions.appendChild(toggle);
    var fastForward = button('btn', '+10 s', function () { seek(10); });
    fastForward.setAttribute('aria-label', 'Fast-forward 10 seconds');
    actions.appendChild(fastForward);
    if (nextEpisode) actions.appendChild(button('btn', 'Next episode', advance));
    actions.appendChild(button('btn', 'Restart', function () { seekPosition(0); }));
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
        if (dir === 'up') A.setFocus(timeline);
        else if (dir === 'left' || dir === 'right') {
          var next = dir === 'left' ? A.S.focus.previousElementSibling : A.S.focus.nextElementSibling;
          if (next) A.setFocus(next);
        }
        return true;
      }
      return false;
    }, onClose: function () {
      closed = true; clearTimeout(timer); clearTimeout(startTimer); clearSeek(); clearBuffer(); captions.clear();
      if (catalogLayer) catalogLayer.el.classList.remove('streamCovered');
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


})();
