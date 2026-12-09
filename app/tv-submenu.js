/* The TV submenu (launcher TV tab and the standalone Watched app), rebuilt for 2.4.0.
   Layout (unchanged): a left rail, a spotlight over the focused title's art, titled rows, title pages with season pills
   and episode cards, Search with an on-screen keyboard, and a Watchlist.
   Data: Watched's TV API through aurorad (/watched/home, category, title, episodes, search) or, in the standalone app,
   its Luna service; the watchlist and resume positions through aurorad /watched-library.
   Motion: rows and pages slide with composited transforms (no scrollTop/scrollLeft writes), artwork is requested only
   for cards near the screen, and pages already seen open from this session's copy at once. */
(function () {
  'use strict';
  var A = window.Aurora, el = A.el;

  /* ------------------------------------------------------------ theme */
  // Match overall theme: Liquid Glass with the Liquid Glass theme or the Glass Home layout (the launcher's own glass).
  A.hooks.streamingTheme = function (settings) {
    var theme = settings && settings.streamingTheme;
    var base = settings && (settings.overallTheme === 'mylook' ? settings.mylookBase : settings.overallTheme);
    var glassHome = settings && (settings.theme === undefined || settings.theme === 'glass');
    if (['aurora', 'glass', 'cinema'].indexOf(theme) < 0) theme = base === 'glass' || glassHome ? 'glass' : 'aurora';
    document.body.dataset.streamingTheme = theme;
  };
  A.hooks.streamingTheme(A.cfg);

  /* ------------------------------------------------------------ requests */
  function request(action, params) {
    if (A.watchedRequest) return A.watchedRequest(action, params);
    return A.api('/watched/' + action, Object.assign({ localKey: window.auroraLocalKey }, params), 24000);
  }
  function problem(err) {
    var status = err && err.status;
    if (status === 401 || status === 403) return 'Access denied. Check the Watched session and Aurora installation.';
    if (status === 404) return 'This title is no longer available.';
    if (status === 429) return 'Watched is busy. Try again in a moment.';
    return 'Could not reach Watched. Try again.';
  }
  // One copy per key for this session. A request in flight is shared; a forced read replaces the copy.
  var memo = {};
  function remember(key, ttl, load, force) {
    var entry = memo[key];
    if (entry && entry.pending && !force) return entry.pending;
    if (entry && 'value' in entry && !force && Date.now() - entry.at < ttl) return Promise.resolve(entry.value);
    var next = { at: 0 };
    if (entry && 'value' in entry) { next.value = entry.value; next.at = entry.at; }
    next.pending = Promise.resolve().then(load).then(function (value) {
      if (memo[key] === next) { next.value = value; next.at = Date.now(); next.pending = null; }
      return value;
    }, function (err) {
      if (memo[key] === next) { next.pending = null; if (!('value' in next)) delete memo[key]; }
      throw err;
    });
    memo[key] = next;
    return next.pending;
  }
  function known(key) { var entry = memo[key]; return entry && 'value' in entry ? entry.value : null; }
  // Shows known to be anime (from the Anime page): their episode lists include aired episodes TMDB does not list yet.
  var animeShows = {};
  var catalog = {
    // Refresh: forget every copy here and in aurorad, so each page, title and season is read again from Watched.
    forget: function () {
      Object.keys(memo).forEach(function (key) { delete memo[key]; });
      return request('refresh', {}).catch(function () {});
    },
    page: function (id, force) {
      return remember('page:' + id, 5 * 60000, function () {
        var refresh = force ? { refresh: true } : {};
        return id === 'home' ? request('home', force ? refresh : undefined) : request('category', Object.assign({ category: id }, refresh));
      }, force);
    },
    cachedPage: function (id) { return known('page:' + id); },
    pageFresh: function (id) { var entry = memo['page:' + id]; return !!entry && 'value' in entry && Date.now() - entry.at < 5 * 60000; },
    title: function (item, force) {
      return remember('title:' + item.type + ':' + item.id, 10 * 60000, function () {
        return request('title', { id: item.id, type: item.type, refresh: !!force });
      }, force);
    },
    /* One page of a season's episodes. Watched lists 40 a page, oldest first, so a long season (a daily show, a long
       anime) runs to dozens of pages and its newest episodes are on the last one. A copy is kept for 2 minutes, so an
       episode released since shows up when the page is opened again; Refresh reads it at once. */
    episodes: function (id, season, page, force) {
      return remember('episodes:' + id + ':' + season + ':' + page, 2 * 60000, function () {
        return request('episodes', Object.assign({ id: id, season: season, page: page }, animeShows[id] ? { anime: true } : {}));
      }, force).then(function (result) {
        var list = result.episodes || [];
        return { list: list, page: page, per: list.length, total: result.total || 0,
          pages: Math.max(page, result.pages || (result.more ? page + 1 : page)) };
      });
    },
    // The page that holds an episode: a guess from the page size, then a step or two either way.
    locate: function (id, season, number, force) {
      return catalog.episodes(id, season, 1, force).then(function (first) {
        var per = first.per || 40, pages = first.pages, total = first.total;
        function look(at, tries) {
          var list = at.list, index = list.findIndex(function (ep) { return ep.number === number; });
          var found = { list: list, page: at.page, pages: Math.max(pages, at.pages), per: per, total: total, index: index };
          if (index >= 0 || !list.length || tries > 4) return found;
          var step = number < list[0].number ? -1 : number > list[list.length - 1].number ? 1 : 0, next = at.page + step;
          if (!step || next < 1 || next > found.pages) return found;
          return catalog.episodes(id, season, next, force).then(function (more) { return look(more, tries + 1); });
        }
        var guess = Math.min(pages, Math.max(1, Math.ceil(number / per)));
        return guess === 1 ? look(first, 0) : catalog.episodes(id, season, guess, force).then(function (at) { return look(at, 0); });
      });
    },
    // The episode after one (on its page, the next page or the next season with episodes), or null.
    after: function (id, season, number, force) {
      return catalog.locate(id, season, number, force).then(function (at) {
        if (at.index >= 0 && at.list[at.index + 1]) return { season: season, episode: at.list[at.index + 1].number, title: at.list[at.index + 1].title };
        if (at.index >= 0 && at.page < at.pages) return catalog.episodes(id, season, at.page + 1, force).then(function (next) {
          return next.list[0] ? { season: season, episode: next.list[0].number, title: next.list[0].title } : null;
        });
        if (at.index < 0) return null;
        return catalog.title({ id: id, type: 'tv' }).then(function (details) {
          var later = (details.seasons || []).filter(function (s) { return s.number > season && s.count !== 0; })
            .sort(function (a, b) { return a.number - b.number; })[0];
          if (!later) return null;
          return catalog.episodes(id, later.number, 1, force).then(function (next) {
            return next.list[0] ? { season: later.number, episode: next.list[0].number, title: next.list[0].title } : null;
          });
        });
      });
    },
    search: function (query) {
      return remember('search:' + query.toLowerCase(), 2 * 60000, function () { return request('search', { query: query }); });
    }
  };

  /* ------------------------------------------------------------ the library: watchlist and resume positions
     Kept locally and in aurorad (/watched-library), so the launcher's TV tab and the Watched app share them.
     The copy with the newer `updated` stamp wins. The stored format is unchanged from 2.3.0. */
  var library = (function () {
    var STORE = 'aurora.watchedLibrary', URL = 'http://127.0.0.1:7777/watched-library';
    var state = { watchlist: [], progress: [], updated: 0 }, pushing = 0, listeners = [];
    try {
      var saved = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (saved && Array.isArray(saved.watchlist) && Array.isArray(saved.progress)) state = saved;
    } catch (_) { /* nothing saved yet */ }
    function id(item) { return item.type + ':' + item.id; }
    function summary(item) {
      var out = { id: item.id, type: item.type, title: item.title };
      ['poster', 'backdrop', 'logo', 'year', 'overview'].forEach(function (key) { if (item[key]) out[key] = item[key]; });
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
    function commit(local) {
      if (local) state.updated = Date.now();
      try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (_) { /* storage full */ }
      if (local) { clearTimeout(pushing); pushing = setTimeout(function () { remote(state); }, 700); }
      listeners.slice().forEach(function (listener) { listener(); });
    }
    function entry(item) {
      for (var i = 0; i < state.progress.length; i++) {
        var p = state.progress[i];
        if (p.id === item.id && p.type === item.type) return p;
      }
      return null;
    }
    function resumable(mark) {
      return !!mark && mark.duration > 0 && mark.position >= Math.min(20, mark.duration * 0.05) && mark.position < mark.duration * 0.95;
    }
    return {
      resumable: resumable,
      sync: function () {
        return remote().then(function (stored) {
          if (!stored || !Array.isArray(stored.watchlist) || !Array.isArray(stored.progress)) return;
          if (stored.updated > state.updated) { state = stored; commit(false); }
          else if (stored.updated < state.updated) remote(state);
        });
      },
      listen: function (listener) {
        listeners.push(listener);
        return function () { listeners = listeners.filter(function (other) { return other !== listener; }); };
      },
      saved: function (item) { return state.watchlist.some(function (w) { return id(w) === id(item); }); },
      toggle: function (item) {
        var on = !this.saved(item);
        state.watchlist = state.watchlist.filter(function (w) { return id(w) !== id(item); });
        if (on) { var add = summary(item); add.added = Date.now(); state.watchlist.unshift(add); }
        commit(true);
        return on;
      },
      watchlist: function () { return state.watchlist.slice(); },
      progress: entry,
      episode: function (item, season, number) {
        var p = entry(item), mark = p && p.episodes && p.episodes[season + ':' + number];
        return mark ? { position: mark[0], duration: mark[1] } : null;
      },
      record: function (item, target, position, duration, episodeTitle) {
        if (!(duration > 0) || !(position >= 0)) return;
        var p = entry(item);
        if (p) state.progress.splice(state.progress.indexOf(p), 1);
        else p = summary(item);
        state.progress.unshift(p);
        p.position = Math.round(position); p.duration = Math.round(duration); p.updated = Date.now();
        delete p.upNext; delete p.done; delete p.released;
        if (target.type === 'tv') {
          p.season = target.season; p.episode = target.episode;
          if (episodeTitle) p.episodeTitle = episodeTitle; else delete p.episodeTitle;
          p.episodes = p.episodes || {};
          p.episodes[target.season + ':' + target.episode] = [p.position, p.duration];
        }
        state.progress = state.progress.slice(0, 100);
        commit(true);
      },
      // A finished episode moves the show on to the next one; a finished movie leaves Continue watching.
      finish: function (item, target, next) {
        var p = entry(item);
        if (!p) return;
        if (target.type === 'tv' && next) {
          p.season = next.season; p.episode = next.episode; p.episodeTitle = next.title;
          p.position = 0; p.duration = 0; p.upNext = true; p.updated = Date.now(); delete p.released;
        } else p.done = true;
        commit(true);
      },
      continuing: function () {
        return state.progress.filter(function (p) {
          if (p.done && !p.upNext) return false;
          return p.upNext || resumable(p);
        }).slice(0, 20);
      },
      // Shows whose last watched episode is finished (watched in the last 180 days): the ones a newly released
      // episode can bring back to Continue watching.
      caughtUp: function () {
        var since = Date.now() - 180 * 86400000;
        return state.progress.filter(function (p) {
          return p.type === 'tv' && !p.upNext && p.season >= 0 && p.episode >= 1 && (p.updated || 0) > since &&
            (p.done || (p.duration > 0 && p.position >= p.duration * 0.95));
        }).slice(0, 15);
      },
      // A newly released episode: the show moves to the front of Continue watching as "New episode".
      release: function (show, next) {
        var p = entry(show);
        if (!p || p.upNext) return;
        state.progress.splice(state.progress.indexOf(p), 1);
        state.progress.unshift(p);
        p.season = next.season; p.episode = next.episode; p.episodeTitle = next.title || '';
        p.position = 0; p.duration = 0; p.upNext = true; p.released = true; p.updated = Date.now();
        delete p.done;
        commit(true);
      }
    };
  })();
  A.tvLibrary = library;

  /* ------------------------------------------------------------ small parts */
  var GLYPHS = {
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
  function glyph(name) {
    var node = el('span', 'tvIcon');
    node.setAttribute('aria-hidden', 'true');
    node.innerHTML = '<svg viewBox="0 0 24 24">' + GLYPHS[name] + '</svg>';
    return node;
  }
  function control(cls, label, run) {
    var node = A.button(cls, undefined, run);
    if (label) node.setAttribute('aria-label', label);
    return node;
  }
  function pill(label, name, run, extra) {
    var node = control('btn tvBtn' + (extra ? ' ' + extra : ''), '', run);
    var text = el('span', 'tvBtnLabel', label);
    node.appendChild(glyph(name)); node.appendChild(text);
    node.relabel = function (value, symbol) {
      if (text.textContent !== value) text.textContent = value;
      if (symbol && node.dataset.glyph !== symbol) { node.dataset.glyph = symbol; node.replaceChild(glyph(symbol), node.firstChild); }
    };
    node.dataset.glyph = name;
    return node;
  }
  // Artwork waits in data-src until its card is near the screen (see wake()).
  function artwork(src, cls, fallback) {
    var image = el('img', cls);
    image.alt = ''; image.decoding = 'async';
    image.onerror = function () { image.remove(); if (fallback) fallback(); };
    image.dataset.src = src;
    return image;
  }
  function wake(nodes, from, to) {
    for (var i = Math.max(0, from); i < Math.min(nodes.length, to); i++) {
      var images = nodes[i].querySelectorAll('img[data-src]');
      for (var j = 0; j < images.length; j++) { images[j].src = images[j].dataset.src; images[j].removeAttribute('data-src'); }
    }
  }
  function kindOf(item) { return item.anime ? 'Anime' : item.type === 'tv' ? 'Series' : 'Movie'; }
  function genreOf(item) {
    var meta = Array.isArray(item.meta) ? item.meta : [];
    for (var i = 1; i < meta.length; i++) if (typeof meta[i] === 'string' && !/^\d{4}$/.test(meta[i])) return meta[i];
    return '';
  }
  function minutes(seconds) {
    var total = Math.max(1, Math.round(seconds / 60));
    return total >= 60 ? Math.floor(total / 60) + 'h ' + (total % 60) + 'm' : total + 'm';
  }
  function code(season, number) { return 'S' + season + ':E' + number; }
  function sameTitle(a, b) { return !!a && !!b && a.id === b.id && a.type === b.type; }
  function toArray(list) { return Array.prototype.slice.call(list); }
  function offsetIn(node, ancestor) {
    var top = 0;
    while (node && node !== ancestor) { top += node.offsetTop; node = node.offsetParent; }
    return top;
  }
  var stillMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  /* A viewport whose content (track) slides with a transform. reveal() keeps a child in view or puts it at the start;
     nudge() moves by a wheel delta. The transform transition is in streaming.css (.tvTrack, .tvColumn). */
  function slider(viewport, track, axis) {
    var shift = 0, horizontal = axis === 'x';
    // The part of the viewport inside its padding: the padding stays as a margin around the content.
    function span() {
      var style = getComputedStyle(viewport);
      var pad = horizontal ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) :
        parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      return (horizontal ? viewport.clientWidth : viewport.clientHeight) - (pad || 0);
    }
    function limit() {
      return Math.max(0, (horizontal ? track.scrollWidth : track.scrollHeight) - span());
    }
    function apply(next, instant) {
      next = Math.round(Math.max(0, Math.min(limit(), next)));
      if (next === shift && !instant) return;
      shift = next;
      if (instant || stillMotion.matches) track.classList.add('tvInstant');
      track.style.transform = horizontal ? 'translate3d(' + -shift + 'px,0,0)' : 'translate3d(0,' + -shift + 'px,0)';
      if (instant || stillMotion.matches) { void track.offsetWidth; track.classList.remove('tvInstant'); }
    }
    return {
      reveal: function (child, pad, start) {
        var at = horizontal ? child.offsetLeft : offsetIn(child, track);
        var size = horizontal ? child.offsetWidth : child.offsetHeight, view = span();
        if (start) return apply(at - pad);
        if (at - pad < shift) apply(at - pad);
        else if (at + size + pad > shift + view) apply(at + size + pad - view);
      },
      nudge: function (delta) { apply(shift + delta); },
      home: function (instant) { apply(0, instant); },
      at: function () { return shift; }
    };
  }

  /* ------------------------------------------------------------ cards and rows */
  // A short note over the submenu (Watchlist changes, Refresh); the shell puts it on screen.
  var notify = function () {};
  // Holding OK (or the pointer) on a title adds it to the Watchlist or takes it off; a saved title wears a bookmark.
  function paintSaved(card) {
    var on = !!card.item && library.saved(card.item);
    if (card.classList.contains('tvSaved') !== on) card.classList.toggle('tvSaved', on);
  }
  function keepOnHold(card, item) {
    card.item = item;
    card.hold = function () {
      var on = library.toggle(item);
      notify(on ? 'Added to Watchlist' : 'Removed from Watchlist', item.title, on ? 'check' : 'watchlist');
    };
    paintSaved(card);
  }
  function posterCard(item, run, rank) {
    var card = control('tvCard', item.title + (item.year ? ' (' + item.year + ')' : ''), run);
    if (item.anime) animeShows[item.id] = true;
    function initials() { card.insertBefore(el('span', 'tvCardFallback', item.title), card.firstChild); }
    if (item.poster) card.appendChild(artwork(item.poster, 'tvCardImg', initials)); else initials();
    if (rank) card.appendChild(el('span', 'tvRank', String(rank)));
    card.appendChild(glyph('watchlist')).classList.add('tvSavedMark');
    keepOnHold(card, item);
    return card;
  }
  function wideCard(o) {
    var card = control('tvWide' + (o.small ? ' tvWideSmall' : ''), (o.kicker ? o.kicker + ': ' : '') + o.title, o.run);
    var frame = el('span', 'tvWideArt');
    function initials() { frame.insertBefore(el('span', 'tvWideInitials', o.title.slice(0, 2).toUpperCase()), frame.firstChild); }
    if (o.image) frame.appendChild(artwork(o.image, 'tvWideImg', initials)); else initials();
    if (o.progress > 0) {
      var bar = el('span', 'tvProgress'), fill = el('span', 'tvProgressFill');
      fill.style.width = Math.max(2, Math.min(100, o.progress * 100)).toFixed(1) + '%';
      bar.appendChild(fill); frame.appendChild(bar);
    }
    if (o.item) frame.appendChild(glyph('watchlist')).classList.add('tvSavedMark');
    card.appendChild(frame);
    if (o.item) keepOnHold(card, o.item);
    if (o.kicker) card.appendChild(el('span', 'tvWideKicker', o.kicker));
    card.appendChild(el('span', 'tvWideTitle', o.title));
    if (o.sub) card.appendChild(el('span', 'tvWideSub', o.sub));
    return card;
  }
  // A titled row: a clipped viewport with a track of cards that slides sideways.
  function makeRow(title, cards, extra) {
    var section = el('section', 'tvSection'), viewport = el('div', 'tvRow'), track = el('div', 'tvTrack');
    if (title) section.appendChild(el('h2', 'tvRowTitle', title));
    cards.forEach(function (card) { track.appendChild(card); });
    viewport.appendChild(track); section.appendChild(viewport);
    var row = Object.assign({ el: section, title: title, nodes: cards, last: 0, near: false,
      slide: slider(viewport, track, 'x'), track: track }, extra || {});
    return row;
  }
  // The spotlight's row of buttons counts as the first row of a page.
  function buttonRow(nodes) { return { nodes: nodes, last: 0, top: true }; }

  /* Row navigation for a page: Up and Down move between rows and remember each row's column; Left and Right move
     within a row. Rows near the focused one load their artwork. */
  function rowsOf(page) {
    page.rows = [];
    page.locate = function (node) {
      for (var r = 0; r < page.rows.length; r++) {
        var c = page.rows[r].nodes.indexOf(node);
        if (c >= 0) return { row: r, col: c };
      }
      return null;
    };
    page.move = function (dir) {
      var at = page.locate(A.S.focus);
      if (!at) { var first = page.first(); if (first) A.setFocus(first); return true; }
      var row = page.rows[at.row];
      if (dir === 'left' || dir === 'right') {
        var next = row.nodes[at.col + (dir === 'left' ? -1 : 1)];
        if (next) { A.setFocus(next); return true; }
        return dir === 'right';
      }
      var step = dir === 'up' ? -1 : 1, index = at.row + step;
      while (page.rows[index] && !page.rows[index].nodes.length) index += step;
      var target = page.rows[index];
      if (target) A.setFocus(target.nodes[Math.min(target.last || 0, target.nodes.length - 1)]);
      return true;
    };
    page.follow = function (node, keyed) {
      var at = page.locate(node);
      if (!at) return null;
      var row = page.rows[at.row];
      row.last = at.col;
      if (row.slide) {
        row.slide.reveal(node, 72);
        wake(row.nodes, at.col - 2, at.col + 9);
      }
      for (var r = at.row - 1; r <= at.row + 2; r++) {
        var near = page.rows[r];
        if (near && near.slide && !near.near) { near.near = true; wake(near.nodes, 0, 10); }
      }
      if (keyed && page.column) {
        if (row.top) page.column.home();
        else if (row.el) page.column.reveal(row.el, page.rowOffset || 0, true);
      }
      return row;
    };
  }
  function wakeVisibleRows(page, count) {
    page.rows.slice(0, count).forEach(function (row) {
      if (row.slide && !row.near) { row.near = true; wake(row.nodes, 0, 10); }
    });
  }
  function geometric(nodes, from, dir) {
    var a = from.getBoundingClientRect(), best = null, score = Infinity;
    var horizontal = dir === 'left' || dir === 'right', sign = dir === 'left' || dir === 'up' ? -1 : 1;
    nodes.forEach(function (node) {
      if (node === from || !node.offsetParent) return;
      var b = node.getBoundingClientRect();
      var dx = (b.left + b.right - a.left - a.right) / 2, dy = (b.top + b.bottom - a.top - a.bottom) / 2;
      var ahead = (horizontal ? dx : dy) * sign, across = Math.abs(horizontal ? dy : dx);
      if (ahead <= 4) return;
      var distance = ahead + across * (horizontal ? 3 : 1.4);
      if (distance < score) { score = distance; best = node; }
    });
    return best;
  }
  function repaintSaved(page) { toArray(page.el.querySelectorAll('.tvCard, .tvWide')).forEach(paintSaved); }
  function message(container, text, retryLabel, retry) {
    container.textContent = '';
    var box = el('div', 'tvMessage');
    box.appendChild(el('p', 'tvEmpty', text));
    var again = retry ? pill(retryLabel, 'refresh', retry) : null;
    if (again) box.appendChild(again);
    container.appendChild(box);
    return again;
  }

  /* ------------------------------------------------------------ the spotlight */
  function spotlight(shell, page, options) {
    var hero = el('div', 'tvHero'), kicker = el('span', 'tvKicker'), heading = el('h1', 'tvTitleArt');
    var facts = el('div', 'tvMeta'), overview = el('p', 'tvOverview'), credits = el('p', 'tvSubline');
    var actions = el('div', 'tvBtnRow'), shown = null, label = '', details = null, logoToken = 0;
    [kicker, heading, facts, overview, credits, actions].forEach(function (part) { hero.appendChild(part); });
    credits.hidden = true;
    var play = pill('Play', 'play', function () { if (shown) options.play(shown); }, 'tvPrimary');
    var more = options.more ? pill('More info', 'info', function () { if (shown) shell.openTitle(shown); }) : null;
    var keep = pill('Watchlist', 'plus', function () { if (shown) { library.toggle(shown); paintKeep(); } });
    actions.appendChild(play); if (more) actions.appendChild(more); actions.appendChild(keep);
    function paintKeep() {
      var on = !!shown && library.saved(shown);
      keep.relabel(on ? 'In watchlist' : 'Watchlist', on ? 'check' : 'plus');
      keep.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    function title(item) {
      var token = ++logoToken, name = el('span', 'tvTitleText', item.title);
      heading.textContent = '';
      heading.setAttribute('aria-label', item.title);
      if (!item.logo) { heading.appendChild(name); return; }
      var logo = el('img', 'tvTitleLogo');
      logo.alt = item.title; logo.decoding = 'async';
      logo.onerror = function () { if (token === logoToken) { logo.remove(); heading.appendChild(name); } };
      logo.src = item.logo;
      heading.appendChild(logo);
    }
    function paintFacts(list) {
      facts.textContent = '';
      list.filter(Boolean).forEach(function (fact) {
        facts.appendChild(el('span', 'tvMetaItem' + (fact.rating ? ' tvMetaRating' : ''), fact.rating ? '★ ' + fact.rating : fact));
      });
    }
    return {
      el: hero, play: play, buttons: function () { return toArray(actions.children); },
      item: function () { return shown; },
      show: function (item, newLabel, newDetails) {
        var same = sameTitle(shown, item);
        if (newLabel !== undefined) label = newLabel;
        if (newDetails !== undefined) details = newDetails;
        else if (!same) details = null;
        if (!same || newDetails) title(item);
        shown = item;
        actions.hidden = false;
        kicker.textContent = label || kindOf(item);
        var rating = details && details.rating;
        paintFacts(details ? [item.year, details.extent, /^\d+(\.\d+)?$/.test(rating || '') ? { rating: rating } : rating, details.genre] :
          [item.year, kindOf(item), genreOf(item)]);
        overview.textContent = item.overview || '';
        overview.hidden = !item.overview;
        var people = details && details.credits && details.credits.join('  ·  ');
        credits.textContent = people || ''; credits.hidden = !people;
        if (options.label) play.relabel(options.label(item), 'play');
        paintKeep();
        shell.backdrop(page, item.backdrop || '');
      },
      refreshKeep: paintKeep,
      notice: function (text) {
        shown = null; logoToken++;
        actions.hidden = true; kicker.textContent = ''; heading.textContent = ''; facts.textContent = '';
        overview.hidden = !text; overview.textContent = text || ''; credits.hidden = true;
      }
    };
  }

  // What Play says for a title, from the saved progress.
  function playLabel(item, fallbackSeason) {
    var p = library.progress(item);
    if (item.type === 'tv') {
      if (p && (p.upNext || library.resumable(p))) return (p.upNext ? 'Play ' : 'Resume ') + code(p.season, p.episode);
      return fallbackSeason ? 'Play ' + code(fallbackSeason, 1) : 'Play';
    }
    return library.resumable(p) ? 'Resume' : 'Play';
  }

  /* ------------------------------------------------------------ pages */
  var SECTIONS = [
    { id: 'home', label: 'Home', glyph: 'home' },
    { id: 'search', label: 'Search', glyph: 'search' },
    { id: 'movie', label: 'Movies', glyph: 'movie' },
    { id: 'tv', label: 'Shows', glyph: 'tv' },
    { id: 'anime', label: 'Anime', glyph: 'anime' },
    { id: 'watchlist', label: 'Watchlist', glyph: 'watchlist' }
  ];
  function sectionLabel(id) {
    for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].id === id) return SECTIONS[i].label;
    return '';
  }

  // Home, Movies, Shows and Anime: a spotlight that follows the focused title, with titled rows below.
  function browsePage(shell, id) {
    var page = { el: el('div', 'tvView tvBrowse'), loading: true, section: id }, revision = 0, settle = 0, dwell = 0;
    var top = el('section', 'tvSpot'), viewport = el('div', 'tvRows'), column = el('div', 'tvColumn');
    viewport.appendChild(column); page.el.appendChild(top); page.el.appendChild(viewport);
    page.column = slider(viewport, column, 'y');
    page.wheel = function (delta) { page.column.nudge(delta); };
    var label = sectionLabel(id), continueRow = null, data = null;
    var spot = spotlight(shell, page, { more: true, play: function (item) { shell.play(item); },
      label: function (item) { return playLabel(item); } });
    top.appendChild(spot.el);
    rowsOf(page);
    page.first = function () { return spot.item() && !spot.el.hidden ? spot.play : column.querySelector('.f'); };
    function continueCards() {
      if (id !== 'home') return [];
      return library.continuing().map(function (p) {
        var episodic = p.type === 'tv', note = p.episodeTitle ? ' · ' + p.episodeTitle : '';
        return wideCard({ title: p.title, image: p.backdrop || p.poster, kicker: episodic ? code(p.season, p.episode) : 'Movie',
          sub: p.upNext ? (p.released ? 'New episode' : 'Up next') + note : minutes(p.duration - p.position) + ' left' + note,
          progress: p.upNext ? 0 : p.position / p.duration, item: p, run: function () { shell.play(p); } });
      });
    }
    function render(result) {
      data = result;
      column.textContent = '';
      page.column.home(true);
      page.rows = [buttonRow(spot.buttons())];
      var heroes = result.hero && result.hero.length ? result.hero : [];
      var rails = result.rails && result.rails.length ? result.rails :
        result.items && result.items.length ? [{ title: label, items: result.items }] : [];
      var featured = heroes[0] || (rails[0] && rails[0].items[0]) || null;
      if (featured) spot.show(featured, id === 'home' ? 'Featured' : label);
      else spot.notice('Nothing to show right now.');
      var cards = continueCards();
      continueRow = cards.length ? makeRow('Continue watching', cards, { continuing: true }) : null;
      if (continueRow) add(continueRow);
      rails.forEach(function (rail) {
        var title = rail.title || label;
        add(makeRow(title, rail.items.slice(0, 40).map(function (item, index) {
          return posterCard(item, function () { shell.openTitle(item); }, rail.kind === 'top10' && index < 10 ? index + 1 : 0);
        })));
      });
      column.appendChild(el('div', 'tvRowsEnd'));
      wakeVisibleRows(page, 4);
    }
    function add(row) { column.appendChild(row.el); page.rows.push(row); }
    page.onFocus = function (node, keyed) {
      var row = page.follow(node, keyed);
      if (!row || row.top || !node.item) return;
      // Key presses that run through a row update the spotlight once the focus settles.
      clearTimeout(settle); clearTimeout(dwell);
      var item = node.item;
      settle = setTimeout(function () {
        if (A.S.focus !== node) return;
        spot.show(item, row.title);
        if (item.type === 'movie' || item.type === 'tv') dwell = setTimeout(function () {
          if (A.S.focus === node) catalog.title(item).catch(function () {});
        }, 700);
      }, keyed ? 110 : 40);
    };
    // Progress changed (playback closed): rebuild Continue watching and the Play label, keeping the focused card.
    page.update = function (refocus) {
      if (id !== 'home' || !data) { if (spot.item()) spot.show(spot.item()); return; }
      var focused = refocus && continueRow && continueRow.nodes.indexOf(A.S.focus) >= 0 ? A.S.focus.item : null;
      var cards = continueCards(), fresh = cards.length ? makeRow('Continue watching', cards, { continuing: true }) : null;
      var index = continueRow ? page.rows.indexOf(continueRow) : -1;
      if (index >= 0 && fresh) { column.replaceChild(fresh.el, continueRow.el); page.rows[index] = fresh; }
      else if (index >= 0) { continueRow.el.remove(); page.rows.splice(index, 1); }
      else if (fresh) { column.insertBefore(fresh.el, column.firstChild); page.rows.splice(1, 0, fresh); }
      continueRow = fresh;
      if (fresh) { fresh.near = true; wake(fresh.nodes, 0, 10); }
      if (spot.item()) spot.show(spot.item());
      if (focused) {
        var again = fresh && fresh.nodes.filter(function (card) { return sameTitle(card.item, focused); })[0];
        A.setFocus(again || (fresh && fresh.nodes[0]) || spot.play);
      }
    };
    page.libraryChanged = function () { spot.refreshKeep(); repaintSaved(page); };
    page.reload = function (force) {
      var token = ++revision, hadFocus = page.el.contains(A.S.focus);
      // A page seen earlier in this session opens from its copy at once; an older copy is read again behind it.
      var copy = !force && !data && catalog.cachedPage(id);
      if (copy) { render(copy); page.loading = false; if (catalog.pageFresh(id)) return; }
      else if (!data) { spot.notice('Loading…'); column.textContent = ''; page.rows = [buttonRow([])]; page.loading = true; }
      catalog.page(id, force).then(function (result) {
        if (token !== revision || !shell.open()) return;
        page.loading = false;
        if (result === data) return;
        // A fresh copy behind a shown one replaces it only while nothing below the spotlight has the focus.
        if (copy && page.rows.some(function (row) { return !row.top && row.nodes.indexOf(A.S.focus) >= 0; })) return;
        render(result);
        if (hadFocus || !force) shell.ready(page);
      }).catch(function (err) {
        if (token !== revision || !shell.open()) return;
        page.loading = false;
        if (data) return;
        spot.notice('');
        var retry = message(column, problem(err), 'Try again', function () { page.reload(true); });
        page.rows = [{ nodes: [retry], last: 0 }];
        shell.ready(page);
      });
    };
    page.destroy = function () { clearTimeout(settle); clearTimeout(dwell); revision++; };
    page.reload(false);
    return page;
  }

  // A title page: facts, Play or Resume, season pills, episode cards and More like this.
  function titlePage(shell, item) {
    if (item.anime) animeShows[item.id] = true;
    var page = { el: el('div', 'tvView tvTitle'), rowOffset: 28 }, revision = 0, seasonToken = 0;
    var viewport = el('div', 'tvPage'), column = el('div', 'tvColumn'), below = el('div', 'tvBelow');
    var end = el('div', 'tvRowsEnd tvRowsEndShort');
    var details = null, season = null, episodes = [], pills = null, ranges = null, episodeRow = null, similarRow = null;
    var shownPage = 0;
    var spot = spotlight(shell, page, { play: start, label: function () { return playLabel(item, firstSeason()); } });
    spot.el.classList.add('tvHeroTall');
    column.appendChild(spot.el); column.appendChild(below); viewport.appendChild(column); page.el.appendChild(viewport);
    page.column = slider(viewport, column, 'y');
    page.wheel = function (delta) { page.column.nudge(delta); };
    rowsOf(page);
    page.first = function () { return spot.play; };
    page.rows = [buttonRow(spot.buttons())];
    spot.show(item, kindOf(item));
    function firstSeason() {
      var list = details && details.seasons || [], real = list.filter(function (s) { return s.number > 0 && s.count !== 0; });
      return (real[0] || list[0] || { number: 1 }).number;
    }
    function start() {
      if (item.type !== 'tv') return shell.play(item);
      var p = library.progress(item);
      if (p && (p.upNext || library.resumable(p))) return shell.play(item, { season: p.season, episode: p.episode });
      shell.play(item, { season: firstSeason(), episode: 1 });
    }
    function layoutRows() {
      page.rows = [buttonRow(spot.buttons())];
      if (pills) page.rows.push(pills);
      if (ranges) page.rows.push(ranges);
      if (episodeRow) page.rows.push(episodeRow);
      if (similarRow) page.rows.push(similarRow);
    }
    function episodeCards() {
      var p = library.progress(item), focusAt = 0;
      var cards = episodes.map(function (ep, index) {
        var mark = library.episode(item, season, ep.number);
        var watched = mark && mark.duration > 0 && mark.position >= mark.duration * 0.95;
        var card = wideCard({ title: ep.title, image: ep.still || item.backdrop, kicker: 'Episode ' + ep.number,
          sub: [ep.aired && !mark ? 'New' : '', ep.runtime ? ep.runtime + 'm' : '',
            library.resumable(mark) ? minutes(mark.duration - mark.position) + ' left' : watched ? 'Watched' : '']
            .filter(Boolean).join(' · '),
          progress: mark && mark.duration ? mark.position / mark.duration : 0,
          run: function () { shell.play(item, { season: season, episode: ep.number }); } });
        card.dataset.episode = ep.number;
        if (p && p.season === season && p.episode === ep.number) focusAt = index;
        return card;
      });
      return { cards: cards, focusAt: focusAt };
    }
    function showEpisodes(note) {
      var built = episodes.length ? episodeCards() : { cards: [], focusAt: 0 };
      var fresh = makeRow('Episodes', built.cards);
      fresh.last = built.focusAt;
      if (note) fresh.track.appendChild(el('span', 'tvRowNote', note));
      if (episodeRow) below.replaceChild(fresh.el, episodeRow.el);
      else below.insertBefore(fresh.el, similarRow ? similarRow.el : end);
      episodeRow = fresh;
      layoutRows();
      fresh.near = true;
      wake(fresh.nodes, built.focusAt - 2, built.focusAt + 8);
      if (built.cards.length) fresh.slide.reveal(built.cards[built.focusAt], 72);
      return fresh;
    }
    /* A long season is read one page (40 episodes) at a time: range pills under the season pills choose the page,
       and the season opens on the page with the episode in progress (otherwise the first page). */
    function showRanges(at) {
      var count = at ? at.pages : 0;
      if (count <= 1) { if (ranges) { ranges.el.remove(); ranges = null; layoutRows(); } return; }
      var per = at.per || 40, nodes = [];
      for (var i = 1; i <= count; i++) {
        var from = (i - 1) * per + 1, to = i === count && at.total ? Math.max(from, at.total) : i * per;
        var node = control('tvPill tvRangePill', 'Episodes ' + from + ' to ' + to, choosePage.bind(null, i));
        node.textContent = from + '–' + to;
        node.dataset.page = i;
        nodes.push(node);
      }
      var fresh = makeRow('', nodes, { top: true });
      fresh.el.classList.add('tvPills', 'tvRanges');
      if (ranges) below.replaceChild(fresh.el, ranges.el);
      else below.insertBefore(fresh.el, episodeRow ? episodeRow.el : similarRow ? similarRow.el : end);
      ranges = fresh;
      markRange(at.page);
      layoutRows();
    }
    function markRange(number) {
      shownPage = number;
      if (!ranges) return;
      ranges.nodes.forEach(function (node, index) {
        var on = Number(node.dataset.page) === number;
        node.classList.toggle('tvPillOn', on);
        if (on) { ranges.last = index; ranges.slide.reveal(node, 72); }
      });
    }
    function showPage(token, at, focusRow) {
      if (token !== seasonToken || !shell.open()) return;
      episodes = at.list;
      markRange(at.page);
      var row = showEpisodes(at.list.length ? '' : 'No episodes are listed for this season.');
      if (focusRow && row.nodes.length) A.setFocus(row.nodes[row.last]);
    }
    function failed(token, retryRun, focusRow) {
      if (token !== seasonToken || !shell.open()) return;
      var row = showEpisodes('');
      var retry = pill('Try again', 'refresh', retryRun);
      row.track.appendChild(retry); row.nodes.push(retry);
      if (focusRow) A.setFocus(retry);
    }
    function choosePage(number) {
      if (number === shownPage && episodes.length) return;
      var token = ++seasonToken;
      episodes = [];
      markRange(number);
      showEpisodes('Loading episodes…');
      catalog.episodes(item.id, season, number).then(function (at) { showPage(token, at, false); },
        function () { failed(token, function () { choosePage(number); }, true); });
    }
    function loadSeason(number, focusRow, force, keepPage) {
      var token = ++seasonToken;
      season = number; episodes = []; shownPage = 0;
      if (pills) pills.nodes.forEach(function (node) { node.classList.toggle('tvPillOn', Number(node.dataset.season) === number); });
      showEpisodes('Loading episodes…');
      var p = library.progress(item), want = p && p.season === number ? p.episode : 0;
      var read = keepPage > 1 ? catalog.episodes(item.id, number, 1, force).then(function (first) {
        return catalog.episodes(item.id, number, Math.min(keepPage, first.pages), force).then(function (at) {
          return Object.assign(at, { pages: Math.max(first.pages, at.pages), per: first.per, total: first.total });
        });
      }) : want ? catalog.locate(item.id, number, want, force) : catalog.episodes(item.id, number, 1, force);
      read.then(function (at) {
        if (token !== seasonToken || !shell.open()) return;
        showRanges(at);
        showPage(token, at, focusRow);
      }, function () {
        if (token !== seasonToken) return;
        showRanges(null);
        failed(token, function () { loadSeason(number, true, true); }, focusRow);
      });
    }
    function render(force) {
      var keepSeason = season, keepPage = shownPage;
      below.textContent = ''; pills = null; ranges = null; episodeRow = null; similarRow = null;
      below.appendChild(end);
      spot.show(Object.assign({}, item, details.title, { anime: item.anime }), kindOf(item), details);
      if (item.type === 'tv') {
        var seasons = details.seasons || [];
        if (seasons.length > 1) {
          // Season pills sit just under the spotlight, which stays in view while they have the focus.
          pills = makeRow('', seasons.map(function (s) {
            var node = control('tvPill', s.name || 'Season ' + s.number, function () { if (s.number !== season) loadSeason(s.number, false, false); });
            node.textContent = s.name || 'Season ' + s.number;
            node.dataset.season = s.number;
            return node;
          }), { top: true });
          pills.el.classList.add('tvPills');
          below.insertBefore(pills.el, end);
        }
        var p = library.progress(item), has = function (n) { return seasons.some(function (s) { return s.number === n; }); };
        // Refresh keeps the season and episode page on screen; otherwise the season in progress, or the first.
        var kept = force && keepSeason !== null && has(keepSeason);
        var opening = kept ? keepSeason : p && has(p.season) ? p.season : firstSeason();
        if (pills) pills.last = Math.max(0, seasons.findIndex(function (s) { return s.number === opening; }));
        if (seasons.length) loadSeason(opening, false, force, kept ? keepPage : 0);
      }
      if (details.similar && details.similar.length) {
        similarRow = makeRow('More like this', details.similar.map(function (other) {
          return posterCard(other, function () { shell.openTitle(Object.assign({}, other, { anime: item.anime })); });
        }));
        below.insertBefore(similarRow.el, end);
      }
      layoutRows();
      if (similarRow) { similarRow.near = true; wake(similarRow.nodes, 0, 8); }
    }
    page.onFocus = function (node, keyed) { page.follow(node, keyed); };
    page.update = function (refocus) {
      spot.show(spot.item() || item);
      if (!episodes.length || !episodeRow) return;
      var focused = episodeRow.nodes.indexOf(A.S.focus) >= 0 && A.S.focus.dataset.episode;
      var left = page.leftFrom && page.leftFrom.dataset && page.leftFrom.dataset.episode;
      var row = showEpisodes('');
      var wanted = focused || left, again = wanted && row.nodes.filter(function (n) { return n.dataset.episode === wanted; })[0];
      if (again) row.last = row.nodes.indexOf(again);
      if (again && left && !focused) page.leftFrom = again;
      if (again && focused && refocus) A.setFocus(again);
    };
    page.libraryChanged = function () { spot.refreshKeep(); repaintSaved(page); };
    page.reload = function (force) {
      var token = ++revision;
      catalog.title(item, force).then(function (result) {
        if (token !== revision || !shell.open()) return;
        var onButtons = page.rows[0].nodes.indexOf(A.S.focus) >= 0;
        details = result;
        render(force);
        if (onButtons) A.setFocus(spot.play);
      }).catch(function (err) {
        if (token !== revision || !shell.open() || details) return;
        var retry = message(below, problem(err), 'Try again', function () { page.reload(true); });
        page.rows = [buttonRow(spot.buttons()), { nodes: [retry], last: 0 }];
      });
    };
    page.destroy = function () { revision++; seasonToken++; };
    page.reload(false);
    return page;
  }

  // Search: the on-screen keyboard on the left, results on the right as you type.
  function searchPage(shell) {
    var page = { el: el('div', 'tvView tvPlain tvSearchView') }, text = '', timer = 0, revision = 0, popular = null;
    page.el.appendChild(el('h1', 'tvPageTitle', 'Search'));
    var layout = el('div', 'tvSearchLayout'), side = el('div', 'tvSearchSide');
    var results = el('div', 'tvSearchResults'), column = el('div', 'tvColumn');
    var field = control('tvSearchField', 'Search text', function () {}), fieldText = el('span', 'tvSearchText');
    field.appendChild(glyph('search')); field.appendChild(fieldText);
    var keys = el('div', 'tvKeys');
    'abcdefghijklmnopqrstuvwxyz1234567890'.split('').forEach(function (c) {
      var key = control('tvKey', c, function () { type(c); });
      key.textContent = c;
      keys.appendChild(key);
    });
    var space = control('tvKey tvKeyWide', 'Space', function () { type(' '); }); space.textContent = 'Space';
    var erase = control('tvKey tvKeyWide', 'Delete', function () { type('\b'); }); erase.appendChild(glyph('erase'));
    var clear = control('tvKey tvKeyWide', 'Clear', function () { type(null); }); clear.textContent = 'Clear';
    [space, erase, clear].forEach(function (key) { keys.appendChild(key); });
    side.appendChild(field); side.appendChild(keys);
    side.appendChild(el('p', 'tvSearchHint', 'Type with the keys above or the remote’s keyboard.'));
    var heading = el('h2', 'tvRowTitle'), grid = el('div', 'tvGrid');
    column.appendChild(heading); column.appendChild(grid); results.appendChild(column);
    layout.appendChild(side); layout.appendChild(results); page.el.appendChild(layout);
    page.column = slider(results, column, 'y');
    page.wheel = function (delta) { page.column.nudge(delta); };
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
      timer = setTimeout(run, text.trim() ? 380 : 0);
    }
    page.onChar = function (c) { if (c === '\b' || /^[\w ]$/.test(c)) type(c === '\b' ? '\b' : c.toLowerCase()); };
    function show(title, list, empty) {
      heading.textContent = title;
      grid.textContent = '';
      var cards = list.map(function (item) { return posterCard(item, function () { shell.openTitle(item); }); });
      cards.forEach(function (card) { grid.appendChild(card); });
      if (!cards.length && empty) grid.appendChild(el('p', 'tvEmpty', empty));
      page.column.home(true);
      wake(cards, 0, 18);
      page.cards = cards;
    }
    function popularTitles(home) {
      var seen = {}, list = (home.hero || []).slice();
      (home.rails || []).forEach(function (rail) { list = list.concat(rail.items || []); });
      return list.filter(function (item) {
        var key = item.type + ':' + item.id;
        if (seen[key]) return false;
        seen[key] = true; return true;
      }).slice(0, 30);
    }
    function run(force) {
      var query = text.trim(), token = ++revision;
      if (!query) {
        if (popular && !force) return show('Popular right now', popular);
        heading.textContent = 'Popular right now';
        catalog.page('home', force).then(function (home) {
          popular = popularTitles(home);
          if (token === revision && shell.open()) show('Popular right now', popular);
        }).catch(function () {});
        return;
      }
      heading.textContent = 'Searching for “' + query + '”…';
      catalog.search(query).then(function (result) {
        if (token === revision && shell.open()) show('Results for “' + query + '”', result.items || [], 'No titles match “' + query + '”.');
      }).catch(function (err) {
        if (token !== revision || !shell.open()) return;
        heading.textContent = problem(err);
        grid.textContent = '';
        page.cards = [];
      });
    }
    page.cards = [];
    page.first = function () { return keys.firstChild; };
    page.move = function (dir) {
      var target = geometric(toArray(page.el.querySelectorAll('.f')), A.S.focus, dir);
      if (!target) return dir !== 'left';
      A.setFocus(target);
      return true;
    };
    page.onFocus = function (node, keyed) {
      var index = page.cards.indexOf(node);
      if (index < 0) return;
      wake(page.cards, index - 6, index + 18);
      if (keyed) page.column.reveal(node, 40);
    };
    page.reload = function (force) { if (!text.trim()) popular = null; run(force); };
    page.destroy = function () { clearTimeout(timer); revision++; };
    paintField();
    run(false);
    return page;
  }

  // The watchlist: saved titles, newest first.
  function watchlistPage(shell) {
    var page = { el: el('div', 'tvView tvPlain tvWatchlistView') };
    page.el.appendChild(el('h1', 'tvPageTitle', 'Watchlist'));
    var viewport = el('div', 'tvGridWrap'), column = el('div', 'tvColumn');
    viewport.appendChild(column); page.el.appendChild(viewport);
    page.column = slider(viewport, column, 'y');
    page.wheel = function (delta) { page.column.nudge(delta); };
    page.cards = [];
    function render() {
      column.textContent = '';
      page.column.home(true);
      var list = library.watchlist();
      if (!list.length) {
        var box = el('div', 'tvMessage'), row = el('div', 'tvBtnRow');
        box.appendChild(el('p', 'tvEmpty', 'Nothing here yet. Hold OK on any title, or choose Watchlist on its page, to keep it here.'));
        row.appendChild(pill('Browse movies', 'movie', function () { shell.openSection('movie'); }));
        row.appendChild(pill('Browse shows', 'tv', function () { shell.openSection('tv'); }));
        box.appendChild(row); column.appendChild(box);
        page.cards = [];
        return;
      }
      var grid = el('div', 'tvGrid');
      page.cards = list.map(function (item) { return posterCard(item, function () { shell.openTitle(item); }); });
      page.cards.forEach(function (card) { grid.appendChild(card); });
      column.appendChild(grid);
      wake(page.cards, 0, 18);
    }
    page.first = function () { return column.querySelector('.f'); };
    page.move = function (dir) {
      var target = geometric(toArray(column.querySelectorAll('.f')), A.S.focus, dir);
      if (!target) return dir !== 'left';
      A.setFocus(target);
      return true;
    };
    page.onFocus = function (node, keyed) {
      var index = page.cards.indexOf(node);
      if (index >= 0) wake(page.cards, index - 6, index + 18);
      if (keyed) page.column.reveal(node, 40);
    };
    page.update = page.reload = function () {
      var had = A.S.focus && column.contains(A.S.focus);
      render();
      if (had) { var first = page.first(); if (first) A.setFocus(first); }
    };
    // A title taken off the list (held OK on it here) leaves; the focus moves to its neighbour.
    page.libraryChanged = function () {
      var index = page.cards.indexOf(A.S.focus), had = page.el.contains(A.S.focus);
      render();
      if (!had) return;
      var next = page.cards[Math.min(Math.max(0, index), page.cards.length - 1)] || page.first() || null;
      if (next) A.setFocus(next); else shell.toRail();
    };
    render();
    return page;
  }

  /* ------------------------------------------------------------ playback from the catalog */
  function playFrom(shell, item, episode) {
    if (!A.watchedPlay) return A.toast && A.toast('The player did not load');
    if (item.anime) animeShows[item.id] = true;
    // After playback, the page under the player redraws its progress and keeps the same card focused.
    function closed() {
      setTimeout(function () {
        // A following episode may already be playing on top; its own close redraws the page.
        var page = shell.open() && A.topLayer() === shell.layer && shell.current();
        if (page && page.update) page.update(true);
      }, 0);
    }
    if (item.type !== 'tv') {
      var p = library.progress(item);
      return A.watchedPlay(item.title, { type: 'movie', id: item.id }, null,
        { item: item, resumeAt: library.resumable(p) ? p.position : 0, onClose: closed });
    }
    var saved = library.progress(item);
    var season = episode ? episode.season : saved ? saved.season : 1, number = episode ? episode.episode : saved ? saved.episode : 1;
    function tag(s) { return function (ep) { return { season: s, number: ep.number, title: ep.title }; }; }
    // The page that holds the episode gives Next episode and the following episode's position.
    catalog.locate(item.id, season, number).catch(function () { return null; }).then(function (at) {
      var found = !!at && at.index >= 0;
      var list = found ? at.list.slice(at.index).map(tag(season)) : [{ season: season, number: number, title: '' }];
      // At the last known episode, the next one: later on its page, the next page or the next season.
      function extend() {
        var last = list[list.length - 1];
        return catalog.after(item.id, last.season, last.number).then(function (next) {
          if (!next) return;
          return catalog.locate(item.id, next.season, next.episode).then(function (where) {
            if (where.index >= 0) list = list.concat(where.list.slice(where.index).map(tag(next.season)));
            else list.push({ season: next.season, number: next.episode, title: next.title });
          });
        }).catch(function () {});
      }
      (function begin(i) {
        (i >= list.length - 1 ? extend() : Promise.resolve()).then(function () {
          if (!shell.open()) return;
          var ep = list[i], mark = library.episode(item, ep.season, ep.number), following = list[i + 1];
          A.watchedPlay(item.title + ' · ' + code(ep.season, ep.number) + (ep.title ? ' · ' + ep.title : ''),
            { type: 'tv', id: item.id, season: ep.season, episode: ep.number },
            following ? function () { begin(i + 1); } : null,
            { item: item, episodeTitle: ep.title, resumeAt: library.resumable(mark) ? mark.position : 0, onClose: closed,
              next: following ? { season: following.season, episode: following.number, title: following.title } : null });
        });
      })(0);
    });
  }

  /* Newly released episodes: a show the viewer has caught up with comes back to Continue watching with the next
     episode once Watched lists it. Checked when the submenu opens (at most every 20 minutes) and on Refresh, one
     show at a time in the background. */
  var releasesChecked = 0;
  function checkReleases(force, changed, done) {
    if (!force && Date.now() - releasesChecked < 20 * 60000) { if (done) done(); return; }
    releasesChecked = Date.now();
    var found = 0;
    library.caughtUp().reduce(function (chain, p) {
      return chain.then(function () {
        if (p.anime) animeShows[p.id] = true;
        return catalog.after(p.id, p.season, p.episode, true).then(function (next) {
          if (next) { library.release(p, next); found++; }
        }, function () {});
      });
    }, Promise.resolve()).then(function () { if (found && changed) changed(); if (done) done(); });
  }

  /* ------------------------------------------------------------ the shell: rail, backdrop and the page stack */
  function open() {
    var box = el('div', 'full watchedPage streamSurface tvShell');
    var backdrop = el('div', 'tvBackdrop'), art = el('img', 'tvBackdropImg'), shade = el('div', 'tvBackdropShade');
    art.alt = ''; art.decoding = 'async'; art.hidden = true;
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.appendChild(art); backdrop.appendChild(shade);
    var main = el('div', 'tvMain'), rail = el('nav', 'tvRail'), railList = el('div', 'tvRailItems');
    rail.setAttribute('aria-label', 'Streaming navigation');
    var mark = el('span', 'streamMark tvRailMark');
    mark.setAttribute('aria-hidden', 'true');
    rail.appendChild(mark); rail.appendChild(railList);
    var banner = el('div', 'tvBanner'), bannerTimer = 0;
    banner.setAttribute('role', 'status');
    box.appendChild(backdrop); box.appendChild(main); box.appendChild(rail); box.appendChild(banner);
    notify = function (title, sub, symbol) {
      banner.textContent = '';
      if (symbol) banner.appendChild(glyph(symbol));
      var words = el('span', 'tvBannerText');
      words.appendChild(el('strong', '', title));
      if (sub) words.appendChild(el('span', '', sub));
      banner.appendChild(words);
      banner.classList.add('shown');
      clearTimeout(bannerTimer);
      bannerTimer = setTimeout(function () { banner.classList.remove('shown'); }, 2600);
    };

    var railNodes = [], stack = [], section = '', keyed = true, layer = null, closed = false, artTimer = 0;
    function railItem(id, label, name, run) {
      var node = control('tvRailItem', label, run);
      node.dataset.section = id;
      node.appendChild(glyph(name));
      node.appendChild(el('span', 'tvRailLabel', label));
      railList.appendChild(node); railNodes.push(node);
      return node;
    }
    SECTIONS.forEach(function (s) { railItem(s.id, s.label, s.glyph, function () { openSection(s.id, true); }); });
    var refreshNode = railItem('refresh', 'Refresh', 'refresh', refresh);
    refreshNode.classList.add('tvRailTool');
    railItem('back', 'Back', 'back', function () { A.popLayer(layer); }).classList.add('tvRailTool');

    function current() { return stack[stack.length - 1]; }
    function railFor() {
      return railNodes.filter(function (node) { return node.dataset.section === section; })[0] || railNodes[0];
    }
    function showArt(src) {
      clearTimeout(artTimer);
      artTimer = setTimeout(function () {
        if (!src) { art.hidden = true; art.removeAttribute('src'); return; }
        if (art.getAttribute('src') === src && !art.hidden) return;
        art.classList.remove('shown');
        art.onload = function () { art.hidden = false; art.classList.add('shown'); };
        art.onerror = function () { art.hidden = true; };
        art.src = src;
      }, keyed ? 160 : 260);
    }
    function reveal(page) {
      stack.forEach(function (other) { other.el.classList.toggle('tvHidden', other !== page); });
      showArt(page.art || '');
      layer.onChar = page.onChar || null;
    }
    function enter(page) {
      var target = page.focus && page.focus.isConnected && page.el.contains(page.focus) ? page.focus : page.first && page.first();
      if (target) A.setFocus(target);
    }
    function discard(page) { if (page.destroy) page.destroy(); page.el.remove(); }
    function push(page) {
      if (current()) current().leftFrom = A.S.focus;
      stack.push(page);
      main.appendChild(page.el);
      reveal(page);
      enter(page);
    }
    function pop() {
      discard(stack.pop());
      var back = current();
      reveal(back);
      repaintSaved(back);
      if (back.update) back.update(false);
      var target = back.leftFrom && back.leftFrom.isConnected ? back.leftFrom : null;
      if (target) A.setFocus(target); else enter(back);
    }
    function openSection(id, fromRail) {
      if (id === section && stack.length === 1) { if (fromRail) enter(current()); return; }
      while (stack.length) discard(stack.pop());
      section = id;
      railNodes.forEach(function (node) { node.setAttribute('aria-current', node.dataset.section === id ? 'page' : 'false'); });
      var page = id === 'search' ? searchPage(shell) : id === 'watchlist' ? watchlistPage(shell) : browsePage(shell, id);
      stack.push(page);
      main.appendChild(page.el);
      reveal(page);
      if (!fromRail || !page.loading) enter(page);
    }
    /* Refresh reads everything again: aurorad and this session forget their copies, the open pages are read again
       (the one on screen first), then Home, Movies, Shows and Anime one after another behind it, the library is synced
       and newly released episodes are looked for. The rail shows Refreshing… until all of it has come back. */
    var refreshing = false;
    function refresh() {
      if (refreshing) return;
      refreshing = true;
      refreshNode.classList.add('tvBusy');
      refreshNode.querySelector('.tvRailLabel').textContent = 'Refreshing…';
      var shown = current();
      catalog.forget().then(function () {
        if (closed) return;
        stack.slice().reverse().forEach(function (page) { if (page.reload) page.reload(true); });
        var visible = shown && shown.section;
        return ['home', 'movie', 'tv', 'anime'].reduce(function (chain, id) {
          return chain.then(function () { if (!closed && id !== visible) return catalog.page(id, true).catch(function () {}); });
        }, Promise.resolve()).then(function () {
          return library.sync().then(function () { return new Promise(function (done) { checkReleases(true, releasesChanged, done); }); });
        });
      }).catch(function () {}).then(function () {
        refreshing = false;
        if (closed) return;
        refreshNode.classList.remove('tvBusy');
        refreshNode.querySelector('.tvRailLabel').textContent = 'Refresh';
        notify('Everything is up to date', 'Home, Movies, Shows, Anime and your library', 'check');
      });
    }
    // A newly released episode joined Continue watching: redraw it unless the player is on top.
    function releasesChanged() {
      var page = !closed && A.topLayer() === layer && current();
      if (page && page.update) page.update(true);
    }

    var shell = {
      backdrop: function (page, src) { page.art = src || ''; if (current() === page) showArt(page.art); },
      openTitle: function (item) { push(titlePage(shell, item)); },
      openSection: function (id) { openSection(id, false); },
      play: function (item, episode) { playFrom(shell, item, episode); },
      // Content that arrives while its rail item still has the focus takes it, as the site does.
      ready: function (page) {
        if (current() === page && (!A.S.focus || !box.contains(A.S.focus) || A.S.focus === railFor())) enter(page);
      },
      current: current,
      toRail: function () { A.setFocus(railFor()); },
      open: function () { return !closed; }
    };

    function onKey(dir) {
      var focus = A.S.focus, page = current();
      keyed = true;
      if (rail.contains(focus)) {
        var index = railNodes.indexOf(focus);
        if (dir === 'up' && railNodes[index - 1]) A.setFocus(railNodes[index - 1]);
        else if (dir === 'down' && railNodes[index + 1]) A.setFocus(railNodes[index + 1]);
        else if (dir === 'right' && page) enter(page);
        return true;
      }
      if (!page || !page.el.contains(focus)) { if (page) enter(page); return true; }
      if (page.move(dir)) return true;
      if (dir === 'left') A.setFocus(railFor());
      return true;
    }
    function onFocus(node) {
      var inRail = rail.contains(node);
      box.classList.toggle('tvRailOpen', inRail);
      if (inRail) return;
      var page = current();
      if (page && page.el.contains(node)) {
        page.focus = node;
        if (page.onFocus) page.onFocus(node, keyed);
      }
    }
    function onBack() {
      if (stack.length > 1) { pop(); return true; }
      if (!rail.contains(A.S.focus)) { A.setFocus(railFor()); return true; }
      if (section !== 'home') { openSection('home', false); A.setFocus(railFor()); return true; }
      return false;
    }
    function keydown() { keyed = true; }
    var pointerX = -1, pointerY = -1;
    function pointer(e) {
      if (e.clientX === pointerX && e.clientY === pointerY) return;
      pointerX = e.clientX; pointerY = e.clientY; keyed = false;
    }
    function wheel(e) {
      var page = current();
      if (!page || !main.contains(e.target)) return;
      var rowEl = e.target.closest('.tvSection'), row = null;
      if (rowEl && page.rows) row = page.rows.filter(function (r) { return r.el === rowEl && r.slide; })[0];
      var sideways = row && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY));
      var delta = sideways ? e.deltaX || e.deltaY : e.deltaY;
      if (!delta) return;
      e.preventDefault();
      keyed = false;
      var scale = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 600 : 1;
      if (sideways) { row.slide.nudge(delta * scale); wake(row.nodes, 0, row.nodes.length); }
      else if (page.wheel) {
        page.wheel(delta * scale);
        if (page.rows) wakeVisibleRows(page, page.rows.length);
        if (page.cards) wake(page.cards, 0, page.cards.length);
      }
    }
    document.addEventListener('keydown', keydown, true);
    document.addEventListener('mousemove', pointer, true);
    box.addEventListener('wheel', wheel, { passive: false });
    var unlisten = library.listen(function () { var page = current(); if (page && page.libraryChanged) page.libraryChanged(); });

    layer = A.pushLayer({ el: box, onKey: onKey, onFocus: onFocus, onBack: onBack, onClose: function () {
      closed = true; clearTimeout(artTimer); clearTimeout(bannerTimer); notify = function () {};
      document.removeEventListener('keydown', keydown, true);
      document.removeEventListener('mousemove', pointer, true);
      unlisten();
      stack.forEach(function (page) { if (page.destroy) page.destroy(); });
    } });
    shell.layer = layer;
    openSection('home', false);
    library.sync().then(function () { checkReleases(false, releasesChanged); });
  }

  A.hooks.watched = function () { open(); };
  // The launcher reads Watched's Home behind its TV header after start, so the submenu opens from this copy at once.
  A.tvPrefetch = function () { return catalog.page('home').catch(function () {}); };
})();
