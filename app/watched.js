/* Watched's catalog and player inside the TV tab and the standalone Watched app.
   The catalog follows Watched's TV site: a side rail, a spotlight that follows the focused title, titled rows,
   title pages with seasons, episodes and similar titles, search with an on-screen keyboard, and a watchlist. */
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

  /* ------------------------------------------------------------ watchlist and resume positions
     Kept in this app and in aurorad, so the launcher's TV tab and the Watched app share them. */
  var library = (function () {
    var KEY = 'aurora.watchedLibrary', URL = 'http://127.0.0.1:7777/watched-library';
    var data = { watchlist: [], progress: [], updated: 0 }, pushTimer = 0, listeners = [];
    try {
      var saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved && Array.isArray(saved.watchlist) && Array.isArray(saved.progress)) data = saved;
    } catch (_) { /* first run */ }
    function keyOf(item) { return item.type + ':' + item.id; }
    function brief(item) {
      var out = { id: item.id, type: item.type, title: item.title };
      ['poster', 'backdrop', 'logo', 'year', 'overview'].forEach(function (name) { if (item[name]) out[name] = item[name]; });
      if (item.anime) out.anime = true;
      return out;
    }
    function remote(body) {
      var ctl = window.AbortController ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 5000);
      return fetch(URL, { method: body ? 'POST' : 'GET', cache: 'no-store', signal: ctl && ctl.signal,
        headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined
      }).then(function (res) { clearTimeout(timer); return res.ok ? res.json() : null; },
        function () { clearTimeout(timer); return null; });
    }
    function changed(local) {
      if (local) data.updated = Date.now();
      try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (_) { /* storage full */ }
      if (local) { clearTimeout(pushTimer); pushTimer = setTimeout(function () { remote(data); }, 700); }
      listeners.slice().forEach(function (listener) { listener(); });
    }
    function entry(item) {
      return data.progress.find(function (p) { return p.id === item.id && p.type === item.type; }) || null;
    }
    return {
      sync: function () {
        return remote().then(function (stored) {
          if (!stored || !Array.isArray(stored.watchlist)) return;
          if (stored.updated > data.updated) { data = stored; changed(false); }
          else if (stored.updated < data.updated) remote(data);
        });
      },
      listen: function (listener) {
        listeners.push(listener);
        return function () { listeners = listeners.filter(function (item) { return item !== listener; }); };
      },
      saved: function (item) { return data.watchlist.some(function (w) { return keyOf(w) === keyOf(item); }); },
      toggle: function (item) {
        var on = !this.saved(item);
        data.watchlist = data.watchlist.filter(function (w) { return keyOf(w) !== keyOf(item); });
        if (on) { var add = brief(item); add.added = Date.now(); data.watchlist.unshift(add); }
        changed(true);
        return on;
      },
      watchlist: function () { return data.watchlist.slice(); },
      progress: entry,
      episode: function (item, season, number) {
        var p = entry(item), mark = p && p.episodes && p.episodes[season + ':' + number];
        return mark ? { position: mark[0], duration: mark[1] } : null;
      },
      record: function (item, target, position, duration, episodeTitle) {
        if (!(duration > 0) || !(position >= 0)) return;
        var p = entry(item);
        if (!p) { p = brief(item); data.progress.unshift(p); }
        else { data.progress.splice(data.progress.indexOf(p), 1); data.progress.unshift(p); }
        p.position = Math.round(position); p.duration = Math.round(duration); p.updated = Date.now();
        delete p.upNext;
        if (target.type === 'tv') {
          p.season = target.season; p.episode = target.episode;
          if (episodeTitle) p.episodeTitle = episodeTitle; else delete p.episodeTitle;
          p.episodes = p.episodes || {};
          p.episodes[target.season + ':' + target.episode] = [p.position, p.duration];
        }
        data.progress = data.progress.slice(0, 100);
        changed(true);
      },
      // A finished episode moves the title on to the next one; a finished movie leaves Continue watching.
      finish: function (item, target, next) {
        var p = entry(item);
        if (!p) return;
        if (target.type === 'tv' && next) {
          p.season = next.season; p.episode = next.episode; p.episodeTitle = next.title;
          p.position = 0; p.duration = 0; p.upNext = true; p.updated = Date.now();
        } else p.done = true;
        changed(true);
      },
      continuing: function () {
        return data.progress.filter(function (p) {
          if (p.done && !p.upNext) return false;
          return p.upNext || (p.duration > 0 && p.position >= Math.min(20, p.duration * 0.05) && p.position < p.duration * 0.95);
        }).slice(0, 20);
      }
    };
  })();

  /* ------------------------------------------------------------ small parts */
  var ICONS = {
    home: '<path d="M3.5 10.6 12 3.5l8.5 7.1V20.5h-5.6v-6.2H9.1v6.2H3.5z"/>',
    search: '<circle cx="10.8" cy="10.8" r="6.6"/><path d="m20 20-4.4-4.4"/>',
    movie: '<rect x="3.2" y="5" width="17.6" height="14" rx="2.2"/><path d="M7.5 5v14M16.5 5v14M3.2 9.7h4.3M3.2 14.3h4.3M16.5 9.7h4.3M16.5 14.3h4.3"/>',
    tv: '<rect x="3" y="6.5" width="18" height="12" rx="2.2"/><path d="m8.2 2.8 3.8 3.7 3.8-3.7M8 21h8"/>',
    anime: '<path d="M12 3.2 14.3 9l5.9.5-4.5 3.9 1.4 5.9L12 16.1l-5.1 3.2 1.4-5.9-4.5-3.9 5.9-.5z"/>',
    watchlist: '<path d="M6.5 3.5h11v17l-5.5-3.8-5.5 3.8z"/>',
    refresh: '<path d="M19.6 12.6A7.7 7.7 0 1 1 17.2 6.4"/><path d="M19.6 3.6v5.1h-5.1"/>',
    back: '<path d="M14.8 5.2 8 12l6.8 6.8"/>',
    play: '<path class="fill" d="M7.2 4.6v14.8L19 12z"/>',
    info: '<circle cx="12" cy="12" r="8.6"/><path d="M12 11.2v5.4M12 7.6v.2"/>',
    plus: '<path d="M12 5.2v13.6M5.2 12h13.6"/>',
    check: '<path d="m5.4 12.6 4.4 4.3 8.8-9.5"/>',
    erase: '<path d="M8.6 5.5h11.6v13H8.6L3.4 12z"/><path d="m11.4 9.4 5.4 5.4M16.8 9.4l-5.4 5.4"/>'
  };
  function icon(name) {
    var node = el('span', 'tvIcon');
    node.setAttribute('aria-hidden', 'true');
    node.innerHTML = '<svg viewBox="0 0 24 24">' + ICONS[name] + '</svg>';
    return node;
  }
  function action(label, name, run, extra) {
    var node = button('btn tvBtn' + (extra ? ' ' + extra : ''), undefined, run);
    node.appendChild(icon(name));
    node.appendChild(el('span', 'tvBtnLabel', label));
    node.setLabel = function (text, symbol) {
      node.lastChild.textContent = text;
      if (symbol) node.replaceChild(icon(symbol), node.firstChild);
    };
    return node;
  }
  function art(src, cls, fallback) {
    var image = el('img', cls);
    image.alt = ''; image.loading = 'lazy'; image.decoding = 'async';
    image.onerror = function () { image.remove(); if (fallback) fallback(); };
    image.src = src;
    return image;
  }
  function kind(item) { return item.anime ? 'Anime' : item.type === 'tv' ? 'Series' : 'Movie'; }
  function genreOf(item) {
    var meta = Array.isArray(item.meta) ? item.meta : [];
    return meta.find(function (value, i) { return i > 0 && typeof value === 'string' && !/^\d{4}$/.test(value); }) || '';
  }
  function minutes(seconds) {
    var total = Math.max(1, Math.round(seconds / 60));
    return total >= 60 ? Math.floor(total / 60) + 'h ' + (total % 60) + 'm' : total + 'm';
  }
  function episodeCode(season, number) { return 'S' + season + ':E' + number; }
  function resumable(mark) {
    return !!mark && mark.duration > 0 && mark.position >= Math.min(20, mark.duration * 0.05) && mark.position < mark.duration * 0.95;
  }

  // Smooth scrolling for remote navigation and the Magic Remote wheel.
  var gliding = [], glideFrame = 0, glideLast = 0;
  var reducedMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  function scrollLimit(node, prop) {
    return Math.max(0, prop === 'scrollTop' ? node.scrollHeight - node.clientHeight : node.scrollWidth - node.clientWidth);
  }
  function glideStep(now) {
    var elapsed = glideLast ? Math.min(40, now - glideLast) : 16;
    glideLast = now; glideFrame = 0;
    gliding = gliding.filter(function (g) {
      if (!g.node.isConnected) return false;
      g.position += (g.target - g.position) * (1 - Math.exp(-elapsed / 60));
      var done = Math.abs(g.target - g.position) < 1;
      g.node[g.prop] = done ? g.target : Math.round(g.position);
      return !done;
    });
    if (gliding.length) glideFrame = requestAnimationFrame(glideStep);
    else glideLast = 0;
  }
  function glide(node, prop, target, relative) {
    var g = gliding.find(function (item) { return item.node === node && item.prop === prop; });
    if (relative) target += g ? g.target : node[prop];
    target = Math.round(Math.max(0, Math.min(scrollLimit(node, prop), target)));
    if (reducedMotion.matches) { node[prop] = target; return; }
    if (!g) {
      if (Math.abs(node[prop] - target) < 1) return;
      g = { node: node, prop: prop, position: node[prop] };
      gliding.push(g);
    }
    g.target = target;
    if (!glideFrame) glideFrame = requestAnimationFrame(glideStep);
  }
  function revealAcross(row, node, pad) {
    var left = node.offsetLeft, right = left + node.offsetWidth;
    var g = gliding.find(function (item) { return item.node === row && item.prop === 'scrollLeft'; });
    var at = g ? g.target : row.scrollLeft;
    if (left - pad < at) glide(row, 'scrollLeft', left - pad);
    else if (right + pad > at + row.clientWidth) glide(row, 'scrollLeft', right + pad - row.clientWidth);
  }
  function offsetWithin(node, ancestor) {
    var top = 0;
    while (node && node !== ancestor) { top += node.offsetTop; node = node.offsetParent; }
    return top;
  }
  function revealDown(scroller, node, pad) {
    var top = offsetWithin(node, scroller), bottom = top + node.offsetHeight;
    var g = gliding.find(function (item) { return item.node === scroller && item.prop === 'scrollTop'; });
    var at = g ? g.target : scroller.scrollTop;
    if (top - pad < at) glide(scroller, 'scrollTop', top - pad);
    else if (bottom + pad > at + scroller.clientHeight) glide(scroller, 'scrollTop', bottom + pad - scroller.clientHeight);
  }

  // Remote focus within one page: rows remember their position, and grids move by geometry.
  function nearest(nodes, from, dir) {
    var a = from.getBoundingClientRect(), best = null, score = Infinity;
    var horizontal = dir === 'left' || dir === 'right', sign = dir === 'left' || dir === 'up' ? -1 : 1;
    nodes.forEach(function (node) {
      if (node === from || !node.offsetParent) return;
      var b = node.getBoundingClientRect();
      var dx = (b.left + b.right - a.left - a.right) / 2, dy = (b.top + b.bottom - a.top - a.bottom) / 2;
      var ahead = (horizontal ? dx : dy) * sign, offset = Math.abs(horizontal ? dy : dx);
      if (ahead <= 4) return;
      var distance = ahead + offset * (horizontal ? 3 : 1.4);
      if (distance < score) { score = distance; best = node; }
    });
    return best;
  }

  /* ------------------------------------------------------------ the TV submenu */
  var SECTIONS = [
    { id: 'home', label: 'Home', icon: 'home' },
    { id: 'search', label: 'Search', icon: 'search' },
    { id: 'movie', label: 'Movies', icon: 'movie' },
    { id: 'tv', label: 'Shows', icon: 'tv' },
    { id: 'anime', label: 'Anime', icon: 'anime' },
    { id: 'watchlist', label: 'Watchlist', icon: 'watchlist' }
  ];

  function open() {
    var box = el('div', 'full watchedPage streamSurface tvShell');
    var backdrop = el('div', 'tvBackdrop'), backImage = el('img', 'tvBackdropImg'), shade = el('div', 'tvBackdropShade');
    backImage.alt = ''; backImage.decoding = 'async'; backImage.hidden = true;
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.appendChild(backImage); backdrop.appendChild(shade);
    var main = el('div', 'tvMain'), rail = el('nav', 'tvRail'), items = el('div', 'tvRailItems');
    rail.setAttribute('aria-label', 'Streaming navigation');
    var mark = el('span', 'streamMark tvRailMark');
    mark.setAttribute('aria-hidden', 'true');
    rail.appendChild(mark); rail.appendChild(items);
    box.appendChild(backdrop); box.appendChild(main); box.appendChild(rail);

    var railNodes = [], stack = [], root = '', keyNavigation = true, layer, closed = false, backdropTimer = 0;
    function railItem(id, label, name, run) {
      var node = button('tvRailItem', undefined, run);
      node.dataset.section = id;
      node.setAttribute('aria-label', label);
      node.appendChild(icon(name));
      node.appendChild(el('span', 'tvRailLabel', label));
      items.appendChild(node); railNodes.push(node);
      return node;
    }
    SECTIONS.forEach(function (section) {
      railItem(section.id, section.label, section.icon, function () { openRoot(section.id, true); });
    });
    var refreshItem = railItem('refresh', 'Refresh', 'refresh', function () { refresh(); });
    refreshItem.classList.add('tvRailTool');
    var backItem = railItem('back', 'Back', 'back', function () { A.popLayer(layer); });
    backItem.classList.add('tvRailTool');

    function current() { return stack[stack.length - 1]; }
    function activeRail() { return railNodes.find(function (node) { return node.dataset.section === root; }) || railNodes[0]; }
    function setBackdrop(src) {
      clearTimeout(backdropTimer);
      backdropTimer = setTimeout(function () {
        if (!src) { backImage.hidden = true; backImage.removeAttribute('src'); return; }
        if (backImage.getAttribute('src') === src && !backImage.hidden) return;
        backImage.classList.remove('shown');
        backImage.onload = function () { backImage.hidden = false; backImage.classList.add('shown'); };
        backImage.onerror = function () { backImage.hidden = true; };
        backImage.src = src;
      }, keyNavigation ? 140 : 260);
    }
    function show(view) {
      stack.forEach(function (item) { item.el.classList.add('tvHidden'); });
      view.el.classList.remove('tvHidden');
      setBackdrop(view.backdrop || '');
      layer.onChar = view.onChar || null;
    }
    function enter(view) {
      var target = view.focus && view.focus.isConnected && view.el.contains(view.focus) ? view.focus : view.first && view.first();
      if (target) A.setFocus(target);
    }
    function push(view) {
      if (current()) current().leftFrom = A.S.focus;
      stack.push(view);
      main.appendChild(view.el);
      show(view);
      enter(view);
    }
    function pop() {
      var view = stack.pop();
      if (view.destroy) view.destroy();
      view.el.remove();
      var back = current();
      show(back);
      if (back.update) back.update();
      var target = back.leftFrom && back.leftFrom.isConnected ? back.leftFrom : null;
      if (target) A.setFocus(target); else enter(back);
    }
    function openRoot(id, fromRail) {
      if (id === root && stack.length === 1) { if (fromRail) enter(current()); return; }
      while (stack.length) { var old = stack.pop(); if (old.destroy) old.destroy(); old.el.remove(); }
      root = id;
      railNodes.forEach(function (node) { node.setAttribute('aria-current', node.dataset.section === id ? 'page' : 'false'); });
      var view = id === 'search' ? searchPage(ctx) : id === 'watchlist' ? watchlistPage(ctx) : browsePage(ctx, id);
      stack.push(view);
      main.appendChild(view.el);
      show(view);
      if (fromRail && !view.waiting) enter(view);
      else if (!fromRail) enter(view);
    }
    function refresh() {
      library.sync();
      var view = current();
      if (view && view.reload) view.reload(true);
    }

    var ctx = {
      box: box,
      setBackdrop: function (view, src) { view.backdrop = src || ''; if (current() === view) setBackdrop(view.backdrop); },
      keyNavigation: function () { return keyNavigation; },
      openTitle: function (item) { push(titlePage(ctx, item)); },
      openRoot: function (id) { openRoot(id, false); },
      play: function (item, target, extra) { playTitle(ctx, item, extra); },
      ready: function (view) {
        // Content that arrives while its rail item still has focus takes the focus, as the site does.
        if (current() === view && (!A.S.focus || !box.contains(A.S.focus) || A.S.focus === activeRail())) enter(view);
      },
      current: function () { return current(); }
    };

    function onKey(dir) {
      var focus = A.S.focus, view = current();
      if (rail.contains(focus)) {
        var index = railNodes.indexOf(focus);
        if (dir === 'up' && railNodes[index - 1]) A.setFocus(railNodes[index - 1]);
        else if (dir === 'down' && railNodes[index + 1]) A.setFocus(railNodes[index + 1]);
        else if (dir === 'right' && view) enter(view);
        return true;
      }
      if (!view || !view.el.contains(focus)) { if (view) enter(view); return true; }
      if (view.move(dir)) return true;
      if (dir === 'left') A.setFocus(activeRail());
      return true;
    }
    function onFocus(node) {
      var inRail = rail.contains(node);
      box.classList.toggle('tvRailOpen', inRail);
      if (inRail) return;
      var view = current();
      if (view && view.el.contains(node)) {
        view.focus = node;
        if (view.onFocus) view.onFocus(node, keyNavigation);
      }
    }
    function onBack() {
      var focus = A.S.focus;
      if (stack.length > 1) { pop(); return true; }
      if (!rail.contains(focus)) { A.setFocus(activeRail()); return true; }
      if (root !== 'home') { openRoot('home', false); A.setFocus(activeRail()); return true; }
      return false;
    }
    function keyed() { keyNavigation = true; }
    var pointerX = -1, pointerY = -1;
    function pointed(e) {
      if (e.clientX === pointerX && e.clientY === pointerY) return;
      pointerX = e.clientX; pointerY = e.clientY; keyNavigation = false;
    }
    function wheel(e) {
      var view = current();
      if (!view || !view.scroller || !main.contains(e.target)) return;
      var row = e.target.closest('.tvRow');
      var sideways = row && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY));
      var delta = sideways ? e.deltaX || e.deltaY : e.deltaY;
      if (!delta) return;
      e.preventDefault();
      keyNavigation = false;
      var scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 600 : 1;
      glide(sideways ? row : view.scroller, sideways ? 'scrollLeft' : 'scrollTop', delta * scale, true);
    }
    document.addEventListener('keydown', keyed, true);
    document.addEventListener('mousemove', pointed, true);
    box.addEventListener('wheel', wheel, { passive: false });
    var unlisten = library.listen(function () { var view = current(); if (view && view.libraryChanged) view.libraryChanged(); });

    layer = A.pushLayer({ el: box, onKey: onKey, onFocus: onFocus, onBack: onBack, onClose: function () {
      closed = true; clearTimeout(backdropTimer);
      document.removeEventListener('keydown', keyed, true);
      document.removeEventListener('mousemove', pointed, true);
      unlisten();
      stack.forEach(function (view) { if (view.destroy) view.destroy(); });
    } });
    ctx.layer = layer;
    ctx.isOpen = function () { return !closed; };
    openRoot('home', false);
    library.sync();
  }

  /* ------------------------------------------------------------ page parts */
  // The spotlight: kicker, title art, facts, overview and actions.
  function spotlight(ctx, owner, options) {
    var hero = el('div', 'tvHero'), kicker = el('span', 'tvKicker'), titleArt = el('h1', 'tvTitleArt');
    var meta = el('div', 'tvMeta'), overview = el('p', 'tvOverview'), subline = el('p', 'tvSubline');
    var buttons = el('div', 'tvBtnRow'), shown = null, artToken = 0;
    hero.appendChild(kicker); hero.appendChild(titleArt); hero.appendChild(meta); hero.appendChild(overview);
    hero.appendChild(subline); hero.appendChild(buttons);
    subline.hidden = true;
    var play = action('Play', 'play', function () { if (shown) options.play(shown); }, 'tvPrimary');
    var info = options.info ? action('More info', 'info', function () { if (shown) ctx.openTitle(shown); }) : null;
    var save = action('Watchlist', 'plus', function () { if (shown) { library.toggle(shown); paintSave(); } });
    buttons.appendChild(play); if (info) buttons.appendChild(info); buttons.appendChild(save);
    function paintSave() {
      var on = shown && library.saved(shown);
      save.setLabel(on ? 'In watchlist' : 'Watchlist', on ? 'check' : 'plus');
      save.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    function setTitle(item) {
      var token = ++artToken;
      titleArt.textContent = '';
      var name = el('span', 'tvTitleText', item.title);
      if (item.logo) {
        var logo = el('img', 'tvTitleLogo');
        logo.alt = item.title; logo.decoding = 'async';
        logo.onerror = function () { if (token === artToken) { logo.remove(); titleArt.appendChild(name); } };
        logo.src = item.logo;
        titleArt.appendChild(logo);
      } else titleArt.appendChild(name);
      titleArt.setAttribute('aria-label', item.title);
    }
    function facts(list) {
      meta.textContent = '';
      list.filter(Boolean).forEach(function (fact) {
        var node = el('span', 'tvMetaItem' + (fact.rating ? ' tvMetaRating' : ''), fact.rating ? '★ ' + fact.rating : fact);
        meta.appendChild(node);
      });
    }
    var lastLabel = '', lastDetails = null;
    return {
      el: hero, buttons: buttons, play: play, save: save,
      item: function () { return shown; },
      show: function (item, label, details) {
        var same = shown && shown.id === item.id && shown.type === item.type;
        if (same && label === undefined) label = lastLabel;
        if (same && details === undefined) details = lastDetails;
        lastLabel = label; lastDetails = details || null;
        shown = item;
        buttons.hidden = false;
        kicker.textContent = label || kind(item);
        if (!same || details) setTitle(item);
        facts(details ? [item.year, details.extent, /^\d+(\.\d+)?$/.test(details.rating || '') ? { rating: details.rating } : details.rating, details.genre] :
          [item.year, kind(item), genreOf(item)]);
        overview.textContent = item.overview || '';
        overview.hidden = !item.overview;
        var credits = details && details.credits && details.credits.join('  ·  ');
        subline.textContent = credits || ''; subline.hidden = !credits;
        if (options.label) play.setLabel(options.label(item));
        paintSave();
        ctx.setBackdrop(owner, item.backdrop || '');
      },
      refreshSave: paintSave,
      waiting: function (text) {
        shown = null; buttons.hidden = true; kicker.textContent = ''; titleArt.textContent = ''; meta.textContent = '';
        overview.hidden = false; overview.textContent = text; subline.hidden = true;
      }
    };
  }

  function poster(item, run, rank) {
    var card = button('tvCard', undefined, run);
    card.item = item;
    card.setAttribute('aria-label', item.title + (item.year ? ' (' + item.year + ')' : ''));
    function noArt() { card.appendChild(el('span', 'tvCardFallback', item.title)); }
    if (item.poster) card.appendChild(art(item.poster, 'tvCardImg', noArt)); else noArt();
    if (rank) card.appendChild(el('span', 'tvRank', String(rank)));
    return card;
  }
  function wide(options) {
    var card = button('tvWide' + (options.small ? ' tvWideSmall' : ''), undefined, options.run);
    var frame = el('span', 'tvWideArt');
    function noArt() { frame.appendChild(el('span', 'tvWideInitials', options.title.slice(0, 2).toUpperCase())); }
    if (options.image) frame.appendChild(art(options.image, 'tvWideImg', noArt)); else noArt();
    if (options.progress) {
      var bar = el('span', 'tvProgress'), fill = el('span', 'tvProgressFill');
      fill.style.width = Math.max(2, Math.min(100, options.progress * 100)).toFixed(1) + '%';
      bar.appendChild(fill); frame.appendChild(bar);
    }
    if (options.badge) frame.appendChild(el('span', 'tvWideBadge', options.badge));
    card.appendChild(frame);
    if (options.kicker) card.appendChild(el('span', 'tvWideKicker', options.kicker));
    card.appendChild(el('span', 'tvWideTitle', options.title));
    if (options.sub) card.appendChild(el('span', 'tvWideSub', options.sub));
    card.setAttribute('aria-label', (options.kicker ? options.kicker + ': ' : '') + options.title);
    return card;
  }
  function section(title) {
    var node = el('section', 'tvSection'), row = el('div', 'tvRow');
    node.appendChild(el('h2', 'tvRowTitle', title)); node.appendChild(row);
    return { el: node, row: row, title: title };
  }

  // Rows of cards below a spotlight: Up and Down keep each row's last position.
  function rowNavigation(view) {
    view.rows = [];
    view.rowAt = function (node) {
      for (var r = 0; r < view.rows.length; r++) {
        var c = view.rows[r].nodes.indexOf(node);
        if (c >= 0) return { row: r, col: c };
      }
      return null;
    };
    view.move = function (dir) {
      var pos = view.rowAt(A.S.focus);
      if (!pos) { var first = view.first(); if (first) A.setFocus(first); return true; }
      var row = view.rows[pos.row];
      if (dir === 'left' || dir === 'right') {
        var next = row.nodes[pos.col + (dir === 'left' ? -1 : 1)];
        if (next) { A.setFocus(next); return true; }
        return dir === 'right';
      }
      var step = dir === 'up' ? -1 : 1, index = pos.row + step;
      while (view.rows[index] && !view.rows[index].nodes.length) index += step;
      var target = view.rows[index];
      if (!target) return true;
      var col = target.grid && row.grid ? pos.col : target.last || 0;
      A.setFocus(target.nodes[Math.min(col, target.nodes.length - 1)]);
      return true;
    };
    view.track = function (node, keyed) {
      var pos = view.rowAt(node);
      if (!pos) return null;
      var row = view.rows[pos.row];
      row.last = pos.col;
      if (row.scroller) revealAcross(row.scroller, node, 72);
      if (keyed && view.scroller) {
        if (row.top) glide(view.scroller, 'scrollTop', 0);
        else if (row.section) glide(view.scroller, 'scrollTop', offsetWithin(row.section, view.scroller) - (view.rowOffset || 0));
      }
      return row;
    };
  }

  function failure(container, err, retry) {
    container.textContent = '';
    var box = el('div', 'tvMessage');
    box.appendChild(el('p', 'tvEmpty', errorText(err)));
    var again = action('Try again', 'refresh', retry);
    box.appendChild(again);
    container.appendChild(box);
    return again;
  }

  // Home, Movies, Shows and Anime: a spotlight that follows the focused title, with rows below it.
  function browsePage(ctx, id) {
    var view = { el: el('div', 'tvView tvBrowse'), waiting: true }, revision = 0;
    var spotBox = el('section', 'tvSpot'), rows = el('div', 'tvRows');
    view.el.appendChild(spotBox); view.el.appendChild(rows);
    view.scroller = rows;
    var label = (SECTIONS.find(function (s) { return s.id === id; }) || {}).label;
    var spot = spotlight(ctx, view, { info: true, play: playItem, label: playLabel });
    spotBox.appendChild(spot.el);
    rowNavigation(view);
    var featured = null, continueRow = null;
    function playLabel(item) {
      var p = library.progress(item);
      if (p && item.type === 'tv' && (p.upNext || resumable(p))) return (p.upNext ? 'Play ' : 'Resume ') + episodeCode(p.season, p.episode);
      if (p && resumable(p)) return 'Resume';
      return 'Play';
    }
    function playItem(item) { ctx.play(item); }
    view.first = function () { return spot.play.isConnected && !spot.el.hidden && spot.item() ? spot.play : rows.querySelector('.f'); };
    function buildContinue() {
      var list = id === 'home' ? library.continuing() : [];
      if (!list.length) return null;
      var part = section('Continue watching');
      list.forEach(function (p) {
        var ep = p.type === 'tv';
        var card = wide({ title: p.title, image: p.backdrop || p.poster,
          kicker: ep ? episodeCode(p.season, p.episode) : 'Movie',
          sub: p.upNext ? 'Up next' + (p.episodeTitle ? ' · ' + p.episodeTitle : '') :
            minutes(p.duration - p.position) + ' left' + (p.episodeTitle ? ' · ' + p.episodeTitle : ''),
          progress: p.upNext ? 0 : p.position / p.duration,
          run: function () { ctx.play(p); } });
        card.item = p;
        part.row.appendChild(card);
      });
      return part;
    }
    function render(page) {
      rows.textContent = '';
      view.rows = [{ nodes: Array.prototype.slice.call(spot.buttons.children), top: true, last: 0 }];
      var heroItems = page.hero && page.hero.length ? page.hero : [];
      var rails = page.rails && page.rails.length ? page.rails :
        page.items && page.items.length ? [{ title: label, items: page.items }] : [];
      featured = heroItems[0] || (rails[0] && rails[0].items[0]) || null;
      if (featured) spot.show(featured, id === 'home' ? 'Featured' : label);
      else spot.waiting('Nothing to show right now.');
      continueRow = buildContinue();
      if (continueRow) addRow(continueRow);
      rails.forEach(function (rail) {
        var part = section(rail.title || label);
        rail.items.slice(0, 40).forEach(function (item, index) {
          part.row.appendChild(poster(item, function () { ctx.openTitle(item); }, rail.kind === 'top10' && index < 10 ? index + 1 : 0));
        });
        addRow(part);
      });
      rows.appendChild(el('div', 'tvRowsEnd'));
    }
    function addRow(part) {
      rows.appendChild(part.el);
      view.rows.push({ nodes: Array.prototype.slice.call(part.row.children), scroller: part.row, section: part.el,
        title: part.title, last: 0 });
    }
    view.onFocus = function (node, keyed) {
      var row = view.track(node, keyed);
      if (row && node.item && !row.top) spot.show(node.item, row.title);
    };
    view.update = function (refocus) {
      // Progress changed while playing: rebuild Continue watching and the Play label.
      if (id !== 'home' || !view.page) { if (spot.item()) spot.show(spot.item()); return; }
      var focused = refocus && continueRow && continueRow.row.contains(A.S.focus) && A.S.focus.item;
      var fresh = buildContinue(), index = continueRow ? view.rows.findIndex(function (r) { return r.section === continueRow.el; }) : -1;
      if (index >= 0) {
        if (fresh) { rows.replaceChild(fresh.el, continueRow.el);
          view.rows[index] = { nodes: Array.prototype.slice.call(fresh.row.children), scroller: fresh.row, section: fresh.el, title: fresh.title, last: 0 }; }
        else { continueRow.el.remove(); view.rows.splice(index, 1); }
      } else if (fresh) {
        rows.insertBefore(fresh.el, rows.firstChild);
        view.rows.splice(1, 0, { nodes: Array.prototype.slice.call(fresh.row.children), scroller: fresh.row, section: fresh.el, title: fresh.title, last: 0 });
      }
      continueRow = fresh;
      if (spot.item()) spot.show(spot.item());
      if (focused) {
        var again = fresh && Array.prototype.find.call(fresh.row.children, function (card) {
          return card.item && card.item.id === focused.id && card.item.type === focused.type;
        });
        A.setFocus(again || (fresh && fresh.row.firstChild) || spot.play);
      }
    };
    view.libraryChanged = function () { spot.refreshSave(); };
    view.reload = function (force) {
      var token = ++revision, hadFocus = view.el.contains(A.S.focus);
      view.waiting = true;
      if (!view.page) { spot.waiting('Loading…'); rows.textContent = ''; }
      var request = id === 'home' ? api('home', force ? { refresh: true } : undefined) :
        api('category', Object.assign({ category: id }, force ? { refresh: true } : {}));
      request.then(function (page) {
        if (token !== revision || !ctx.isOpen()) return;
        view.page = page; view.waiting = false;
        render(page);
        rows.scrollTop = 0;
        if (hadFocus || !force) ctx.ready(view);
      }).catch(function (err) {
        if (token !== revision || !ctx.isOpen()) return;
        view.waiting = false;
        if (view.page) return;
        spot.waiting('');
        var retry = failure(rows, err, function () { view.reload(true); });
        view.rows = [{ nodes: [retry] }];
        ctx.ready(view);
      });
    };
    view.reload(false);
    return view;
  }

  // A title page: facts, Play or Resume, seasons, episodes and similar titles.
  function titlePage(ctx, item) {
    var view = { el: el('div', 'tvView tvTitle') }, revision = 0, details = null, season = null, episodes = [];
    var page = el('div', 'tvPage'), below = el('div', 'tvBelow');
    view.scroller = page;
    view.rowOffset = 28;
    var spot = spotlight(ctx, view, { play: playMain, label: mainLabel });
    spot.el.classList.add('tvHeroTall');
    page.appendChild(spot.el); page.appendChild(below); view.el.appendChild(page);
    rowNavigation(view);
    view.first = function () { return spot.play; };
    spot.show(item);
    var pills = null, episodeRow = null, similarRow = null;
    function progress() { return library.progress(item); }
    function mainLabel() {
      if (item.type !== 'tv') return resumable(progress()) ? 'Resume' : 'Play';
      var p = progress();
      if (p && (p.upNext || resumable(p))) return (p.upNext ? 'Play ' : 'Resume ') + episodeCode(p.season, p.episode);
      var first = firstSeason();
      return 'Play ' + episodeCode(first, 1);
    }
    function firstSeason() {
      var list = details && details.seasons || [];
      var real = list.filter(function (s) { return s.number > 0; });
      return (real[0] || list[0] || { number: 1 }).number;
    }
    function playMain() {
      if (item.type !== 'tv') return ctx.play(item);
      var p = progress();
      if (p && (p.upNext || resumable(p))) return ctx.play(item, null, { season: p.season, episode: p.episode });
      ctx.play(item, null, { season: firstSeason(), episode: 1 });
    }
    function buildRows() {
      view.rows = [{ nodes: Array.prototype.slice.call(spot.buttons.children), top: true, last: 0 }];
      if (pills) view.rows.push({ nodes: Array.prototype.slice.call(pills.children), section: pills, scroller: pills, top: true,
        last: Math.max(0, details.seasons.findIndex(function (s) { return s.number === season; })) });
      if (episodeRow) view.rows.push({ nodes: Array.prototype.slice.call(episodeRow.row.children), scroller: episodeRow.row,
        section: episodeRow.el, last: episodeRow.last || 0 });
      if (similarRow) view.rows.push({ nodes: Array.prototype.slice.call(similarRow.row.children), scroller: similarRow.row,
        section: similarRow.el, last: 0 });
    }
    function paintEpisodes() {
      if (!episodeRow) return;
      episodeRow.row.textContent = '';
      var p = progress();
      episodes.forEach(function (ep, index) {
        var mark = library.episode(item, season, ep.number);
        var watched = mark && mark.duration > 0 && mark.position >= mark.duration * 0.95;
        var card = wide({ title: ep.title, image: ep.still || item.backdrop, kicker: 'Episode ' + ep.number,
          sub: [ep.runtime ? ep.runtime + 'm' : '', resumable(mark) ? minutes(mark.duration - mark.position) + ' left' : watched ? 'Watched' : '']
            .filter(Boolean).join(' · '),
          progress: mark && mark.duration ? mark.position / mark.duration : 0,
          run: function () { ctx.play(item, null, { season: season, episode: ep.number }); } });
        card.dataset.episode = ep.number;
        if (p && p.season === season && p.episode === ep.number) episodeRow.last = index;
        episodeRow.row.appendChild(card);
      });
      buildRows();
    }
    function loadSeason(number, focusRow) {
      var token = ++revision;
      season = number; episodes = [];
      if (pills) Array.prototype.forEach.call(pills.children, function (pill) {
        pill.classList.toggle('tvPillOn', Number(pill.dataset.season) === number);
      });
      if (!episodeRow) {
        episodeRow = section('Episodes');
        below.insertBefore(episodeRow.el, similarRow ? similarRow.el : null);
      }
      episodeRow.last = 0;
      episodeRow.row.textContent = '';
      episodeRow.row.appendChild(el('span', 'tvRowNote', 'Loading episodes…'));
      buildRows();
      function next(pageNumber) {
        return api('episodes', { id: item.id, season: number, page: pageNumber }).then(function (result) {
          if (token !== revision || !ctx.isOpen()) return;
          episodes = episodes.concat(result.episodes || []);
          if (result.more && pageNumber < 20) return next(pageNumber + 1);
        });
      }
      next(1).then(function () {
        if (token !== revision || !ctx.isOpen()) return;
        paintEpisodes();
        if (!episodes.length) episodeRow.row.appendChild(el('span', 'tvRowNote', 'No episodes are listed for this season.'));
        if (focusRow && episodeRow.row.firstChild && episodeRow.row.firstChild.classList.contains('f')) A.setFocus(episodeRow.row.firstChild);
      }).catch(function () {
        if (token !== revision || !ctx.isOpen()) return;
        episodeRow.row.textContent = '';
        var retry = action('Try again', 'refresh', function () { loadSeason(number, true); });
        episodeRow.row.appendChild(retry);
        buildRows();
      });
    }
    function render() {
      below.textContent = ''; pills = null; episodeRow = null; similarRow = null;
      spot.show(Object.assign({}, item, details.title, { anime: item.anime }), kind(item), details);
      if (item.type === 'tv') {
        var seasons = details.seasons || [];
        if (seasons.length > 1) {
          pills = el('div', 'tvPills');
          seasons.forEach(function (s) {
            var pill = button('tvPill', s.name || 'Season ' + s.number, function () { if (s.number !== season) loadSeason(s.number); });
            pill.dataset.season = s.number;
            pills.appendChild(pill);
          });
          below.appendChild(pills);
        }
        var p = progress();
        var start = p && seasons.some(function (s) { return s.number === p.season; }) ? p.season : firstSeason();
        if (seasons.length) loadSeason(start);
      }
      if (details.similar && details.similar.length) {
        similarRow = section('More like this');
        details.similar.forEach(function (other) {
          similarRow.row.appendChild(poster(other, function () { ctx.openTitle(Object.assign({}, other, { anime: item.anime })); }));
        });
        below.appendChild(similarRow.el);
      }
      below.appendChild(el('div', 'tvRowsEnd tvRowsEndShort'));
      buildRows();
    }
    view.onFocus = function (node, keyed) { view.track(node, keyed); };
    view.update = function (refocus) {
      spot.show(spot.item() || item, kind(item), details);
      var focusedEpisode = episodeRow && episodeRow.row.contains(A.S.focus) && A.S.focus.dataset.episode;
      var leftEpisode = view.leftFrom && view.leftFrom.dataset && view.leftFrom.dataset.episode;
      if (!episodes.length) return;
      paintEpisodes();
      var again = episodeRow && (focusedEpisode || leftEpisode) &&
        episodeRow.row.querySelector('[data-episode="' + (focusedEpisode || leftEpisode) + '"]');
      if (again && leftEpisode && !focusedEpisode) view.leftFrom = again;
      if (again && focusedEpisode && refocus) A.setFocus(again);
    };
    view.libraryChanged = function () { spot.refreshSave(); };
    view.reload = function (force) {
      var token = ++revision;
      api('title', { id: item.id, type: item.type, refresh: !!force }).then(function (result) {
        if (token !== revision || !ctx.isOpen()) return;
        details = result;
        var focusIndex = view.rowAt(A.S.focus);
        render();
        if (focusIndex && focusIndex.row === 0) A.setFocus(spot.play);
      }).catch(function (err) {
        if (token !== revision || !ctx.isOpen() || details) return;
        var retry = failure(below, err, function () { view.reload(true); });
        view.rows = [{ nodes: Array.prototype.slice.call(spot.buttons.children), top: true, last: 0 }, { nodes: [retry] }];
      });
    };
    view.rows = [{ nodes: Array.prototype.slice.call(spot.buttons.children), top: true, last: 0 }];
    view.reload(false);
    return view;
  }

  // Search with the on-screen keyboard; results follow the typing.
  function searchPage(ctx) {
    var view = { el: el('div', 'tvView tvPlain tvSearchView') }, text = '', timer = 0, revision = 0, popular = null;
    view.el.appendChild(el('h1', 'tvPageTitle', 'Search'));
    var layout = el('div', 'tvSearchLayout'), side = el('div', 'tvSearchSide'), results = el('div', 'tvSearchResults');
    var field = button('tvSearchField', undefined, function () {});
    var fieldText = el('span', 'tvSearchText');
    field.appendChild(icon('search')); field.appendChild(fieldText);
    var keys = el('div', 'tvKeys');
    'abcdefghijklmnopqrstuvwxyz1234567890'.split('').forEach(function (c) {
      keys.appendChild(button('tvKey', c, function () { type(c); }));
    });
    var space = button('tvKey tvKeyWide', 'Space', function () { type(' '); });
    var erase = button('tvKey tvKeyWide', undefined, function () { type('\b'); });
    erase.appendChild(icon('erase')); erase.setAttribute('aria-label', 'Delete');
    var clear = button('tvKey tvKeyWide', 'Clear', function () { type(null); });
    keys.appendChild(space); keys.appendChild(erase); keys.appendChild(clear);
    side.appendChild(field); side.appendChild(keys);
    side.appendChild(el('p', 'tvSearchHint', 'Type with the keys above or the remote’s keyboard.'));
    var heading = el('h2', 'tvRowTitle'), grid = el('div', 'tvGrid');
    results.appendChild(heading); results.appendChild(grid);
    layout.appendChild(side); layout.appendChild(results);
    view.el.appendChild(layout);
    view.scroller = results;
    function paintField() {
      fieldText.textContent = text || 'Search movies and shows';
      field.classList.toggle('tvSearchEmpty', !text);
    }
    function type(c) {
      var before = text;
      text = c === null ? '' : c === '\b' ? text.slice(0, -1) : (text + c).slice(0, 60);
      if (text === before) return;
      paintField();
      clearTimeout(timer);
      timer = setTimeout(run, text.trim() ? 420 : 0);
    }
    view.onChar = function (c) { if (c === '\b' || /^[\w ]$/.test(c)) type(c === '\b' ? '\b' : c.toLowerCase()); };
    function show(title, list) {
      heading.textContent = title;
      grid.textContent = '';
      list.forEach(function (item) { grid.appendChild(poster(item, function () { ctx.openTitle(item); })); });
      if (!list.length) grid.appendChild(el('p', 'tvEmpty', 'No titles match “' + text.trim() + '”.'));
      results.scrollTop = 0;
    }
    function run(force) {
      var query = text.trim(), token = ++revision;
      if (!query) {
        if (popular) return show('Popular right now', popular);
        heading.textContent = 'Popular right now';
        return api('home', force ? { refresh: true } : undefined).then(function (home) {
          var seen = new Set();
          popular = (home.hero || []).concat.apply(home.hero || [], (home.rails || []).map(function (rail) { return rail.items; }))
            .filter(function (item) { var key = item.type + ':' + item.id; if (seen.has(key)) return false; seen.add(key); return true; })
            .slice(0, 30);
          if (token === revision && ctx.isOpen()) show('Popular right now', popular);
        }).catch(function () {});
      }
      heading.textContent = 'Searching for “' + query + '”…';
      api('search', { query: query }).then(function (result) {
        if (token === revision && ctx.isOpen()) show('Results for “' + query + '”', result.items || []);
      }).catch(function (err) {
        if (token !== revision || !ctx.isOpen()) return;
        heading.textContent = errorText(err);
        grid.textContent = '';
      });
    }
    view.first = function () { return keys.firstChild; };
    view.move = function (dir) {
      var focus = A.S.focus;
      var target = nearest(Array.prototype.slice.call(view.el.querySelectorAll('.f')), focus, dir);
      if (!target) return dir !== 'left';
      A.setFocus(target);
      return true;
    };
    view.onFocus = function (node, keyed) { if (keyed && results.contains(node)) revealDown(results, node, 40); };
    view.reload = function (force) { if (!text.trim()) popular = null; run(force); };
    paintField();
    run(false);
    return view;
  }

  // The watchlist: saved titles, newest first.
  function watchlistPage(ctx) {
    var view = { el: el('div', 'tvView tvPlain tvWatchlistView') };
    view.el.appendChild(el('h1', 'tvPageTitle', 'Watchlist'));
    var body = el('div', 'tvGridWrap');
    view.el.appendChild(body);
    view.scroller = body;
    function render() {
      body.textContent = '';
      var list = library.watchlist();
      if (!list.length) {
        var box = el('div', 'tvMessage');
        box.appendChild(el('p', 'tvEmpty', 'Nothing here yet. Open any movie or show and choose Watchlist to keep it here.'));
        var row = el('div', 'tvBtnRow');
        row.appendChild(action('Browse movies', 'movie', function () { ctx.openRoot('movie'); }));
        row.appendChild(action('Browse shows', 'tv', function () { ctx.openRoot('tv'); }));
        box.appendChild(row); body.appendChild(box);
        return;
      }
      var grid = el('div', 'tvGrid');
      list.forEach(function (item) { grid.appendChild(poster(item, function () { ctx.openTitle(item); })); });
      body.appendChild(grid);
    }
    view.first = function () { return body.querySelector('.f'); };
    view.move = function (dir) {
      var target = nearest(Array.prototype.slice.call(body.querySelectorAll('.f')), A.S.focus, dir);
      if (!target) return dir !== 'left';
      A.setFocus(target);
      return true;
    };
    view.onFocus = function (node, keyed) { if (keyed) revealDown(body, node, 40); };
    view.update = view.reload = function () {
      var had = A.S.focus && body.contains(A.S.focus);
      render();
      if (had) { var first = view.first(); if (first) A.setFocus(first); }
    };
    view.libraryChanged = function () { if (!view.el.contains(A.S.focus)) render(); };
    render();
    return view;
  }

  /* ------------------------------------------------------------ playback from the catalog */
  function playTitle(ctx, item, episode) {
    // After playback, the page under the player redraws its progress and keeps the same card focused.
    function closed() {
      setTimeout(function () {
        // A following episode may already be playing on top; its own close redraws the page.
        var view = ctx.isOpen() && A.topLayer() === ctx.layer && ctx.current();
        if (view && view.update) view.update(true);
      }, 0);
    }
    if (item.type !== 'tv') {
      var p = library.progress(item);
      return play(item.title, { type: 'movie', id: item.id }, null,
        { item: item, resumeAt: resumable(p) ? p.position : 0, onClose: closed });
    }
    var season = episode ? episode.season : null, number = episode ? episode.episode : null;
    if (season === null) {
      var saved = library.progress(item);
      season = saved ? saved.season : 1; number = saved ? saved.episode : 1;
    }
    // Load the season's episode list so Next episode and the following episode's position work.
    var list = [];
    function fetchPage(pageNumber) {
      return api('episodes', { id: item.id, season: season, page: pageNumber }).then(function (result) {
        list = list.concat(result.episodes || []);
        if (result.more && pageNumber < 20 && !list.some(function (ep) { return ep.number > number; })) return fetchPage(pageNumber + 1);
      });
    }
    function start(index) {
      var ep = list[index] || { number: number, title: '' };
      var mark = library.episode(item, season, ep.number);
      var following = list[index + 1];
      play(item.title + ' · ' + episodeCode(season, ep.number) + (ep.title ? ' · ' + ep.title : ''),
        { type: 'tv', id: item.id, season: season, episode: ep.number },
        following ? function () { start(index + 1); } : null,
        { item: item, episodeTitle: ep.title, resumeAt: resumable(mark) ? mark.position : 0, onClose: closed,
          next: following ? { season: season, episode: following.number, title: following.title } : null });
    }
    fetchPage(1).catch(function () {}).then(function () {
      var index = list.findIndex(function (ep) { return ep.number === number; });
      if (index < 0) { list = [{ number: number, title: '' }]; index = 0; }
      start(index);
    });
  }

  A.hooks.watched = function () { open(); };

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
    var audioPreference = '', activeRendition = null, triedServers = new Set();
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
      // Exposed for checks: the opened resolution and audio.
      box.dataset.quality = source.quality || '';
      box.dataset.audio = activeRendition ? (activeRendition.language || activeRendition.label || '') : 'stream';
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
      }).then(function (retry) { resolving = false; if (retry) nextSource(); });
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


})();
