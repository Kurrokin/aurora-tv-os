/* Aurora Plex tab: link by code, libraries, posters, episodes and playback. Backend: tv/plex.js. */
(function () {
  'use strict';
  var A = window.Aurora;
  if (!A || !A.el) return;
  var el = A.el, button = A.button, S = A.S;
  var $ = function (id) { return document.getElementById(id); };
  var view = $('viewPlex');
  // current: the open library (a section key, or 'ondeck' for Continue); null until the libraries are known
  var P = { status: null, sections: [], current: null, items: [], total: 0, loading: false, linkTimer: 0, loadedAt: 0, shelves: [] };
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
    list = A.orderLibs ? A.orderLibs(list) : list;
    return A.pcThemes && A.pcThemes.current().home ? [{ key: 'featured', title: 'PC Home' }].concat(list) : list;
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
    view.classList.toggle('pcLand', P.current === 'featured');
    if (P.current === 'featured') { renderFeatured(); return; }
    var wrap = el('div', 'gridWrap plexWrap'), grid = el('div', 'grid posters');
    wrap.appendChild(grid); view.appendChild(wrap);
    if (P.loading && !P.items.length) grid.appendChild(el('div', 'empty', 'Loading…'));
    else if (!P.items.length) grid.appendChild(el('div', 'empty', P.current === 'ondeck' ? 'Nothing to continue. Pick a library above.' : 'This library is empty.'));
    P.items.forEach(function (it, i) { grid.appendChild(poster(it, i)); });
    var note = relayNote(); if (note) view.appendChild(note);
  }
  function renderFeatured() {
    var wrap = el('div', 'gridWrap plexWrap pcFeatured');
    view.appendChild(wrap);
    if (P.loading) { wrap.appendChild(el('p', 'empty', 'Loading your libraries…')); return; }
    var featured = P.shelves.reduce(function (items, shelf) { return items.concat(shelf.items); }, []);
    var first = featured.find(function (item) { return item.art; }) || featured[0];
    if (first) {
      var hero = el('section', 'pcFeature'), art = pic(first.art || first.poster);
      if (art) {
        var img = el('img', 'pcFeatureArt'); img.src = art; img.alt = ''; img.decoding = 'async';
        hero.appendChild(img);
      }
      var info = el('div', 'pcFeatureInfo');
      info.appendChild(el('h2', '', first.show || first.title));
      if (first.summary) info.appendChild(el('p', '', first.summary));
      info.appendChild(button('btn pcPrimary', first.type === 'show' || first.type === 'torrentShow' ? 'View episodes' :
        first.offset ? 'Resume' : 'Play', function () { choose(first); }));
      hero.appendChild(info); wrap.appendChild(hero);
    } else wrap.appendChild(el('p', 'empty', 'Choose a library to browse your PC.'));
    P.shelves.forEach(function (group) {
      if (!group.items.length) return;
      var shelf = el('section', 'pcShelf'), title = el('div', 'pcShelfHeading'), strip = el('div', 'pcRail hscroll');
      title.appendChild(el('h3', '', group.title));
      title.appendChild(button('btn', 'View all', function () { openSection(group.key); }));
      group.items.forEach(function (item) { strip.appendChild(poster(item)); });
      shelf.appendChild(title); shelf.appendChild(strip); wrap.appendChild(shelf);
    });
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
    t.onFocused = function () {
      if (P.current !== 'ondeck' && P.current !== 'featured' && P.items.length < P.total && P.items.indexOf(it) > P.items.length - 9) more();
    };
    return t;
  }
  function openSection(key) {
    var request = ++libraryRequest;
    P.current = key; P.items = []; P.total = 0; P.loading = true;
    render();
    var focusPill = function () { var p = view.querySelector('.plexBar [data-section="' + key + '"]'); if (p && S.view === 'plex' && !A.topLayer()) A.setFocus(p); };
    focusPill();
    if (key === 'featured') {
      var choices = [{ key: 'ondeck', title: 'Continue watching' }].concat(ordered().filter(function (s) {
        return s.key !== 'featured' && s.key !== 'ondeck';
      }).slice(0, 3));
      Promise.all(choices.map(function (s) {
        var req = s.key === 'ondeck' ? api('ondeck') : api('items?section=' + encodeURIComponent(s.key) + '&size=12');
        return req.then(function (result) { return { key: s.key, title: s.title, items: (result.items || []).slice(0, 12) }; })
          .catch(function () { return { key: s.key, title: s.title, items: [] }; });
      })).then(function (groups) {
        if (request !== libraryRequest) return;
        P.shelves = groups; P.loading = false;
        var had = S.focus && view.contains(S.focus);
        render(); if (had) focusPill();
      });
      return;
    }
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
      var known = ordered().some(function (s) { return s.key === P.current; });
      // first visit: the first library (a torrent library when there is one), not Continue
      openSection(known ? P.current : ordered()[0].key);
    }).catch(function (e) { sectionsBusy = false; failed(e, request); });
  }
  function enter() {
    if (P.sections.length && Date.now() - P.loadedAt < 10 * 60000) {
      if (!ordered().some(function (s) { return s.key === P.current; })) openSection(ordered()[0].key);
      else if (!view.querySelector('.plexBar')) render();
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
    if (it.type === 'show' || it.type === 'torrentShow') return episodes(it);
    play(it.key);
  }
  function episodes(show) {
    var box = el('div', 'full plexEpisodes pcEpisodes'), L;
    if (show.art) box.style.backgroundImage = 'linear-gradient(rgba(6,8,18,.86), rgba(6,8,18,.94)), url("' + pic(show.art) + '")';
    var head = el('div', 'pcDetailHead');
    head.appendChild(el('h2', '', show.title));
    if (show.summary) head.appendChild(el('p', '', show.summary));
    box.appendChild(head);
    var wrap = el('div', 'gridWrap epWrap'), list = el('div', 'rows');
    wrap.appendChild(list); box.appendChild(wrap);
    list.appendChild(el('div', 'empty', 'Loading…'));
    L = A.pushLayer({ el: box });
    function loadEpisodes() {
      list.innerHTML = '';
      list.appendChild(el('div', 'empty', 'Loading…'));
      var path = show.type === 'torrentShow' ? 'episodes?section=' + encodeURIComponent(P.current) + '&group=' + encodeURIComponent(show.key)
        : 'episodes?show=' + encodeURIComponent(show.key);
      api(path).then(function (r) {
        if (!box.isConnected) return;
        list.innerHTML = '';
        var items = r.items || [];
        items.forEach(function (ep, i) {
          var row = button('row ep', undefined, function () { play(ep.key); });
          var episode = 'S' + ep.season + (ep.episode == null ? '' : ' E' + ep.episode);
          row.appendChild(el('span', 'rLabel', episode + (ep.title === show.title ? '' : '  ·  ' + ep.title)));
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
  var SIZES = [25, 50, 75, 100, 125];
  var SIZE_NAMES = ['Very small', 'Small', 'Medium', 'Large', 'Very large'];
  var QUALITIES = [{ id: 'original', label: 'Original' }, { id: '1080p', label: '1080p' },
    { id: '720p', label: '720p' }, { id: '480p', label: '480p' }];
  var LANGUAGES = [['eng', 'English'], ['heb', 'Hebrew'], ['ron', 'Romanian'], ['spa', 'Spanish'], ['fre', 'French'],
    ['ger', 'German'], ['ita', 'Italian'], ['por', 'Portuguese'], ['rus', 'Russian'], ['jpn', 'Japanese'],
    ['kor', 'Korean'], ['chi', 'Chinese'], ['ara', 'Arabic'], ['hin', 'Hindi']];
  var preferences = Object.assign({ quality: 'original', subtitleSize: A.load('plexSubtitleSize', 100),
    audioLanguage: 'eng', subtitleLanguage: 'default', subtitlePicker: 'slider',
    screenFit: A.load('plexFill', false) ? 'Fill' : 'Fit' }, A.load('plexPlayerPreferences', {}));
  preferences.subtitleSize = Math.max(25, Math.min(125, preferences.subtitleSize || 100));
  function savePreference(field, value) {
    preferences[field] = value;
    A.store('plexPlayerPreferences', preferences);
  }
  function labelOf(list, id, fallback) {
    var match = list.find(function (item) { return item.id === id; });
    return match ? match.label : fallback;
  }
  function choicePanel(name, rows, run, current, onClose) {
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
    layer = A.pushLayer({ el: panel, first: '.current', onClose: onClose });
    return layer;
  }
  function sizeText(value) {
    if (preferences.subtitlePicker === 'slider') return value + '%';
    return SIZE_NAMES[Math.max(0, Math.min(4, Math.round((value - 25) / 25)))];
  }
  function sizePicker(value, apply, onClose) {
    if (preferences.subtitlePicker === 'presets') {
      var sizes = SIZES.map(function (size, i) { return { id: size, label: SIZE_NAMES[i] }; });
      return choicePanel('Subtitle size', sizes, function (option, layer) { apply(option.id, layer); }, value, onClose);
    }
    var panel = el('div', 'panel pSettings'), scale = el('div', 'captionScale'), layer;
    var readout = el('output', 'rValue'), slider = el('input', 'f');
    slider.type = 'range'; slider.min = 25; slider.max = 125; slider.step = 5; slider.value = value;
    slider.setAttribute('aria-label', 'Subtitle size');
    function paint() { readout.textContent = slider.value + '%'; }
    slider.oninput = paint;
    slider.run = function () { apply(Number(slider.value), layer); };
    panel.appendChild(el('h3', '', 'Subtitle size'));
    scale.appendChild(readout); scale.appendChild(slider);
    scale.appendChild(button('btn', 'Apply', slider.run)); panel.appendChild(scale); paint();
    layer = A.pushLayer({ el: panel, onClose: onClose, onKey: function (dir) {
      if (S.focus !== slider || (dir !== 'left' && dir !== 'right')) return false;
      if (dir === 'left') slider.stepDown(); else slider.stepUp();
      paint(); return true;
    } });
  }
  function playerPreferences() {
    var labels = { audioLanguage: 'Preferred audio', subtitleLanguage: 'Preferred subtitles',
      quality: 'Video quality', screenFit: 'Screen fit', subtitlePicker: 'Subtitle size control', subtitleSize: 'Subtitle size' };
    var languageOptions = LANGUAGES.map(function (x) { return { id: x[0], label: x[1] }; });
    var serverChoice = { id: 'default', label: 'Plex default' };
    var options = {
      audioLanguage: [serverChoice].concat(languageOptions),
      subtitleLanguage: [serverChoice, { id: 'off', label: 'Off' }].concat(languageOptions),
      quality: QUALITIES, screenFit: [{ id: 'Fit', label: 'Fit' }, { id: 'Fill', label: 'Fill' }],
      subtitlePicker: [{ id: 'slider', label: 'Percentage slider' }, { id: 'presets', label: 'Named sizes' }]
    };
    var layer;
    function draw(first) {
      layer = choicePanel('PC playback defaults', Object.keys(labels).map(function (key) {
        return { id: key, label: labels[key], value: key === 'subtitleSize' ? sizeText(preferences[key])
          : labelOf(options[key], preferences[key], preferences[key]) };
      }), function (choice) {
        var key = choice.id;
        function apply(value, picker) { savePreference(key, value); A.popLayer(picker); A.popLayer(layer); draw(key); }
        if (key === 'subtitleSize') sizePicker(preferences[key], apply);
        else choicePanel(choice.label, options[key], function (value, picker) { apply(value.id, picker); }, preferences[key]);
      });
      if (first) A.setFocus(layer.el.querySelectorAll('.row')[Object.keys(labels).indexOf(first)]);
    }
    draw();
  }
  function playback(key, options) {
    return api('play?key=' + encodeURIComponent(key), Object.assign({ localKey: window.auroraLocalKey }, options));
  }
  function play(key) {
    if (pendingPlay) return;
    pendingPlay = true;
    var sourceLayer = A.topLayer(), sourceView = S.view;
    function stillHere() { return S.view === sourceView && A.topLayer() === sourceLayer; }
    var native = A.cfg && A.cfg.plexPlayer === 'plxnative';
    var savedTracks = A.load('plexTitleTracks', {})[key] || {};
    var defaults = Object.assign({}, preferences, { preferNativeDolbyVision: !!S.apps['com.beb.plxnative'] });
    if (savedTracks.audioId && savedTracks.audioId.language === preferences.audioLanguage) defaults.audioId = savedTracks.audioId.id;
    if (savedTracks.subtitleId && savedTracks.subtitleId.language === preferences.subtitleLanguage) defaults.subtitleId = savedTracks.subtitleId.id;
    var request = native ? api('native?key=' + encodeURIComponent(key)) :
      playback(key, defaults).catch(function (error) {
        if (error.status !== 400 || (!defaults.audioId && !defaults.subtitleId)) throw error;
        return playback(key, Object.assign({}, preferences, { preferNativeDolbyVision: defaults.preferNativeDolbyVision }));
      });
    request.then(function (info) {
      if (!stillHere()) return;
      if (!native && !info.native) { player(info); return; }
      return A.tryLaunch('com.beb.plxnative', info.native || info).then(function (ok) {
        if (ok || !stillHere()) return;
        if (native) { A.toast('Install PlxNative or choose Aurora player in settings'); return; }
        return playback(key, Object.assign({}, defaults, { preferNativeDolbyVision: false })).then(function (fallback) {
          if (stillHere()) player(fallback);
        });
      });
    }).catch(function () {
      if (stillHere()) A.toast('Could not start playback');
    }).then(function () { pendingPlay = false; });
  }
  function player(info) {
    var box = el('div', 'full plexPlayer pcPlayer'), L;
    var video = document.createElement('video');
    video.setAttribute('playsinline', ''); video.autoplay = true;
    box.appendChild(video);
    var captions = window.auroraCaptions(video, box);
    var ui = el('div', 'pBar'), title = el('div', 'pTitle', info.title), track = el('div', 'pTrack'), fill = el('div', 'pFill');
    var times = el('div', 'pTimes'), state = el('div', 'pState'), details = el('div', 'pDetails');
    track.appendChild(fill); ui.appendChild(title); ui.appendChild(track); ui.appendChild(times); ui.appendChild(state);
    ui.appendChild(details);
    var actions = el('div', 'pActions'), transport = el('div', 'pTransport');
    transport.appendChild(button('btn', '−10 s', function () { seek(-10); }));
    var pauseButton = button('btn pPrimary', 'Pause', toggle);
    transport.appendChild(pauseButton);
    transport.appendChild(button('btn', '+30 s', function () { seek(30); }));
    transport.appendChild(button('btn', 'Restart', function () { seek(-now()); }));
    if (info.chapters && info.chapters.length) transport.appendChild(button('btn', 'Chapters', function () {
      var chapter = info.chapters.reduce(function (index, item, i) { return item.at <= now() ? i : index; }, 0);
      choicePanel('Chapters', info.chapters.map(function (item, i) {
        return { id: i, label: item.title, value: fmt(item.at) };
      }), function (item, layer) { A.popLayer(layer); seek(info.chapters[item.id].at - now()); }, chapter, showUi);
    }));
    var skipButton = button('btn hidden', 'Skip intro', function () {
      var marker = currentMarker();
      if (marker) seek(marker.end - now());
    });
    skipButton.classList.remove('f');
    transport.appendChild(skipButton);
    actions.appendChild(transport);
    var controls = el('div', 'playerOptions');
    var audioControl = control('Audio', function () { openChoice('Audio track', 'audioId', info.audio || []); });
    var subtitleControl = control('Subtitles', function () {
      openChoice('Subtitles', 'subtitleId', [{ id: '0', label: 'Off' }].concat(info.subtitles || []));
    });
    var sizeControl = control('Size', function () {
      if (!changing) sizePicker(settings.subtitleSize, function (value, layer) { changePlayback('subtitleSize', value, layer); }, showUi);
    });
    var qualityControl = control('Quality', function () { openChoice('Video quality', 'quality', info.qualities || []); });
    var fitControl = control('Screen', function () {
      zoom = !zoom; video.style.objectFit = zoom ? 'cover' : 'contain';
      savePreference('screenFit', zoom ? 'Fill' : 'Fit'); showUi();
    });
    actions.appendChild(controls);
    ui.appendChild(actions);
    box.appendChild(ui);
    var spinner = el('div', 'pSpin'); box.appendChild(spinner);

    var duration = (info.duration || 0) / 1000;
    var mode = info.direct ? 'direct' : 'hls';
    var started = false, closed = false, hideT = 0, reportT = 0, watchdog = 0, lastReport = 0;
    var desiredOffset = info.offset || 0, loading = false, changing = false, failed = false;
    var settings = info.settings || { audioId: '', subtitleId: '0', quality: 'original', subtitleSize: 100 };
    var zoom = preferences.screenFit === 'Fill', pendingSwitch = null;
    captions.size(settings.subtitleSize);
    video.style.objectFit = zoom ? 'cover' : 'contain';

    function control(label, run) {
      var node = button('btn pControl', label, run), value = el('span');
      node.appendChild(value); controls.appendChild(node);
      return value;
    }

    function now() {
      if (loading || failed) return desiredOffset;
      return video.currentTime || 0;
    }
    function currentMarker() {
      var time = now();
      return (info.markers || []).find(function (marker) { return time >= marker.start && time < marker.end - 1; });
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
      }, 22000);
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
      if (pendingSwitch) {
        var previous = pendingSwitch;
        pendingSwitch = null; changing = false;
        info = previous.info; settings = previous.settings; mode = previous.mode;
        captions.size(settings.subtitleSize);
        if (textSubtitle(settings.subtitleId)) loadCaption(settings.subtitleId).catch(function () {});
        src(previous.at, previous.paused);
        A.toast('Could not switch streams. Restoring playback.');
        return;
      }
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
      if (pendingSwitch) {
        pendingSwitch.commit(); pendingSwitch = null; changing = false;
      }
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
        labelOf(info.qualities || [], settings.quality, 'Original') + (info.relay ? ' · Plex Relay' : '') +
        (info.dolbyVision ? ' · Dolby Vision source' : '');
      pauseButton.textContent = failed ? 'Retry' : video.paused ? 'Play' : 'Pause';
      state.textContent = failed ? 'Playback failed · Select Retry' : '';
      audioControl.textContent = labelOf(info.audio || [], settings.audioId, 'Default');
      subtitleControl.textContent = labelOf(info.subtitles || [], settings.subtitleId, 'Off');
      sizeControl.textContent = sizeText(settings.subtitleSize);
      qualityControl.textContent = labelOf(info.qualities || [], settings.quality, 'Original');
      fitControl.textContent = zoom ? 'Fill' : 'Fit';
      var marker = currentMarker();
      skipButton.classList.toggle('hidden', !marker);
      skipButton.classList.toggle('f', !!marker);
      if (marker) skipButton.textContent = marker.type === 'intro' ? 'Skip intro' : 'Skip credits';
      else if (S.focus === skipButton) A.setFocus(pauseButton);
    }
    function showUi() {
      if (closed) return;
      ui.classList.remove('hide'); box.classList.add('controlsVisible'); paint();
      clearTimeout(hideT);
      hideT = setTimeout(function () {
        if (!video.paused && !failed && A.topLayer() === L) {
          ui.classList.add('hide'); box.classList.remove('controlsVisible');
          A.setFocus(pauseButton);
        }
      }, 5000);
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
    function textSubtitle(id) {
      return (info.subtitles || []).some(function (track) { return track.id === id && track.text; });
    }
    function loadCaption(id) {
      return api('subtitle?key=' + encodeURIComponent(info.key), { localKey: window.auroraLocalKey, id: id })
        .then(function (result) { if (!closed) return captions.set(result.text); });
    }
    function openChoice(label, field, options) {
      if (closed || changing || !options.length) return;
      showUi();
      choicePanel(label, options, function (option, layer) { changePlayback(field, option.id, layer); }, settings[field], showUi);
    }
    function changePlayback(field, value, layer) {
      if (changing) return;
      A.popLayer(layer);
      if (settings[field] === value) return;
      changing = true;
      function remember() {
        if (field === 'audioId' || field === 'subtitleId') {
          var isAudio = field === 'audioId';
          var track = (isAudio ? info.audio : info.subtitles).find(function (item) { return item.id === value; });
          var language = track && track.code;
          if (language || value === '0') savePreference(isAudio ? 'audioLanguage' : 'subtitleLanguage', language || 'off');
          var overrides = A.load('plexTitleTracks', {});
          overrides[info.key] = Object.assign({}, overrides[info.key]);
          overrides[info.key][field] = { id: value, language: preferences[isAudio ? 'audioLanguage' : 'subtitleLanguage'] };
          var keys = Object.keys(overrides);
          if (keys.length > 160) delete overrides[keys[0]];
          A.store('plexTitleTracks', overrides);
        } else savePreference(field, value);
        showUi();
      }
      var previousIsBurned = settings.subtitleId !== '0' && !textSubtitle(settings.subtitleId);
      if (field === 'subtitleSize' && !previousIsBurned) {
        settings.subtitleSize = value; captions.size(value); remember(); changing = false;
        return;
      }
      var nextSoft = field === 'subtitleId' && textSubtitle(value);
      var loadSoft = nextSoft ? loadCaption(value) : Promise.resolve();
      if (field === 'subtitleId' && !previousIsBurned && (value === '0' || nextSoft)) {
        loadSoft.then(function () {
          if (closed) return;
          if (!nextSoft) captions.clear();
          settings.subtitleId = value; remember();
        }).catch(function () { if (!closed) A.toast('Could not load that subtitle'); })
          .then(function () { changing = false; });
        return;
      }
      var next = Object.assign({}, settings);
      next[field] = value;
      loadSoft.then(function () { return playback(info.key, next); }).then(function (updated) {
        if (closed) return;
        var at = now(), paused = video.paused && !failed;
        pendingSwitch = { info: info, settings: settings, mode: mode, at: at, paused: paused, commit: remember };
        info = updated; settings = updated.settings;
        captions.size(settings.subtitleSize);
        if (!textSubtitle(settings.subtitleId)) captions.clear();
        mode = info.direct ? 'direct' : 'hls';
        src(at, paused); showUi();
      }).catch(function () {
        if (!closed) A.toast('Could not change playback settings');
        changing = false;
      });
    }

    function report(st, at) {
      lastReport = Date.now();
      api('progress', { key: info.key, state: st, time: Math.round((at !== undefined ? at : now()) * 1000), duration: info.duration || 0 }).catch(function () {});
    }
    function close(at) {
      if (closed) return;
      closed = true;
      clearTimeout(hideT); clearTimeout(watchdog); clearInterval(reportT);
      captions.clear();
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
      onMedia: function (key) {
        if (key === 415) video.play().catch(function () {});
        else if (key === 19) video.pause();
        else if (key === 412 || key === 417) seek(key === 412 ? -10 : 30);
        else if (key === 413) close(); else return false;
        return true;
      },
      onBack: function () { close(); return true; },
      onKey: function (dir) {
        if (ui.classList.contains('hide')) {
          A.setFocus(pauseButton);
          if (dir === 'left') seek(-10);
          else if (dir === 'right') seek(30);
          else if (dir === 'up') { showUi(); A.setFocus(audioControl.parentNode); }
          else showUi();
          return true;
        }
        showUi();
        if (dir === 'up' && !controls.contains(S.focus)) { A.setFocus(audioControl.parentNode); return true; }
        if (dir === 'down' && controls.contains(S.focus)) { A.setFocus(pauseButton); return true; }
        return false;
      } });
    src(info.offset || 0, false);
    if (textSubtitle(settings.subtitleId)) loadCaption(settings.subtitleId).catch(function () {
      if (!closed) A.toast('Could not load that subtitle');
    });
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
  A.hooks.plexThemeChanged = function (theme) {
    if (!P.sections.length || S.view !== 'plex') { P.current = null; return; }
    var section = theme.home ? 'featured' : (ordered()[0] || { key: 'ondeck' }).key;
    openSection(section);
  };
  A.hooks.plexPlayerPreferences = playerPreferences;
  A.plex = { enter: enter, play: play };
})();
