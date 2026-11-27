/* Aurora launcher for LG webOS */
(function () {
  'use strict';

  var API = 'http://127.0.0.1:7777';
  var K = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, ESC: 27, BKSP: 8 };
  var PITCH = 155, START_X = 44, EDGE = 44, VIEW_W = 1920;
  var LONG_MS = 550, PICK_COLS = 8;

  var S = {
    apps: {}, all: [], dock: [], focus: 0,
    mode: 'dock',            // dock | menu | move | picker | fireworks
    menuItems: [], menuSel: 0, pickSel: 0,
    okDown: false, longTimer: 0, mouseTimer: 0, dockOffset: 0
  };
  var tiles = {};
  var $ = function (id) { return document.getElementById(id); };

  /* ------------------------------------------------------------ helpers */
  function api(path, body) {
    var ctl = window.AbortController ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, 8000);
    return fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl ? ctl.signal : undefined
    }).then(function (r) { clearTimeout(t); return r.json(); });
  }
  function store(k, v) { try { localStorage.setItem('aurora.' + k, JSON.stringify(v)); } catch (e) {} }
  function load(k, d) { try { var v = localStorage.getItem('aurora.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }

  var toastT = 0;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastT); toastT = setTimeout(function () { t.classList.add('hidden'); }, 2200);
  }
  function hint(msg) {
    var h = $('hint');
    if (!msg) return h.classList.add('hidden');
    h.textContent = msg; h.classList.remove('hidden');
  }
  function iconURL(a) {
    if (!a || !a.icon) return '';
    if (a.icon.indexOf('/icon?') === 0) return API + a.icon;        // served by aurorad (rooted)
    if (a.icon.charAt(0) === '/') return 'file://' + a.icon;         // direct path (no root)
    return a.icon;
  }

  /* ------------------------------------------------------------ direct luna (works without root) */
  var bridges = [];
  function luna(uri, params) {
    return new Promise(function (resolve) {
      var b;
      try { b = new PalmServiceBridge(); } catch (e) { return resolve({ returnValue: false, errorText: 'no PalmServiceBridge' }); }
      bridges.push(b);
      var done = false, t = setTimeout(function () { finish({ returnValue: false, errorText: 'timeout' }); }, 8000);
      function finish(r) {
        if (done) return; done = true; clearTimeout(t);
        var i = bridges.indexOf(b); if (i >= 0) bridges.splice(i, 1);
        resolve(r);
      }
      b.onservicecallback = function (msg) { try { finish(JSON.parse(msg)); } catch (e) { finish({ returnValue: false }); } };
      b.call(uri, JSON.stringify(params || {}));
    });
  }
  var SELF = 'com.aurora.launcher';
  function mapApp(a) {
    var ic = a.extraLargeIcon || a.largeIcon || a.icon || '';
    if (ic && ic.charAt(0) !== '/' && a.folderPath) ic = a.folderPath + '/' + ic;
    return { id: a.id, title: a.title || a.id, icon: ic, color: a.iconColor || a.bgColor || '', system: !!a.systemApp };
  }
  function directApps() {
    return luna('luna://com.webos.applicationManager/listLaunchPoints', {}).then(function (r) {
      if (r.returnValue !== false && r.launchPoints) return r.launchPoints;
      return luna('luna://com.webos.applicationManager/listApps', {}).then(function (r2) {
        if (r2.returnValue === false || !r2.apps) throw new Error(r2.errorText || 'listApps denied');
        return r2.apps.filter(function (a) { return a.visible !== false; });
      });
    }).then(function (list) {
      var seen = {};
      return list.map(mapApp).filter(function (a) {
        if (a.id === SELF || seen[a.id]) return false; seen[a.id] = 1; return true;
      }).sort(function (a, b) { return a.title.localeCompare(b.title); });
    });
  }
  var PREFERRED = ['YouTube', 'Nuvio', 'Stremio', 'CSWeb', 'Jellyfin', 'Netflix', 'Prime Video', 'ZEE5', 'JioHotstar', 'Glasshouse', 'SysDVR', 'Homebrew'];
  function defaultDock(apps) {
    var dock = [];
    PREFERRED.forEach(function (t) {
      var a = apps.filter(function (x) { return x.title.toLowerCase().indexOf(t.toLowerCase()) === 0; })[0];
      if (a && dock.indexOf(a.id) < 0) dock.push(a.id);
    });
    if (!dock.length) apps.filter(function (a) { return !a.system; }).slice(0, 12).forEach(function (a) { dock.push(a.id); });
    return dock;
  }
  function directWallpaper() {
    var today = new Date().toISOString().slice(0, 10), c = load('bing', null);
    if (c && c.day === today) return Promise.resolve(c);
    return fetch('https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=en-IN')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var img = j.images[0];
        var w = { day: today, url: 'https://www.bing.com' + img.urlbase + '_UHD.jpg', copyright: img.copyright || '' };
        store('bing', w); return w;
      })
      .catch(function () {
        // Bing's JSON has no CORS header; this mirror redirects straight to today's Bing image
        return { day: today, url: 'https://bing.biturl.top/?resolution=UHD&format=image&index=0&mkt=en-IN&d=' + today, copyright: '' };
      });
  }

  /* ------------------------------------------------------------ clock */
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var lastMin = -1;
  function tick() {
    var d = new Date();
    if (d.getMinutes() !== lastMin) {
      lastMin = d.getMinutes();
      var h = d.getHours(), h12 = h % 12 || 12;
      $('hm').textContent = h12 + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
      $('ampm').textContent = h < 12 ? 'AM' : 'PM';
      $('date').textContent = DAYS[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    }
    setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  }

  /* ------------------------------------------------------------ weather */
  var SVG = function (p) { return '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg>'; };
  var ICONS = {
    moon: SVG('<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>'),
    sun: SVG('<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>'),
    cloud: SVG('<path d="M7 18h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 18z"/>'),
    rain: SVG('<path d="M7 15h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 15z"/><path d="M9 18l-1 2.5M13 18l-1 2.5M17 18l-1 2.5"/>'),
    storm: SVG('<path d="M7 15h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 15z"/><path d="M12.5 15l-2 3.5h3l-2 3.5"/>'),
    fog: SVG('<path d="M4 9h16M3 13h18M5 17h14"/>'),
    snow: SVG('<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/>')
  };
  function wx(code, day) {
    if (code === 0) return ['Clear', day ? 'sun' : 'moon'];
    if (code <= 2) return [code === 1 ? 'Mainly clear' : 'Partly cloudy', day ? 'sun' : 'moon'];
    if (code === 3) return ['Cloudy', 'cloud'];
    if (code === 45 || code === 48) return ['Fog', 'fog'];
    if (code >= 51 && code <= 57) return ['Drizzle', 'rain'];
    if (code >= 61 && code <= 67) return ['Rain', 'rain'];
    if (code >= 71 && code <= 77) return ['Snow', 'snow'];
    if (code >= 80 && code <= 82) return ['Showers', 'rain'];
    if (code === 85 || code === 86) return ['Snow showers', 'snow'];
    if (code >= 95) return ['Thunderstorm', 'storm'];
    return ['', 'cloud'];
  }
  var weatherCfg = load('weatherCfg', { city: 'Kanpur', lat: 26.4499, lon: 80.3319 });
  function showWeather(w) {
    if (!w) return;
    $('wIcon').innerHTML = ICONS[w.icon] || '';
    $('wText').textContent = w.text;
    $('weather').classList.remove('hide');
  }
  function updateWeather() {
    var c = weatherCfg;
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + c.lat + '&longitude=' + c.lon +
      '&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1';
    fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      var cur = j.current, d = j.daily, x = wx(cur.weather_code, cur.is_day);
      var w = {
        icon: x[1],
        text: c.city + ' · ' + Math.round(cur.temperature_2m) + '° ' + x[0] +
          ' · H ' + Math.round(d.temperature_2m_max[0]) + '° L ' + Math.round(d.temperature_2m_min[0]) + '°'
      };
      store('weather', w); showWeather(w);
    }).catch(function () {});
  }

  /* ------------------------------------------------------------ wallpaper */
  var wpFront = 'wpA', wpCurrent = load('wpUrl', '');
  function setWallpaper(url, instant) {
    if (!url || url === wpCurrent && !instant) return;
    var img = new Image();
    img.onload = function () {
      var back = wpFront === 'wpA' ? 'wpB' : 'wpA';
      $(back).style.backgroundImage = 'url("' + url + '")';
      requestAnimationFrame(function () {
        $(back).classList.add('on');
        $(wpFront).classList.remove('on');
        wpFront = back;
      });
      wpCurrent = url; store('wpUrl', url);
    };
    img.src = url;
  }
  function updateWallpaper() {
    api('/wallpaper').then(function (j) {
      if (!j.url) throw new Error('none');
      setWallpaper(API + j.url);
      $('credit').textContent = j.copyright || '';
    }).catch(function () {
      return directWallpaper().then(function (w) {
        setWallpaper(w.url); $('credit').textContent = w.copyright;
      });
    }).catch(function () {});
  }

  /* ------------------------------------------------------------ dock */
  function makeTile(id) {
    var a = S.apps[id] || { id: id, title: id };
    var t = document.createElement('div');
    t.className = 'tile';
    var face = document.createElement('div'); face.className = 'face';
    if (a.color) face.style.background = a.color;
    var src = iconURL(a);
    if (src) {
      var img = document.createElement('img'); img.src = src; img.alt = '';
      img.onerror = function () { img.remove(); face.innerHTML = '<span class="letter">' + (a.title || '?').charAt(0) + '</span>'; };
      face.appendChild(img);
    } else face.innerHTML = '<span class="letter">' + (a.title || '?').charAt(0) + '</span>';
    var label = document.createElement('div'); label.className = 'label'; label.textContent = a.title;
    t.appendChild(face); t.appendChild(label);

    t.addEventListener('mouseenter', function () {
      if (S.mode !== 'dock') return;
      var i = S.dock.indexOf(id); if (i >= 0 && i !== S.focus) { S.focus = i; layout(); }
    });
    t.addEventListener('mousedown', function (e) {
      if (S.mode !== 'dock' || e.button !== 0) return;
      clearTimeout(S.mouseTimer);
      S.mouseTimer = setTimeout(function () { S.mouseTimer = 0; openMenu(); }, LONG_MS);
    });
    t.addEventListener('mouseup', function () {
      if (S.mode !== 'dock' || !S.mouseTimer) return;
      clearTimeout(S.mouseTimer); S.mouseTimer = 0; launchFocused();
    });
    t.addEventListener('mouseleave', function () { clearTimeout(S.mouseTimer); S.mouseTimer = 0; });
    return t;
  }

  function renderDock() {
    var dock = $('dock');
    Object.keys(tiles).forEach(function (id) {
      if (S.dock.indexOf(id) < 0) { tiles[id].remove(); delete tiles[id]; }
    });
    S.dock.forEach(function (id, i) {
      if (!tiles[id]) {
        var t = makeTile(id);
        t.classList.add('enter');
        t.style.transform = 'translateX(' + (START_X + i * PITCH) + 'px) translateY(30px)';
        dock.appendChild(t); tiles[id] = t;
        void t.offsetWidth; // reflow so the entrance animates
        t.classList.remove('enter');
      }
    });
    if (S.focus >= S.dock.length) S.focus = Math.max(0, S.dock.length - 1);
    layout();
    if (!S.dock.length) hint('Your dock is empty · press OK to add apps');
    else if (S.mode === 'dock') hint('');
  }

  function layout() {
    S.dock.forEach(function (id, i) {
      var t = tiles[id]; if (!t) return;
      t.style.transform = 'translateX(' + (START_X + i * PITCH) + 'px)';
      t.classList.toggle('focus', i === S.focus && S.mode !== 'picker');
    });
    var x = START_X + S.focus * PITCH;
    var off = S.dockOffset;
    if (x + off < EDGE + 20) off = EDGE + 20 - x;
    if (x + off + PITCH > VIEW_W - EDGE) off = VIEW_W - EDGE - PITCH - x;
    S.dockOffset = Math.min(0, off);
    $('dock').style.transform = 'translateX(' + S.dockOffset + 'px)';
  }

  function saveDock() {
    store('dock', S.dock);
    if (!direct) api('/dock', { dock: S.dock }).catch(function () {});
  }

  function launch(id) {
    var viaLuna = function () {
      return luna('luna://com.webos.applicationManager/launch', { id: id }).then(function (r) {
        if (r.returnValue === false) toast('Could not open ' + ((S.apps[id] || {}).title || id));
      });
    };
    if (direct) return viaLuna();
    api('/launch', { id: id }).catch(viaLuna);
  }
  function launchFocused() {
    var id = S.dock[S.focus]; if (!id) return openPicker();
    var face = tiles[id].querySelector('.face');
    face.animate && face.animate([{ transform: 'scale(1.17)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1.17)' }],
      { duration: 260, easing: 'ease-out' });
    launch(id);
  }

  /* ------------------------------------------------------------ menu */
  var MI = {
    open: SVG('<path d="M8 5l11 7-11 7z"/>'),
    move: SVG('<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>'),
    remove: SVG('<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>'),
    add: SVG('<path d="M12 5v14M5 12h14"/>')
  };
  function openMenu() {
    var id = S.dock[S.focus]; if (!id) return openPicker();
    var a = S.apps[id] || { title: id };
    S.menuItems = [
      { k: 'open', t: 'Open' },
      { k: 'move', t: 'Move' },
      { k: 'remove', t: 'Remove from dock' },
      { k: 'add', t: 'Add apps…' }
    ];
    S.menuSel = 0; S.mode = 'menu';
    var m = $('menu');
    m.innerHTML = '<div class="mtitle">' + escapeHTML(a.title) + '</div>' + S.menuItems.map(function (it, i) {
      return '<div class="mi" data-i="' + i + '">' + MI[it.k] + '<span>' + it.t + '</span></div>';
    }).join('');
    Array.prototype.forEach.call(m.querySelectorAll('.mi'), function (el) {
      el.addEventListener('mouseenter', function () { S.menuSel = +el.dataset.i; paintMenu(); });
      el.addEventListener('click', function () { S.menuSel = +el.dataset.i; menuPick(); });
    });
    var x = START_X + S.focus * PITCH + S.dockOffset + 66 - 150;
    m.style.left = Math.max(30, Math.min(VIEW_W - 330, x)) + 'px';
    paintMenu();
    m.classList.remove('hidden');
  }
  function paintMenu() {
    Array.prototype.forEach.call($('menu').querySelectorAll('.mi'), function (el, i) { el.classList.toggle('sel', i === S.menuSel); });
  }
  function closeMenu() { $('menu').classList.add('hidden'); S.mode = 'dock'; }
  function menuPick() {
    var k = S.menuItems[S.menuSel].k, id = S.dock[S.focus];
    closeMenu();
    if (k === 'open') launchFocused();
    else if (k === 'move') {
      S.mode = 'move'; tiles[id].classList.add('moving');
      hint('◀ ▶  move   ·   OK  place');
    } else if (k === 'remove') {
      var title = (S.apps[id] || {}).title || id;
      S.dock.splice(S.focus, 1); saveDock(); renderDock(); toast('Removed ' + title);
    } else if (k === 'add') openPicker();
  }
  function escapeHTML(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function moveBy(d) {
    var i = S.focus, j = i + d;
    if (j < 0 || j >= S.dock.length) return;
    var tmp = S.dock[i]; S.dock[i] = S.dock[j]; S.dock[j] = tmp;
    S.focus = j; layout();
  }
  function endMove() {
    var id = S.dock[S.focus]; if (tiles[id]) tiles[id].classList.remove('moving');
    S.mode = 'dock'; hint(''); saveDock();
  }

  /* ------------------------------------------------------------ picker */
  function openPicker() {
    S.mode = 'picker'; S.pickSel = 0; hint('');
    var g = $('pickerGrid'); g.innerHTML = '';
    S.all.forEach(function (a, i) {
      var el = document.createElement('div'); el.className = 'pi'; el.dataset.i = i;
      var src = iconURL(a);
      el.innerHTML = '<div class="face"' + (a.color ? ' style="background:' + escapeHTML(a.color) + '"' : '') + '>' +
        (src ? '<img src="' + src + '" alt="">' : '<span class="letter">' + escapeHTML(a.title.charAt(0)) + '</span>') +
        '</div><div class="check">✓</div><div class="label">' + escapeHTML(a.title) + '</div>';
      el.addEventListener('mouseenter', function () { S.pickSel = i; paintPicker(); });
      el.addEventListener('click', function () { S.pickSel = i; togglePick(); });
      g.appendChild(el);
    });
    paintPicker();
    $('picker').classList.remove('hidden');
    layout();
  }
  function paintPicker() {
    var els = $('pickerGrid').children;
    for (var i = 0; i < els.length; i++) {
      els[i].classList.toggle('sel', i === S.pickSel);
      els[i].classList.toggle('in', S.dock.indexOf(S.all[i].id) >= 0);
    }
    var sel = els[S.pickSel];
    if (sel) {
      var g = $('pickerGrid'), top = sel.offsetTop - g.offsetTop;
      if (top < g.scrollTop + 10) g.scrollTop = top - 20;
      else if (top + 190 > g.scrollTop + g.clientHeight) g.scrollTop = top + 190 - g.clientHeight;
    }
  }
  function togglePick() {
    var a = S.all[S.pickSel]; if (!a) return;
    var i = S.dock.indexOf(a.id);
    if (i >= 0) S.dock.splice(i, 1); else S.dock.push(a.id);
    paintPicker();
  }
  function closePicker() {
    $('picker').classList.add('hidden'); S.mode = 'dock';
    saveDock(); renderDock();
  }

  /* ------------------------------------------------------------ fireworks */
  function startFireworks() { S.mode = 'fireworks'; closeOverlays(); window.Fireworks.start(); }
  function stopFireworks() { window.Fireworks.stop(); if (S.mode === 'fireworks') S.mode = 'dock'; }
  function closeOverlays() {
    $('menu').classList.add('hidden'); $('picker').classList.add('hidden'); hint('');
    Object.keys(tiles).forEach(function (id) { tiles[id].classList.remove('moving'); });
  }

  /* ------------------------------------------------------------ input */
  var idleT = 0;
  function poke() {
    document.body.classList.remove('idle');
    clearTimeout(idleT); idleT = setTimeout(function () { document.body.classList.add('idle'); }, 20000);
  }

  document.addEventListener('keydown', function (e) {
    poke();
    var k = e.keyCode;
    if (S.mode === 'fireworks') { e.preventDefault(); stopFireworks(); S.okDown = k === K.OK; return; }
    if (k === K.OK) {
      e.preventDefault();
      if (S.okDown) return;              // auto-repeat while held
      S.okDown = true;
      if (S.mode === 'dock') {
        clearTimeout(S.longTimer);
        S.longTimer = setTimeout(function () { S.longTimer = 0; openMenu(); }, LONG_MS);
      } else if (S.mode === 'menu') menuPick();
      else if (S.mode === 'move') endMove();
      else if (S.mode === 'picker') togglePick();
      return;
    }
    var back = k === K.BACK || k === K.ESC || k === K.BKSP;
    if (back) e.preventDefault();
    switch (S.mode) {
      case 'dock':
        if (k === K.LEFT && S.focus > 0) { S.focus--; layout(); }
        else if (k === K.RIGHT && S.focus < S.dock.length - 1) { S.focus++; layout(); }
        break;
      case 'menu':
        if (k === K.UP) { S.menuSel = (S.menuSel + S.menuItems.length - 1) % S.menuItems.length; paintMenu(); }
        else if (k === K.DOWN) { S.menuSel = (S.menuSel + 1) % S.menuItems.length; paintMenu(); }
        else if (back || k === K.LEFT || k === K.RIGHT) closeMenu();
        break;
      case 'move':
        if (k === K.LEFT) moveBy(-1);
        else if (k === K.RIGHT) moveBy(1);
        else if (back) endMove();
        break;
      case 'picker':
        var n = S.all.length, p = S.pickSel;
        if (k === K.LEFT) p = Math.max(0, p - 1);
        else if (k === K.RIGHT) p = Math.min(n - 1, p + 1);
        else if (k === K.UP) p = p - PICK_COLS >= 0 ? p - PICK_COLS : p;
        else if (k === K.DOWN) p = Math.min(n - 1, p + PICK_COLS);
        else if (back) return closePicker();
        if (p !== S.pickSel) { S.pickSel = p; paintPicker(); }
        break;
    }
  });
  document.addEventListener('keyup', function (e) {
    if (e.keyCode !== K.OK) return;
    S.okDown = false;
    if (S.mode === 'dock' && S.longTimer) { clearTimeout(S.longTimer); S.longTimer = 0; launchFocused(); }
  });
  document.addEventListener('mousemove', poke);
  document.addEventListener('mousedown', function (e) {
    poke();
    if (S.mode === 'fireworks') { stopFireworks(); return; }
    if (S.mode === 'menu' && !$('menu').contains(e.target)) closeMenu();
  });
  document.addEventListener('wheel', function (e) {
    poke();
    if (S.mode === 'dock') {
      if (e.deltaY > 0 && S.focus < S.dock.length - 1) S.focus++;
      else if (e.deltaY < 0 && S.focus > 0) S.focus--;
      layout();
    } else if (S.mode === 'picker') {
      $('pickerGrid').scrollTop += e.deltaY;
    }
  }, { passive: true });

  /* ------------------------------------------------------------ data */
  var direct = false;
  function fetchAll() {
    return Promise.all([api('/apps'), api('/dock'), api('/config').catch(function () { return {}; })])
      .then(function (r) { direct = false; return r; })
      .catch(function () {
        // No root backend: ask webOS directly and keep the dock in localStorage
        return directApps().then(function (apps) {
          direct = true;
          var saved = load('dock', null);
          return [{ apps: apps }, { dock: saved && saved.length ? saved : defaultDock(apps) }, {}];
        });
      });
  }
  function refresh() {
    return fetchAll().then(function (r) {
      var changed = JSON.stringify(r[0].apps || []) !== JSON.stringify(S.all);
      S.all = r[0].apps || [];
      S.apps = {}; S.all.forEach(function (a) { S.apps[a.id] = a; });
      // keep dock entries for installed apps only
      S.dock = (r[1].dock || []).filter(function (id) { return S.apps[id]; });
      store('apps', S.all); store('dock', S.dock);
      if (r[2] && r[2].weather) { weatherCfg = r[2].weather; store('weatherCfg', weatherCfg); }
      // rebuild tiles only when icons/titles changed (keeps it smooth)
      if (changed) Object.keys(tiles).forEach(function (id) { tiles[id].remove(); delete tiles[id]; });
      if (S.mode !== 'picker') renderDock();
    }).catch(function (e) {
      toast('Could not read installed apps: ' + (e && e.message || 'unknown'));
      setTimeout(refresh, 10000);
    });
  }

  function launchParams() {
    try { return JSON.parse((window.PalmSystem && window.PalmSystem.launchParams) || '{}') || {}; } catch (e) { return {}; }
  }
  function handleParams(p) {
    if (p && p.fireworks) startFireworks(); else stopFireworks();
  }
  document.addEventListener('webOSRelaunch', function (e) {
    try { window.PalmSystem && window.PalmSystem.activate(); } catch (x) {}
    handleParams((e && e.detail) || launchParams());
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    closeOverlays(); if (S.mode !== 'fireworks') S.mode = 'dock';
    refresh(); updateWallpaper();
  });

  /* ------------------------------------------------------------ boot */
  S.all = load('apps', []);
  S.all.forEach(function (a) { S.apps[a.id] = a; });
  S.dock = load('dock', []);
  if (wpCurrent) setWallpaper(wpCurrent, true);
  showWeather(load('weather', null));
  if (!load('weather', null)) $('weather').classList.add('hide');
  tick(); poke();
  renderDock();
  refresh().then(updateWeather);
  updateWallpaper();
  setInterval(updateWallpaper, 30 * 60 * 1000);
  setInterval(updateWeather, 20 * 60 * 1000);
  handleParams(launchParams());
})();
