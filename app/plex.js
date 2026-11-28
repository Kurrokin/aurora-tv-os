/* Aurora Plex tab: link by code, libraries, posters, episodes and playback. Backend: tv/plex.js. */
(function () {
  'use strict';
  var A = window.Aurora;
  if (!A || !A.el) return;
  var el = A.el, button = A.button, S = A.S;
  var $ = function (id) { return document.getElementById(id); };
  var view = $('viewPlex');
  // current: the open library (a section key, or 'ondeck' for Continue); null until the libraries are known
  var P = { status: null, sections: [], current: null, items: [], total: 0, loading: false, linkTimer: 0, loadedAt: 0 };
  var libraryRequest = 0;

  // Plex answers can take a while over Plex's relay (and the first poster lookups): wait up to 25 s, not the usual 8
  function api(path, body) { return A.api('/plex/' + path, body, 25000); }
  function pic(u) { return u && u.charAt(0) === '/' ? A.API + u : (u || ''); }   // posters come from aurorad's cache
  function relayNote() {
    var s = P.status && P.status.server;
    if (!s || !s.relay) return null;
    return el('div', 'plexNote', 'Slow connection: the TV can’t reach “' + s.name + '”' + (s.lan ? ' (' + s.lan + ')' : '') +
      ' on your home network, so it goes through a relay. Posters stay on the TV once loaded.');
  }
  function clear() { view.innerHTML = ''; }
  function message(title, text, buttons) {
    clear();
    var box = el('div', 'plexMsg');
    box.appendChild(el('h2', '', title));
    if (text) box.appendChild(el('p', '', text));
    var row = el('div', 'buttons center');
    (buttons || []).forEach(function (b) { row.appendChild(button('btn' + (b[2] ? ' primary' : ''), b[0], b[1])); });
    box.appendChild(row);
    view.appendChild(box);
    return box;
  }
  function focusInView() { var f = view.querySelector('.f'); if (f && S.view === 'plex' && !A.topLayer()) A.setFocus(f); }

  /* ------------------------------------------------------------ linking */
  function showLink() {
    message('PC', 'Sign in once with a code: no password is typed on the TV.', [['Link my account', startLink, true]]);
  }
  function startLink() {
    api('link', {}).then(function (r) {
      var box = message('Link the PC', '', [['Cancel', function () { clearInterval(P.linkTimer); showLink(); focusInView(); }]]);
      var p = box.querySelector('p') || el('p'); box.insertBefore(p, box.querySelector('.buttons'));
      p.innerHTML = '';
      p.appendChild(document.createTextNode('On your phone or computer, go to '));
      p.appendChild(el('b', '', 'plex.tv/link'));
      p.appendChild(document.createTextNode(' and enter this code:'));
      box.insertBefore(el('div', 'plexCode', r.code), box.querySelector('.buttons'));
      focusInView();
      clearInterval(P.linkTimer);
      P.linkTimer = setInterval(function () {
        api('status').then(function (s) {
          if (s.linked) { clearInterval(P.linkTimer); A.toast('PC linked'); P.status = s; loadSections(); }
          else if (!s.linking) { clearInterval(P.linkTimer); A.toast('The code expired'); showLink(); focusInView(); }
        }).catch(function () {});
      }, 2000);
    }).catch(function () { A.toast('Could not reach plex.tv'); });
  }

  /* ------------------------------------------------------------ library */
  // The libraries (and Continue) in your order and with your names from launcher settings; else the backend's order
  function ordered() {
    var list = P.sections.concat([{ key: 'ondeck', title: 'Continue' }]);
    return A.orderLibs ? A.orderLibs(list) : list;
  }
  function bar() {
    var b = el('div', 'pills plexBar');
    ordered().forEach(function (s) {
      var p = button('pillBtn' + (s.key === P.current ? ' on' : ''), s.title, function () { if (P.current !== s.key) openSection(s.key); });
      p.dataset.section = s.key;
      b.appendChild(p);
    });
    return b;
  }
  function render() {
    clear();
    view.appendChild(bar());
    var wrap = el('div', 'gridWrap plexWrap'), grid = el('div', 'grid posters');
    wrap.appendChild(grid); view.appendChild(wrap);
    if (P.loading && !P.items.length) grid.appendChild(el('div', 'empty', 'Loading…'));
    else if (!P.items.length) grid.appendChild(el('div', 'empty', P.current === 'ondeck' ? 'Nothing to continue. Pick a library above.' : 'This library is empty.'));
    P.items.forEach(function (it, i) { grid.appendChild(poster(it, i)); });
    var note = relayNote(); if (note) view.appendChild(note);
  }
  function poster(it) {
    var t = button('poster', undefined, function () { choose(it); });
    var box = el('div', 'pPic');
    var letter = function () { box.insertBefore(el('span', 'letter', (it.title || '?').charAt(0)), box.firstChild); };
    if (it.poster) {
      var img = new Image(); img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
      img.onerror = function () { img.remove(); letter(); };
      img.src = pic(it.poster); box.appendChild(img);
    } else letter();
    if (it.duration && it.offset && !it.watched) {
      var prog = el('div', 'pProg'), fill = el('div');
      fill.style.transform = 'scaleX(' + Math.min(1, it.offset / it.duration) + ')';
      prog.appendChild(fill); box.appendChild(prog);
    }
    if (it.watched) box.appendChild(el('div', 'pSeen', '✓'));
    else if (it.left) box.appendChild(el('div', 'pLeft', String(it.left)));
    t.appendChild(box);
    // an episode (also a downloaded episode file) shows its show's name and the episode number
    var ep = it.type === 'episode' || (it.show && it.season != null);
    var name = ep ? it.show : it.title;
    var sub = ep ? 'S' + it.season + (it.episode != null ? ' E' + it.episode : '') : (it.year || '');
    t.appendChild(el('div', 'pName', name));
    t.appendChild(el('div', 'pSub', String(sub)));
    // reaching the last row loads the next page
    t.onFocused = function () { if (P.current !== 'ondeck' && P.items.length < P.total && P.items.indexOf(it) > P.items.length - 9) more(); };
    return t;
  }
  function openSection(key) {
    var request = ++libraryRequest;
    P.current = key; P.items = []; P.total = 0; P.loading = true;
    render();
    var focusPill = function () { var p = view.querySelector('.plexBar [data-section="' + key + '"]'); if (p && S.view === 'plex' && !A.topLayer()) A.setFocus(p); };
    focusPill();
    var req = key === 'ondeck' ? api('ondeck') : api('items?section=' + encodeURIComponent(key) + '&start=0&size=60');
    req.then(function (r) {
      if (request !== libraryRequest) return;
      P.items = r.items || []; P.total = r.total || P.items.length; P.loading = false;
      var hadFocusInView = S.focus && view.contains(S.focus);
      render();
      if (hadFocusInView || !S.focus || !S.focus.isConnected) focusPill();
    }).catch(function (e) { if (request === libraryRequest) failed(e, request); });
  }
  function more() {
    if (P.loading) return;
    P.loading = true;
    var key = P.current, request = libraryRequest;
    api('items?section=' + encodeURIComponent(key) + '&start=' + P.items.length + '&size=60').then(function (r) {
      if (request !== libraryRequest) return;
      P.loading = false;
      var grid = view.querySelector('.posters');
      if (!grid) return;
      var items = r.items || [];
      // A server can return fewer items after a library scan. Stop paging when it is exhausted.
      if (!items.length) P.total = P.items.length;
      items.forEach(function (it) { P.items.push(it); grid.appendChild(poster(it)); });
    }).catch(function () { if (request === libraryRequest) P.loading = false; });
  }
  // Every failure ends on a screen with a way forward; nothing stays on "Loading…"
  function failed(e, request) {
    if (request !== libraryRequest) return;
    P.loading = false;
    A.api('/plex/status').then(function (s) {
      if (request !== libraryRequest) return;
      P.status = s;
      if (!s.linked) { showLink(); focusInView(); return; }
      message('PC', 'The PC did not answer in time. Is it switched on?', [['Try again', loadSections, true], ['Unlink', unlink]]);
      var note = relayNote(); if (note) view.appendChild(note);
      focusInView();
    }).catch(function () {
      if (request !== libraryRequest) return;
      message('PC', 'The PC library needs the Aurora backend.', [['Try again', enter, true]]); focusInView();
    });
  }
  function unlink() {
    ++libraryRequest;
    api('unlink', {}).then(function () {
      P.status = null; P.sections = []; P.current = null; P.loading = false;
      showLink(); focusInView();
    }).catch(function () { A.toast('Could not unlink the PC'); });
  }
  var sectionsBusy = false;
  function loadSections() {
    if (sectionsBusy) return;
    sectionsBusy = true;
    var request = ++libraryRequest;
    message('PC', 'Loading your library…', []);
    api('sections').then(function (r) {
      sectionsBusy = false;
      if (request !== libraryRequest) return;
      P.sections = r.sections || []; P.loadedAt = Date.now();
      var known = P.current === 'ondeck' || P.sections.some(function (s) { return s.key === P.current; });
      // first visit: the first library (a torrent library when there is one), not Continue
      openSection(known ? P.current : ordered()[0].key);
    }).catch(function (e) { sectionsBusy = false; failed(e, request); });
  }
  function enter() {
    if (P.sections.length && Date.now() - P.loadedAt < 10 * 60000) {
      if (!view.querySelector('.plexBar')) render();
      api('status').then(function (s) { P.status = s; }).catch(function () {});
      return;
    }
    api('status').then(function (s) {
      P.status = s;
      if (!s.linked) { showLink(); focusInView(); return; }
      loadSections();
    }).catch(function () { message('PC', 'The PC library needs the Aurora backend.', [['Try again', enter, true]]); focusInView(); });
  }

  /* ------------------------------------------------------------ shows: episodes */
  function choose(it) {
    if (it.type === 'show') return episodes(it);
    play(it.key);
  }
  function episodes(show) {
    var box = el('div', 'full plexEpisodes'), L;
    if (show.art) box.style.backgroundImage = 'linear-gradient(rgba(6,8,18,.86), rgba(6,8,18,.94)), url("' + pic(show.art) + '")';
    box.appendChild(el('h2', '', show.title));
    var wrap = el('div', 'gridWrap epWrap'), list = el('div', 'rows');
    wrap.appendChild(list); box.appendChild(wrap);
    list.appendChild(el('div', 'empty', 'Loading…'));
    L = A.pushLayer({ el: box });
    function loadEpisodes() {
      list.innerHTML = '';
      list.appendChild(el('div', 'empty', 'Loading…'));
      api('episodes?show=' + show.key).then(function (r) {
        if (!box.isConnected) return;
        list.innerHTML = '';
        var items = r.items || [];
        items.forEach(function (ep, i) {
          var row = button('row ep', undefined, function () { play(ep.key); });
          row.appendChild(el('span', 'rLabel', 'S' + ep.season + ' E' + ep.episode + '  ·  ' + ep.title));
          row.appendChild(el('span', 'rValue', ep.watched ? '✓ watched' : ep.offset ? Math.round(ep.offset / 60000) + ' min in' : Math.round((ep.duration || 0) / 60000) + ' min'));
          if (i === r.next) row.classList.add('current');
          list.appendChild(row);
        });
        if (!items.length) list.appendChild(el('div', 'empty', 'No episodes.'));
        if (A.topLayer() === L) A.setFocus(list.querySelector('.current') || list.querySelector('.f'));
      }).catch(function () {
        if (!box.isConnected) return;
        list.innerHTML = '';
        list.appendChild(el('div', 'empty', 'Could not load the episodes.'));
        list.appendChild(button('btn', 'Try again', loadEpisodes));
        if (A.topLayer() === L) A.setFocus(list.querySelector('.f'));
      });
    }
    loadEpisodes();
  }

  /* ------------------------------------------------------------ player */
  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x;
  }
  var pendingPlay = false;
  function playback(key, options) {
    return api('play?key=' + encodeURIComponent(key), Object.assign({ localKey: window.auroraLocalKey }, options));
  }
  function play(key) {
    if (pendingPlay) return;
    pendingPlay = true;
    var sourceLayer = A.topLayer(), sourceView = S.view;
    function stillHere() { return S.view === sourceView && A.topLayer() === sourceLayer; }
    var native = A.cfg && A.cfg.plexPlayer === 'plxnative';
    var request = native ? api('native?key=' + encodeURIComponent(key)) :
      playback(key, { quality: 'original', subtitleSize: A.load('plexSubtitleSize', 100) });
    request.then(function (info) {
      if (!stillHere()) return;
      if (!native) { player(info); return; }
      return A.tryLaunch('com.beb.plxnative', info).then(function (ok) {
        if (!ok && stillHere()) A.toast('Install PlxNative or choose Aurora player in settings');
      });
    }).catch(function () {
      if (stillHere()) A.toast('Could not start playback');
    }).then(function () { pendingPlay = false; });
  }
  function player(info) {
    var box = el('div', 'full plexPlayer'), L;
    var video = document.createElement('video');
    video.setAttribute('playsinline', ''); video.autoplay = true;
    box.appendChild(video);
    var ui = el('div', 'pBar'), title = el('div', 'pTitle', info.title), track = el('div', 'pTrack'), fill = el('div', 'pFill');
    var times = el('div', 'pTimes'), state = el('div', 'pState'), details = el('div', 'pDetails');
    track.appendChild(fill); ui.appendChild(title); ui.appendChild(track); ui.appendChild(times); ui.appendChild(state);
    ui.appendChild(details);
    var actions = el('div', 'pActions');
    actions.appendChild(button('btn', '−10 s', function () { seek(-10); }));
    var pauseButton = button('btn', 'Pause', toggle);
    actions.appendChild(pauseButton);
    actions.appendChild(button('btn', '+30 s', function () { seek(30); }));
    actions.appendChild(button('btn', 'Playback settings', openSettings));
    ui.appendChild(actions);
    box.appendChild(ui);
    var spinner = el('div', 'pSpin'); box.appendChild(spinner);

    var duration = (info.duration || 0) / 1000;
    var mode = info.direct ? 'direct' : 'hls';
    var started = false, closed = false, hideT = 0, reportT = 0, watchdog = 0, lastReport = 0;
    var desiredOffset = info.offset || 0, loading = false, changing = false, failed = false;
    var settings = info.settings || { audioId: '', subtitleId: '0', quality: 'original', subtitleSize: 100 };
    var zoom = A.load('plexFill', false);
    video.style.objectFit = zoom ? 'cover' : 'contain';

    function now() {
      if (loading || failed) return desiredOffset;
      return video.currentTime || 0;
    }
    function src(at, paused) {
      desiredOffset = at;
      loading = true; failed = false;
      clearTimeout(watchdog);
      video.autoplay = !paused;
      if (mode === 'direct') {
        video.src = info.direct;
      } else {
        // Request the full VOD playlist. The TV can seek within it, while Plex Relay can reject a nonzero start offset.
        video.src = info.hls.replace(/([?&]offset=)\d+/, function (_, prefix) { return prefix + '0'; });
      }
      if (paused) video.load();
      else video.play().catch(function () {});
      // a direct stream the TV cannot open falls back to the server's transcoder
      watchdog = setTimeout(function () {
        if (!loading) return;
        if (mode === 'direct') fallback();
        else playbackFailed();
      }, 15000);
      spinner.classList.add('on');
    }
    function fallback() {
      if (mode !== 'direct' || closed) return;
      var at = now(), paused = !video.autoplay;
      mode = 'hls';
      A.toast('Converting on the PC…');
      src(at, paused);
    }
    function playbackFailed() {
      if (closed) return;
      desiredOffset = now();
      loading = false; failed = true;
      spinner.classList.remove('on');
      showUi();
    }
    video.addEventListener('loadedmetadata', function () {
      if (closed || !loading) return;
      if (desiredOffset > 0) {
        try { video.currentTime = desiredOffset; } catch (_) { /* the stream may not be seekable yet */ }
      }
    });
    video.addEventListener('canplay', function () {
      if (closed) return;
      loading = false; failed = false;
      clearTimeout(watchdog);
      spinner.classList.remove('on');
      paint();
    });
    video.addEventListener('playing', function () {
      if (document.hidden) { video.pause(); return; }
      started = true; spinner.classList.remove('on'); report('playing'); showUi();
    });
    video.addEventListener('waiting', function () { if (!failed) spinner.classList.add('on'); });
    video.addEventListener('pause', function () { if (!closed && started && !loading) report('paused'); paint(); });
    video.addEventListener('timeupdate', function () { if (!ui.classList.contains('hide')) paint(); });
    video.addEventListener('error', function () { if (mode === 'direct') fallback(); else playbackFailed(); });
    video.addEventListener('ended', function () { close(duration); });
    box.addEventListener('mousemove', showUi);

    function paint() {
      var t = now();
      fill.style.transform = 'scaleX(' + (duration ? Math.min(1, t / duration) : 0) + ')';
      times.textContent = fmt(t) + ' / ' + fmt(duration);
      details.textContent = (mode === 'direct' ? 'Direct Play' : 'Plex stream') + ' · ' +
        labelOf(info.qualities || [], settings.quality, 'Original') + (info.relay ? ' · Plex Relay' : '');
      pauseButton.textContent = failed ? 'Retry' : video.paused ? 'Play' : 'Pause';
      state.textContent = failed ? 'Playback failed · OK retries · ▲ settings' : '◀ 10 s · OK ' + (video.paused ? 'plays' : 'pauses') + ' · 30 s ▶ · ▲ settings';
    }
    function showUi() {
      if (closed) return;
      ui.classList.remove('hide'); paint();
      clearTimeout(hideT);
      hideT = setTimeout(function () { if (!video.paused && !failed && A.topLayer() === L) ui.classList.add('hide'); }, 3500);
    }
    function toggle() {
      if (failed) return src(desiredOffset, false);
      if (video.paused) video.play().catch(function () {}); else video.pause();
      showUi();
    }
    function seek(by) {
      var to = Math.max(0, Math.min(duration ? duration - 1 : 1e9, now() + by));
      if (video.readyState > 0 && !failed) {
        try { video.currentTime = to; } catch (_) { src(to, video.paused); }
      } else if (loading) desiredOffset = to;
      else src(to, video.paused && !failed);
      showUi();
    }
    function choicePanel(name, rows, run, current) {
      var panel = el('div', 'panel pSettings'), wrap = el('div', 'gridWrap pSettingsWrap'), list = el('div', 'rows'), layer;
      panel.appendChild(el('h3', '', name));
      wrap.appendChild(list); panel.appendChild(wrap);
      rows.forEach(function (option) {
        var node = button('row', undefined, function () { run(option, layer); });
        node.appendChild(el('span', 'rLabel', option.label));
        if (current !== undefined && option.id === current) {
          node.classList.add('current');
          node.appendChild(el('span', 'rValue', '✓'));
        } else if (option.value) node.appendChild(el('span', 'rValue', option.value));
        list.appendChild(node);
      });
      layer = A.pushLayer({ el: panel, first: '.current', onClose: showUi });
    }
    function labelOf(list, id, fallback) {
      var match = list.filter(function (item) { return item.id === id; })[0];
      return match ? match.label : fallback;
    }
    function changePlayback(field, value, layer) {
      if (changing) return;
      if (settings[field] === value) return A.popLayer(layer);
      changing = true;
      var next = Object.assign({}, settings);
      next[field] = value;
      playback(info.key, next).then(function (updated) {
        if (closed) return;
        var at = now(), paused = video.paused && !failed;
        info = updated; settings = updated.settings;
        if (field === 'subtitleSize') A.store('plexSubtitleSize', settings.subtitleSize);
        mode = info.direct ? 'direct' : 'hls';
        if (S.layers.indexOf(layer) >= 0) A.popLayer(layer);
        if (A.topLayer() && A.topLayer() !== L && A.topLayer().el.classList.contains('pSettings')) A.popLayer();
        src(at, paused); showUi();
      }).catch(function () { if (!closed) A.toast('Could not change playback settings'); })
        .then(function () { changing = false; });
    }
    function openSettings() {
      if (closed || changing || A.topLayer() !== L) return;
      showUi();
      var audio = info.audio || [], subtitles = [{ id: '0', label: 'Off' }].concat(info.subtitles || []);
      var qualities = info.qualities || [], rows = [];
      function add(label, field, options, fallback) {
        if (!options.length) return;
        rows.push({ label: label, value: labelOf(options, settings[field], fallback), open: function () {
          choicePanel(label, options, function (option, layer) { changePlayback(field, option.id, layer); }, settings[field]);
        } });
      }
      add('Audio track', 'audioId', audio, 'Default');
      add('Subtitles', 'subtitleId', subtitles, 'Off');
      if (subtitles.length > 1) add('Subtitle size', 'subtitleSize',
        [75, 100, 125, 150, 200].map(function (size) { return { id: size, label: size + '%' }; }), '100%');
      add('Video quality', 'quality', qualities, 'Original');
      rows.push({ label: 'Screen fit', value: zoom ? 'Fill' : 'Fit', open: function (layer) {
        zoom = !zoom; video.style.objectFit = zoom ? 'cover' : 'contain';
        A.store('plexFill', zoom); A.popLayer(layer); openSettings();
      } });
      rows.push({ label: 'Restart from beginning', open: function (layer) { A.popLayer(layer); seek(-now()); } });
      choicePanel('Playback settings', rows, function (option, layer) { option.open(layer); });
    }
    function report(st, at) {
      lastReport = Date.now();
      api('progress', { key: info.key, state: st, time: Math.round((at !== undefined ? at : now()) * 1000), duration: info.duration || 0 }).catch(function () {});
    }
    function close(at) {
      if (closed) return;
      closed = true;
      clearTimeout(hideT); clearTimeout(watchdog); clearInterval(reportT);
      document.removeEventListener('visibilitychange', onVisibility);
      if (started) report('stopped', at);
      try { video.pause(); video.removeAttribute('src'); video.load(); } catch (e) { /* gone */ }
      if (L && S.layers.indexOf(L) >= 0) A.popLayer(L);
      if (P.current === 'ondeck' && S.view === 'plex') setTimeout(function () { openSection('ondeck'); }, 300);
    }
    function onVisibility() { if (document.hidden && !closed) video.pause(); }
    document.addEventListener('visibilitychange', onVisibility);
    reportT = setInterval(function () {
      if (started && !loading && !failed && !video.paused && Date.now() - lastReport > 9000) report('playing');
      if (!video.paused) A.reportActivity();     // keeps the screensaver away while a film plays
    }, 10000);

    L = A.pushLayer({ el: box, first: '.pActions .btn:nth-child(2)', onClose: function () { if (!closed) close(); },
      onBack: function () { close(); return true; },
      onKey: function (dir) {
        if (dir === 'left') seek(-10); else if (dir === 'right') seek(30);
        else if (dir === 'up') openSettings(); else showUi();
        return true;
      } });
    src(info.offset || 0, false);
    showUi();
  }

  /* ------------------------------------------------------------ hooks */
  A.hooks.view = (function (prev) {
    return function (v) { if (prev) prev(v); if (v === 'plex') enter(); };
  })(A.hooks.view);
  A.hooks.firstInView = (function (prev) {
    return function (v) {
      if (v === 'plex') return view.querySelector('.plexBar .on') || view.querySelector('.f');
      return prev ? prev(v) : null;
    };
  })(A.hooks.firstInView);
  // after "Sync Plex" in the control center: the next visit reads the libraries again (new files show up)
  A.hooks.plexSynced = function () { P.loadedAt = 0; };
  // new order or names from launcher settings: redraw the header (and open the new first library on the next visit)
  A.hooks.plexLibsChanged = function () { if (P.sections.length && view.querySelector('.plexBar')) render(); };
  A.plex = { enter: enter, play: play };
})();
