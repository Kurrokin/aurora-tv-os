/* Aurora launcher for LG webOS */
(function () {
  'use strict';

  var API = 'http://127.0.0.1:7777';
  var K = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, ESC: 27, BKSP: 8 };
  var LONG_MS = 550;
  var PICTURE_MODES = ['standard', 'eco', 'cinema', 'filmMaker', 'game', 'sports', 'vivid'];
  var MODE_NAMES = { standard: 'Standard', eco: 'Eco', cinema: 'Cinema', cinemaHome: 'Cinema Home', cinemaBright: 'Cinema Home', filmMaker: 'Filmmaker',
    game: 'Game Optimizer', sports: 'Sports', vivid: 'Vivid', expert1: 'Expert (Bright space)', expert2: 'Expert (Dark space)' };

  var S = {
    apps: {}, all: [], dock: [],
    view: 'home',            // home | apps | walls | plex
    cc: false,               // control center open
    mode: 'nav',             // nav | menu | move | fireworks
    picking: false,          // apps view: OK adds/removes dock apps
    focus: null,             // focused element
    lastDock: '',            // id of the last focused dock app
    menuItems: [], menuSel: 0, menuAppId: '',
    okDown: false, hold: null, mouseHold: null, swallowClick: 0,
    dockOffset: 0,
    pic: { backlight: NaN, pictureMode: '' },
    walls: { current: '', list: [], rotation: null, refreshing: false },
    inputs: [], logos: {},
    layers: [],              // pop-up screens (panels, search, cinema...), top one has the focus
    theme: 'classic', backHold: 0
  };
  var $ = function (id) { return document.getElementById(id); };
  /* OVERLAY: com.aurora.cc draws Quick Settings, inputs, recents or fireworks over the app already on screen. */
  var OVERLAY = /^com\.aurora\.cc\b/.test((window.PalmSystem && window.PalmSystem.identifier) || '') || /[?&]overlay\b/.test(location.search);
  if (OVERLAY) document.documentElement.classList.add('overlay');
  /* Start-up marks (2.5.5), ms since the page began: sent with "Quick Settings shown" so aurorad's log says where an
     overlay opening spends its time (script start, features.js done, page ready, open request, glass ready, slide). */
  var marks = { main: Math.round(performance.now()) };
  function mark(name) { if (!(name in marks)) marks[name] = Math.round(performance.now()); }
  function endOverlay() { if (OVERLAY) try { window.close(); } catch (e) { /* closed */ } }
  var HOOKS = {};              // filled in by features.js and media.js
  var hook = function (name, a, b) { return HOOKS[name] ? HOOKS[name](a, b) : undefined; };
  var all = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  /* ------------------------------------------------------------ helpers */
  function api(path, body, timeoutMs, keepalive) {
    var ctl = window.AbortController ? new AbortController() : null;
    var t;
    var deadline = new Promise(function (_, reject) {
      t = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error('Aurora request timed out')); }, timeoutMs || 8000);
    });
    var request = fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl ? ctl.signal : undefined,
      keepalive: !!keepalive
    }).then(function (r) {
      if (!r.ok) {
        var error = new Error('Aurora request failed (' + r.status + ')');
        error.status = r.status;
        throw error;
      }
      return r.json();
    });
    return Promise.race([request, deadline]).then(function (r) {
      clearTimeout(t); return r;
    }, function (e) { clearTimeout(t); throw e; });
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
      var done = false, t = setTimeout(function () {
        finish({ returnValue: false, errorText: 'timeout' });
        if (typeof b.cancel === 'function') try { b.cancel(); } catch (e) { /* bridge already closed */ }
      }, 8000);
      function finish(r) {
        if (done) return; done = true; clearTimeout(t);
        var i = bridges.indexOf(b); if (i >= 0) bridges.splice(i, 1);
        resolve(r);
      }
      b.onservicecallback = function (msg) { try { finish(JSON.parse(msg)); } catch (e) { finish({ returnValue: false }); } };
      try { b.call(uri, JSON.stringify(params || {})); }
      catch (e) { finish({ returnValue: false, errorText: e.message }); }
    });
  }
  var SELF = 'com.aurora.launcher';
  var PLEX_APP = 'com.aurora.pcplayer';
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
  function wallpaperDay() {
    var date = new Date();
    if (date.getHours() < 6) date.setDate(date.getDate() - 1);
    return [date.getFullYear(), ('0' + (date.getMonth() + 1)).slice(-2), ('0' + date.getDate()).slice(-2)].join('-');
  }
  function directWallpaper() {
    var today = wallpaperDay(), dayKey = today.replace(/-/g, ''), c = load('bing', null);
    if (c && c.day === today) return Promise.resolve(c);
    return fetch('https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=3&mkt=en-US')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var img = j.images.find(function (row) { return row.startdate <= dayKey; });
        if (!img) throw new Error('The daily wallpaper is unavailable');
        var w = { day: img.startdate.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'),
          url: 'https://www.bing.com' + img.urlbase + '_UHD.jpg', copyright: img.copyright || '' };
        if (img.startdate === dayKey) store('bing', w);
        return w;
      })
      .catch(function () {
        // Bing's JSON has no CORS header; this mirror redirects straight to today's Bing image
        return { day: today, url: 'https://bing.biturl.top/?resolution=UHD&format=image&index=0&mkt=en-US&d=' + today, copyright: '' };
      });
  }

  /* ------------------------------------------------------------ clock */
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var lastMinute = '', clockTimer;
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function tick() {
    var d = new Date();
    var minute = d.toDateString() + ' ' + d.getHours() + ':' + d.getMinutes();
    if (minute !== lastMinute) {
      lastMinute = minute;
      // 24-hour clock (14:05, 09:30)
      var hm = two(d.getHours()) + ':' + two(d.getMinutes());
      $('tTime').textContent = hm;
      $('ccTime').textContent = hm;
      $('ccDate').textContent = DAYS[d.getDay()].slice(0, 3) + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()].slice(0, 3);
      paintClock(d);
    }
    clearTimeout(clockTimer);
    clockTimer = setTimeout(tick, 60000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 5);
  }

  /* A second clock beside the time (launcher settings: Home & header for Home, Quick Settings for the drawer).
     Intl gives the zone's time; a small table with the usual summer-time rules covers a browser without zone data.
     [IANA zone, city, short name, standard offset in minutes, summer-time rule] */
  var CLOCK_ZONES = [
    ['UTC', 'UTC', 'UTC', 0, ''], ['Europe/London', 'London', 'LON', 0, 'eu'], ['Europe/Paris', 'Paris', 'PAR', 60, 'eu'],
    ['Europe/Berlin', 'Berlin', 'BER', 60, 'eu'], ['Europe/Athens', 'Athens', 'ATH', 120, 'eu'],
    ['Asia/Jerusalem', 'Tel Aviv', 'TLV', 120, 'il'], ['Europe/Moscow', 'Moscow', 'MOW', 180, ''],
    ['Asia/Dubai', 'Dubai', 'DXB', 240, ''], ['Asia/Kolkata', 'Delhi', 'DEL', 330, ''], ['Asia/Bangkok', 'Bangkok', 'BKK', 420, ''],
    ['Asia/Singapore', 'Singapore', 'SIN', 480, ''], ['Asia/Hong_Kong', 'Hong Kong', 'HKG', 480, ''],
    ['Asia/Tokyo', 'Tokyo', 'TYO', 540, ''], ['Australia/Sydney', 'Sydney', 'SYD', 600, 'au'],
    ['Pacific/Auckland', 'Auckland', 'AKL', 720, 'nz'], ['Pacific/Honolulu', 'Honolulu', 'HNL', -600, ''],
    ['America/Los_Angeles', 'Los Angeles', 'LA', -480, 'us'], ['America/Denver', 'Denver', 'DEN', -420, 'us'],
    ['America/Chicago', 'Chicago', 'CHI', -360, 'us'], ['America/New_York', 'New York', 'NYC', -300, 'us'],
    ['America/Sao_Paulo', 'São Paulo', 'SAO', -180, '']
  ];
  function clockZone(id) { return CLOCK_ZONES.filter(function (z) { return z[0] === id; })[0] || null; }
  // nth Sunday (n = -1: the last) of a month, at a UTC hour
  function sunday(year, month, n, hour) {
    var d;
    if (n < 0) { d = new Date(Date.UTC(year, month + 1, 0)); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); }
    else { d = new Date(Date.UTC(year, month, 1)); d.setUTCDate(1 + (7 - d.getUTCDay()) % 7 + (n - 1) * 7); }
    return d.getTime() + hour * 3600000;
  }
  function summer(z, t) {
    var y = new Date(t).getUTCFullYear(), off = z[3] / 60;
    switch (z[4]) {
      case 'eu': return t >= sunday(y, 2, -1, 1) && t < sunday(y, 9, -1, 1);
      case 'us': return t >= sunday(y, 2, 2, 2 - off) && t < sunday(y, 10, 1, 1 - off);
      case 'il': return t >= sunday(y, 2, -1, 0) - 2 * 86400000 && t < sunday(y, 9, -1, 2 - off - 1);
      case 'au': return t >= sunday(y, 9, 1, 2 - off) || t < sunday(y, 3, 1, 2 - off);
      case 'nz': return t >= sunday(y, 8, -1, 2 - off) || t < sunday(y, 3, 1, 2 - off);
      default: return false;
    }
  }
  var zoneFormats = {};
  function zoneTime(z, d) {
    try {
      var f = zoneFormats[z[0]] || (zoneFormats[z[0]] = new Intl.DateTimeFormat('en-GB', { timeZone: z[0], hour: '2-digit', minute: '2-digit', hour12: false }));
      var text = f.format(d).replace(/^24/, '00');
      if (/^\d\d:\d\d$/.test(text)) return text;
    } catch (e) { /* no zone data: use the table */ }
    var shifted = new Date(d.getTime() + (z[3] + (summer(z, d.getTime()) ? 60 : 0)) * 60000);
    return two(shifted.getUTCHours()) + ':' + two(shifted.getUTCMinutes());
  }
  function extra(node, text) {
    if (!node) return;
    if (node.textContent !== text) node.textContent = text;
    node.hidden = !text;
  }
  function paintClock(d) {
    var c = (window.Aurora && window.Aurora.cfg) || {}, home = clockZone(c.clockZone), quick = clockZone(c.ccClockZone);
    d = d || new Date();
    extra($('tZone'), home ? home[2] + ' ' + zoneTime(home, d) : '');
    extra($('ccZone'), quick ? quick[1] + ' ' + zoneTime(quick, d) : '');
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
  var weatherCfg = load('weatherCfg', { city: 'London', lat: 51.5074, lon: -0.1278 });
  var WEATHER_REFRESH_MS = 20 * 60 * 1000;
  var weather = load('ccWeather', null), weatherRequest = '';
  function paintTemperature() {
    var matches = weather && weather.lat === weatherCfg.lat && weather.lon === weatherCfg.lon;
    var known = matches && Number.isFinite(weather.temp), c = (window.Aurora && window.Aurora.cfg) || {};
    $('ccTemp').textContent = known ? weather.temp + '°C' : '--°';
    $('ccTemp').hidden = c.ccTemp === false;
    extra($('tTemp'), c.clockTemp && known ? weather.temp + '°' : '');
  }
  function updateWeather() {
    var c = weatherCfg, key = c.lat + ',' + c.lon;
    paintTemperature();
    if (weatherRequest === key || (OVERLAY && weather && weather.lat === c.lat && weather.lon === c.lon &&
        Date.now() - weather.at < WEATHER_REFRESH_MS)) return;
    weatherRequest = key;
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + c.lat + '&longitude=' + c.lon +
      '&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min,wind_gusts_10m_max&timezone=auto&forecast_days=1';
    fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      if (weatherCfg.lat !== c.lat || weatherCfg.lon !== c.lon || !j.current || !Number.isFinite(j.current.temperature_2m)) return;
      var cur = j.current, temp = Math.round(cur.temperature_2m);
      weather = { lat: c.lat, lon: c.lon, temp: temp, at: Date.now() };
      store('ccWeather', weather); paintTemperature();
      if (OVERLAY || !j.daily) return;
      var d = j.daily, x = wx(cur.weather_code, cur.is_day);
      hook('weather', {
        city: c.city, temp: temp, text: x[0], icon: x[1],
        max: Math.round(d.temperature_2m_max[0]), min: Math.round(d.temperature_2m_min[0]),
        gusts: d.wind_gusts_10m_max ? Math.round(d.wind_gusts_10m_max[0]) : 0
      });
    }).catch(function () {}).then(function () { if (weatherRequest === key) weatherRequest = ''; });
  }

  /* ------------------------------------------------------------ HDMI shortcut icons (Aurora's own drawings) */
  var KIND_ICONS = {
    ps5: SVG('<path d="M7.5 7h9c3 0 4.5 3 5 7.500.3 2.5-.7 4-2.2 4-1.300 0-2.2-1.200-3.300-3H8c-1.100 1.800-2 3-3.300 3-1.500 0-2.500-1.500-2.200-4C3 10 4.500 7 7.500 7z"/><path d="M7.5 9.8v3.4M5.800 11.5h3.400"/><path d="M15.2 11.5h.01M17.8 11.5h.01"/>'),
    pc: SVG('<rect x="3" y="4.500" width="18" height="12" rx="1.500"/><path d="M12 16.5v3M8 19.5h8"/>'),
    streamer: SVG('<rect x="3" y="7" width="18" height="10" rx="3"/><path d="M10.5 9.8l4 2.2-4 2.2z"/><path d="M8 20h8"/>'),
    hdmi: SVG('<path d="M3 8h18v4l-3 4H6l-3-4z"/><path d="M7 11.500h10"/>')
  };

  // A cog wheel outline: 8 square teeth (outer radius 9.6) around a rim (radius 7)
  function gear() {
    var d = '', n = 8, R = 9.6, r = 7, half = Math.PI / n * 0.42;
    for (var i = 0; i < n; i++) {
      var a = i * 2 * Math.PI / n, b = a + Math.PI / n;
      [[r, a - half * 1.25], [R, a - half], [R, a + half], [r, a + half * 1.25], [r, b]].forEach(function (p, j) {
        d += (i === 0 && j === 0 ? 'M' : 'L') + (12 + p[0] * Math.cos(p[1])).toFixed(2) + ' ' + (12 + p[0] * Math.sin(p[1])).toFixed(2);
      });
    }
    return d + 'Z';
  }

  /* ------------------------------------------------------------ control-center icons */
  var UI = {
    sliders: SVG('<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>'),
    picture: SVG('<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M9 20.5h6"/>'),
    wifi: SVG('<path d="M3 9.5a13 13 0 0 1 18 0M6.2 13a8.4 8.4 0 0 1 11.6 0M9.4 16.4a3.8 3.8 0 0 1 5.2 0"/><path d="M12 19.5h.01"/>'),
    leaf: SVG('<path d="M5 19C5 10 10 5 20 5c0 10-5 14-12 13M5 19c2-5 5-7 9-9"/>'),
    spark: SVG('<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>'),
    star: SVG('<path d="M12 3l2.7 5.5 6.1.9-4.4 4.2 1 6-5.4-2.8-5.4 2.8 1-6-4.4-4.2 6.1-.9z"/>'),
    image: SVG('<rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M4 17.5l5-5 4 4 3-3 4 4"/>'),
    sun: ICONS.sun,
    moon: ICONS.moon,
    screenOff: SVG('<path d="M12 3v8M7 6.5a8 8 0 1 0 10 0"/>'),
    cinema: SVG('<circle cx="12" cy="12" r="9"/><path d="M10 8.500l6 3.500-6 3.500z"/>'),
    bluetooth: SVG('<path d="M7 7.500l10 9-5 4.500V3l5 4.500-10 9"/>'),
    search: SVG('<circle cx="10.500" cy="10.500" r="6.500"/><path d="M15.500 15.500L21 21"/>'),
    volume: SVG('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.500 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11"/>'),
    soundbar: SVG('<rect x="3" y="8" width="18" height="8" rx="2"/><path d="M7 12h4M16 12h1"/>'),
    recent: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.500 2"/>'),
    user: SVG('<circle cx="12" cy="8.500" r="4"/><path d="M4.500 20c1.500-4 4-5.500 7.500-5.500s6 1.500 7.500 5.500"/>'),
    aurora: SVG('<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="17" r="2"/>'),
    settings: SVG('<path d="' + gear() + '"/><circle cx="12" cy="12" r="3"/>'),
    input: SVG('<path d="M10 4h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8M3 12h11M10.5 8l4 4-4 4"/>'),
    apps: SVG('<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>'),
    walls: SVG('<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M4 17.5l6-6 4 4 2.5-2.5 3.5 3.5"/>'),
    home: SVG('<path d="M4 11l8-7 8 7M6.5 9.5V20h11V9.5"/>'),
    plex: SVG('<path d="M8 4h4.5l5 8-5 8H8l5-8z"/>'),
    play: SVG('<path d="M8 5l11 7-11 7z"/>'),
    remote: SVG('<rect x="7.5" y="2.5" width="9" height="19" rx="4.5"/><circle cx="12" cy="8.5" r="2.2"/><path d="M12 14h.01M12 17h.01"/>'),
    game: SVG('<path d="M7.500 7h9c3 0 4.500 3 5 7.500.3 2.500-.7 4-2.200 4-1.300 0-2.200-1.200-3.300-3H8c-1.100 1.800-2 3-3.300 3-1.500 0-2.500-1.500-2.200-4C3 10 4.500 7 7.500 7z"/><path d="M7.500 9.800v3.400M5.800 11.500h3.400M15.200 11.500h.01M17.800 11.500h.01"/>'),
    sync: SVG('<path d="M20 12a8 8 0 0 1-14.200 5M4 12a8 8 0 0 1 14.200-5"/><path d="M18.500 3v4.200h-4.200M5.500 21v-4.200h4.200"/>'),
    // Glass TV settings: a pane of glass with a highlight and a settings slider
    glassSettings: SVG('<rect x="3.5" y="4" width="17" height="16" rx="4"/><path d="M7 8.5l3-3M7 12l6.5-6.5"/><path d="M7.5 16.2h9"/><circle cx="13" cy="16.2" r="1.6"/>')
  };

  /* ------------------------------------------------------------ wallpaper */
  /* "Liquid glass" without live blur: the wallpaper is blurred once into a small image, and each frosted surface shows
   * the part of it that lies behind it. A live backdrop-filter is recomputed whenever anything inside or behind the
   * surface moves (a focus change, the control center sliding), which the TV's GPU feels; this costs nothing per frame. */
  var glassURL = '';
  function bakeGlass(img) {
    try {
      var c = document.createElement('canvas'); c.width = 320; c.height = 180;
      var g = c.getContext('2d');
      g.filter = 'blur(4px) saturate(1.35)';         // at 1/6 size: roughly a 24 px blur on screen, then smoothed by the upscale
      g.drawImage(img, -10, -10, 340, 200);          // overscan so the blurred edges are not see-through
      glassURL = c.toDataURL('image/jpeg', 0.86);
      document.documentElement.style.setProperty('--glass-img', 'url("' + glassURL + '")');
      document.body.classList.add('bakedGlass');
      placeGlass();
    } catch (e) { document.body.classList.remove('bakedGlass'); }   // a wallpaper without CORS: live blur stays
  }
  /* Over another app or HDMI (the overlay app) there is no wallpaper: aurorad captures the screen just before the overlay
     opens, and that picture is blurred into the glass instead. Without a picture (a protected app captures black, or the
     overlay was opened another way) the graphite glass stays. */
  /* glassReady (2.5.5): Quick Settings over another app slides in once its glass is baked (at most 200 ms after the picture
     was asked for), so the drawer does not repaint while it moves. */
  var glassReady = null;
  function overlayGlass() {
    if (!OVERLAY) return;
    document.body.classList.remove('bakedGlass'); glassURL = '';
    var img = new Image(), asked = Date.now(), done, tries = 0;
    glassReady = new Promise(function (resolve) { done = resolve; setTimeout(resolve, 200); });
    img.crossOrigin = 'anonymous';
    // Opened straight from aurorad (2.5.5), the page can be ahead of the screen picture: ask again for a moment
    img.onerror = function () {
      if (++tries > 5) return done();
      setTimeout(function () { img.src = API + '/glass-shot.jpg?t=' + asked + '-' + tries; }, 60);
    };
    img.onload = function () {
      if (Date.now() - asked > 4000) return done();
      try {                                         // a black picture keeps the graphite glass
        var c = document.createElement('canvas'); c.width = 16; c.height = 9;
        var g = c.getContext('2d'); g.drawImage(img, 0, 0, 16, 9);
        var d = g.getImageData(0, 0, 16, 9).data, sum = 0;
        for (var i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
        if (sum / (d.length / 4) < 6) return done();
      } catch (e) { return done(); }
      bakeGlass(img);
      done();
    };
    img.src = API + '/glass-shot.jpg?t=' + asked;
  }
  // Liquid Glass pop-ups that show the blurred wallpaper (themes.css, "one material everywhere").
  var GLASS_SURFACES = '#layers .glassbg, #layers .panel, #layers .dialog, #layers .settingsCard, #layers .recentsCard, #layers .shelf';
  // Lines each surface's piece of the blurred wallpaper up with what is behind it (positions at rest, not mid-animation)
  // Three layers: the tint colour, the glass tint and the blurred picture (themes.css); only the picture is moved.
  function glassAt(el, x, y) { if (el) el.style.backgroundPosition = '0 0, 0 0, ' + (-Math.round(x)) + 'px ' + (-Math.round(y)) + 'px'; }
  function placeGlass() {
    if (!glassURL) return;
    ['tabs', 'dockBar', 'timePill', 'qsBtn'].forEach(function (id) {
      var el = $(id); if (!el || !el.offsetWidth) return;
      var r = el.getBoundingClientRect(); glassAt(el, r.left, r.top);
    });
    var cc = $('cc');                                 // fixed place on the right; read without its slide-in transform
    glassAt(cc, 1920 - 28 - cc.offsetWidth, 28);
    var menu = $('menu');
    if (menu && !menu.classList.contains('hidden')) glassAt(menu, menu.offsetLeft, menu.offsetTop);
    all('#hdmiRow .hdmi').forEach(function (el) {     // Liquid Glass HDMI shortcuts (Home & header setting)
      var r = el.getBoundingClientRect(); if (r.width) glassAt(el, r.left, r.top);
    });
    // glass inside a view (the PC catalog's library rail): views fill the screen, so the place at rest is the offset in
    // the view, also while the view slides in
    all('.view:not(.hidden) .viewGlass').forEach(function (el) { glassAt(el, el.offsetLeft, el.offsetTop); });
    // pop-up cards may still be on their way in: line up with where they come to rest, not where they are now
    all(GLASS_SURFACES).forEach(function (el) {
      var r = el.getBoundingClientRect(), x = r.left, y = r.top;
      try {
        var t = getComputedStyle(el).transform;
        if (t && t !== 'none' && window.DOMMatrix) { var m = new DOMMatrix(t); x -= m.m41; y -= m.m42; }
      } catch (e) { /* keep the measured place */ }
      glassAt(el, x, y);
    });
  }
  /* wpShown is the picture really on screen (set only once it has loaded). A load that fails (the backend not up yet at
   * start, the network down) is tried again after 5 s, 10 s, 20 s... up to every 2 minutes, so the wallpaper always ends up
   * on screen; before, a failed first load left the plain background until the next day. */
  var wpFront = 'wpA', wpShown = '', wpLoading = '', wpFails = 0, wpRetryT = 0;
  var localDay = OVERLAY ? '' : getComputedStyle(document.documentElement).getPropertyValue('--wallpaper-day').trim();
  var wallId = /^\d{8}(?:-[a-z0-9-]{1,96})?$/;
  // A full preload can run while HDMI is visible. Let webOS present the tiny local
  // preview before decoding the UHD image or reading pixels for the glass effect.
  var waitingForPreview = wallId.test(localDay);
  var pendingWallpaper = null;
  function flushWallpaper() {
    if (document.hidden || waitingForPreview || activeMedia?.size || !pendingWallpaper) return;
    var pending = pendingWallpaper;
    pendingWallpaper = null;
    setWallpaper(pending.url, pending.localImage);
  }
  if (waitingForPreview) {
    document.body.classList.add('wallpaperPreview');
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        waitingForPreview = false;
        flushWallpaper();
      });
    });
  }
  function setWallpaper(url, localImage) {
    if (!url) return;
    if (waitingForPreview || document.hidden || activeMedia?.size) {
      if (!pendingWallpaper || pendingWallpaper.url !== url || !localImage)
        pendingWallpaper = { url: url, localImage: localImage };
      return;
    }
    var source = localImage || url;
    if (source === wpShown) { wpLoading = ''; return; }
    if (source === wpLoading) return;
    wpLoading = source;
    var back = wpFront === 'wpA' ? 'wpB' : 'wpA';
    var img = $(back);
    if (!localImage && url.indexOf(API + '/') === 0) img.crossOrigin = 'anonymous';
    else img.removeAttribute('crossorigin');
    img.decoding = 'async';
    img.onload = function () {
      if (wpLoading !== source) return;           // a newer picture was asked for meanwhile
      wpLoading = ''; wpFails = 0;
      var firstImage = !wpShown;
      if (firstImage) $(back).classList.add('instant');
      img.classList.add('on');
      document.body.classList.remove('wallpaperEmpty');
      $(wpFront).classList.remove('instant', 'on');
      wpFront = back;
      wpShown = source; store('wpUrl', url);
      requestAnimationFrame(function () {
        setTimeout(function () {
          if (wpShown !== source) return;
          bakeGlass(img);
          document.body.classList.remove('wallpaperPreview');
        }, 0);
      });
    };
    img.onerror = function () {
      if (wpLoading !== source) return;
      wpLoading = '';
      if (localImage) { localDay = ''; return setWallpaper(url); }
      clearTimeout(wpRetryT);
      wpRetryT = setTimeout(updateWallpaper, Math.min(120000, 5000 * Math.pow(2, wpFails++)));
    };
    img.src = source;
  }
  var wallpaperRead = null, fallbackAt = 0, wallpaperRevision = 0, fallbackDay = '';
  function fallbackWallpaper() {
    if ((wpShown && (!direct || fallbackDay === wallpaperDay())) || Date.now() < fallbackAt) return;
    fallbackAt = Date.now() + 120000;
    var revision = wallpaperRevision;
    return directWallpaper().then(function (w) {
      if (revision !== wallpaperRevision || (wpShown && !direct)) return;
      if (!wpShown || fallbackDay !== w.day) {
        fallbackDay = w.day;
        setWallpaper(w.url); $('credit').textContent = w.copyright;
      }
    });
  }
  function updateWallpaper() {
    if (OVERLAY) return Promise.resolve();          // the overlay shows no wallpaper (the app below stays visible)
    if (activeMedia?.size) return Promise.resolve();
    flushWallpaper();
    if (wallpaperRead) return wallpaperRead;
    clearTimeout(wpRetryT);
    var revision = wallpaperRevision;
    wallpaperRead = api('/wallpaper').then(function (j) {
      if (revision !== wallpaperRevision) return;
      if (j.id === '' && !j.url) {
        if (j.pending) return fallbackWallpaper();
        wpShown = ''; wpLoading = ''; pendingWallpaper = null;
        $('wpA').classList.remove('on'); $('wpB').classList.remove('on');
        document.body.classList.remove('bakedGlass', 'wallpaperPreview');
        document.body.classList.add('wallpaperEmpty');
        $('credit').textContent = ''; store('wpUrl', '');
        S.walls.current = ''; paintWallCurrent();
        return;
      }
      if (!j.url) throw new Error('none');
      setWallpaper(API + j.url);
      $('credit').textContent = j.copyright || '';
      if (j.id && S.walls.current !== j.id) { S.walls.current = j.id; paintWallCurrent(); }
    }).catch(function () {
      if (!wpShown) wpRetryT = setTimeout(updateWallpaper, Math.min(120000, 5000 * Math.pow(2, wpFails++)));
      return fallbackWallpaper();
    }).catch(function () {}).then(function () { wallpaperRead = null; });
    return wallpaperRead;
  }
  var wpBusy = false, queuedWallpaperStep = 0;
  function changeWallpaper(body, quiet) {
    if (wpBusy) {
      if (body.direction) queuedWallpaperStep = body.direction;
      return;
    }
    wpBusy = true;
    wallpaperRevision++;
    if (!quiet) toast('Changing wallpaper…');
    api('/wallpaper', body, 15000).then(function (r) {
      if (!r || !r.ok) throw new Error('failed');
      if (!quiet) toast(r.title || 'Wallpaper changed');
      S.walls.current = r.id; paintWallCurrent();
      if (!OVERLAY && r.url) {
        setWallpaper(API + r.url);
        $('credit').textContent = r.copyright || '';
      } else updateWallpaper();
    }).catch(function () { if (!quiet) toast('Could not change the wallpaper'); })
      .then(function () {
        wpBusy = false;
        var step = queuedWallpaperStep;
        queuedWallpaperStep = 0;
        if (step) changeWallpaper({ direction: step });
      });
  }
  function paintWallCurrent() {
    all('#wallGrid .wall').forEach(function (el) { el.classList.toggle('in', el.dataset.wall === S.walls.current); });
  }
  var wallFilter = 'all', wallPoll = 0, wallListSignature = '', wallRevision = 0, manualWallRefresh = false;
  function renderWalls() {
    var g = $('wallGrid');
    var had = S.focus && g.contains(S.focus) ? S.focus.dataset.wall : null;
    g.innerHTML = '';
    var list = S.walls.list.filter(function (item) {
      return wallFilter === 'all' || (wallFilter === 'favorites' ? item.favorite : (item.category || 'others') === wallFilter);
    });
    if (!list.length) {
      var p = document.createElement('p'); p.className = 'empty';
      p.textContent = S.walls.refreshing ? 'Looking for wallpapers…' : wallFilter === 'favorites' ?
        'Hold OK on a wallpaper to mark it as a favorite.' : 'No wallpapers in this category.';
      g.appendChild(p);
    }
    list.forEach(function (w) {
      var el = document.createElement('div'); el.className = 'wall f'; el.dataset.wall = w.id;
      var th = document.createElement('div'); th.className = 'thumb';
      var img = document.createElement('img'); img.src = w.thumb; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; th.appendChild(img);
      var c = document.createElement('div'); c.className = 'check'; c.textContent = '✓';
      var l = document.createElement('div'); l.className = 'label'; l.textContent = w.title || w.copyright || w.id;
      el.appendChild(th); el.appendChild(c); el.appendChild(l); g.appendChild(el);
      if (w.favorite) {
        var star = document.createElement('span'); star.className = 'wallFavorite'; star.textContent = '★';
        star.setAttribute('aria-label', 'Favorite'); el.appendChild(star);
      }
      if (had === w.id) setFocus(el);
    });
    paintWallCurrent();
    if (had && (!S.focus || !S.focus.isConnected)) setFocus(g.querySelector('.f') || $('wallFilters').querySelector('.on'));
  }
  function applyWalls(data) {
    if (!Array.isArray(data.list)) return;
    S.walls = data;
    var signature = JSON.stringify(data.list);
    if (signature !== wallListSignature || !data.list.length) { wallListSignature = signature; renderWalls(); }
    else paintWallCurrent();
    $('wallRefresh').textContent = data.refreshing ? 'Refreshing…' : 'Refresh';
    $('wallRotation').classList.toggle('on', !!(data.rotation && data.rotation.enabled));
    $('wallStatus').textContent = data.refreshing ? 'Checking Bing for 4K wallpapers…' :
      data.refresh && data.refresh.error ? 'Bing could not refresh the gallery.' :
      data.refresh && data.refresh.added ? data.refresh.added + (data.refresh.added === 1 ? ' new wallpaper' : ' new wallpapers') :
      data.refresh && manualWallRefresh ? 'No new 4K wallpapers.' : '';
    clearTimeout(wallPoll);
    if (data.refreshing && S.view === 'walls') wallPoll = setTimeout(loadWalls, 1800);
  }
  function loadWalls() {
    var revision = wallRevision;
    return api('/wallpapers').then(function (result) {
      if (revision === wallRevision) applyWalls(result);
    }).catch(function () {
      $('wallStatus').textContent = 'Could not reach the wallpaper library.';
    });
  }
  function wallpaperEdit(body) {
    var revision = ++wallRevision;
    if (body.action === 'remove') wallpaperRevision++;
    return api('/wallpapers', body, 15000).then(function (result) {
      if (result.ok === false) throw new Error('Wallpaper unavailable');
      if (revision === wallRevision) applyWalls(result);
      if (body.action === 'remove') Promise.resolve(wallpaperRead).then(updateWallpaper);
      return result;
    });
  }
  function wallMenu(el) {
    var w = S.walls.list.find(function (item) { return item.id === el.dataset.wall; });
    if (!w) return;
    showMenu(el, w.title || 'Wallpaper', [
      { t: w.favorite ? 'Remove from favorites' : 'Add to favorites', icon: UI.star, run: function () {
        wallpaperEdit({ action: 'favorite', id: w.id, favorite: !w.favorite }).catch(needBackend);
      } },
      { t: 'Remove wallpaper', icon: MI.remove, run: function () {
        wallpaperEdit({ action: 'remove', id: w.id }).catch(needBackend);
      } }
    ]);
  }
  all('#wallFilters [data-filter]').forEach(function (button) {
    button.run = function () {
      wallFilter = button.dataset.filter;
      all('#wallFilters [data-filter]').forEach(function (other) {
        var selected = other === button;
        other.classList.toggle('on', selected); other.setAttribute('aria-pressed', String(selected));
      });
      $('wallGrid').parentNode.scrollTop = 0; renderWalls();
    };
  });
  $('wallFilters').firstElementChild.classList.add('on');
  $('wallRefresh').run = function () {
    if (S.walls.refreshing) return;
    manualWallRefresh = true;
    wallpaperEdit({ action: 'refresh' }).catch(needBackend);
  };
  $('wallRotation').run = function () { hook('wallRotation'); };

  /* ------------------------------------------------------------ tiles */
  function letterFace(face, title) {
    var s = document.createElement('span'); s.className = 'letter'; s.textContent = (title || '?').charAt(0);
    face.appendChild(s);
  }
  /* At a cold start Aurora comes in front (about 42 s) before aurorad listens (about 49 s on the C4), so the first icon
   * requests fail. A failed icon shows the app's letter and is asked for again after 3, 6, 12, 24 and 48 s; once it
   * loads, it replaces the letter. Before 2.5.1 the dock kept letter tiles until the next redraw (seen after a restart). */
  function iconWithRetry(face, src, title) {
    var img = document.createElement('img'), tries = 0;
    img.alt = '';
    img.onload = function () {
      var letter = face.querySelector('.letter'); if (letter) letter.remove();
      if (img.parentNode !== face) face.appendChild(img);
    };
    img.onerror = function () {
      if (img.parentNode) img.remove();
      if (!face.querySelector('.letter')) letterFace(face, title);
      if (tries >= 5) return;
      var wait = 3000 * Math.pow(2, tries++);
      setTimeout(function () { img.src = src + (src.indexOf('?') < 0 ? '?' : '&') + 'retry=' + tries; }, wait);
    };
    img.src = src;
    face.appendChild(img);
  }
  function makeTile(id) {
    var a = S.apps[id] || { id: id, title: id };
    var t = document.createElement('div'); t.className = 'tile f'; t.dataset.app = id;
    var face = document.createElement('div'); face.className = 'face';
    if (a.color) face.style.background = a.color;
    var src = iconURL(a);
    if (src) iconWithRetry(face, src, a.title);
    else letterFace(face, a.title);
    var check = document.createElement('div'); check.className = 'check'; check.textContent = '✓';
    var label = document.createElement('div'); label.className = 'label'; label.textContent = a.title;
    t.appendChild(face); t.appendChild(check); t.appendChild(label);
    return t;
  }
  function titleOf(id) { return (S.apps[id] || {}).title || id; }
  function dockTitle(id) {
    var title = titleOf(id);
    return id === 'youtube.leanback.v4' || /^com\.liskovsoft\.smarttubetv\b/i.test(id) ||
      /^smarttube\b|^youtube\s+add?[\s-]*free$/i.test(title)
      ? 'YouTube' : title;
  }
  function dockTile(id) { return all('#dock .tile').filter(function (t) { return t.dataset.app === id; })[0]; }

  function renderDock() {
    var dock = $('dock'), have = {};
    var focusedId = S.focus && dock.contains(S.focus) ? S.focus.dataset.app : null;
    all('.tile', dock).forEach(function (t) { have[t.dataset.app] = t; });
    Object.keys(have).forEach(function (id) { if (S.dock.indexOf(id) < 0) have[id].remove(); });
    S.dock.forEach(function (id, i) {
      var t = have[id] || makeTile(id);
      t.querySelector('.label').textContent = dockTitle(id);
      if (dock.children[i] !== t) dock.insertBefore(t, dock.children[i] || null);
    });
    var add = $('dockAdd');
    if (!S.dock.length) {
      if (!add) {
        add = document.createElement('div'); add.id = 'dockAdd'; add.className = 'f'; add.textContent = '+ Add apps';
        dock.appendChild(add);
      }
    } else if (add) add.remove();
    if (focusedId && dockTile(focusedId)) setFocus(dockTile(focusedId));
    else if (S.view === 'home' && !S.cc && (!S.focus || !S.focus.isConnected)) focusDock();
    scrollDock();
  }
  function scrollDock() {
    var dock = $('dock'), bar = $('dockBar'), t = S.focus && dock.contains(S.focus) ? S.focus : null;
    var view = bar.clientWidth, width = dock.scrollWidth, off = S.dockOffset;
    if (t) {
      if (t.offsetLeft + off < 24) off = 24 - t.offsetLeft;
      if (t.offsetLeft + t.offsetWidth + off > view - 24) off = view - 24 - t.offsetWidth - t.offsetLeft;
    }
    S.dockOffset = Math.max(Math.min(0, view - width), Math.min(0, off));
    dock.style.transform = 'translateX(' + S.dockOffset + 'px)';
  }
  function renderAppGrid() {
    var g = $('appGrid');
    var had = S.focus && g.contains(S.focus) ? S.focus.dataset.app : null;
    var hidden = (window.Aurora && window.Aurora.cfg.hiddenLauncherApps) || [];
    g.innerHTML = '';
    // the app stores first: LG's App Store (Netflix, Prime Video...) and the Homebrew Channel
    var visible = S.all.filter(function (a) { return hidden.indexOf(a.id) < 0; });
    var stores = visible.filter(function (a) { return a.store || a.id === 'com.webos.app.discovery'; });
    stores.concat(visible.filter(function (a) { return stores.indexOf(a) < 0; })).forEach(function (a) {
      var t = makeTile(a.id);
      t.classList.toggle('in', S.dock.indexOf(a.id) >= 0);
      g.appendChild(t);
      if (had === a.id) setFocus(t);
    });
    if (S.all.some(function (a) { return hidden.indexOf(a.id) >= 0; }) && !S.picking) {
      var manage = document.createElement('button');
      manage.className = 'btn f hiddenAppsButton'; manage.textContent = 'Hidden apps';
      manage.run = function () { hook('hiddenApps'); };
      g.appendChild(manage);
    }
    if (had && (!S.focus || !S.focus.isConnected)) setFocus(g.querySelector('.f') || activeTab());
  }
  function paintAppGrid() {
    all('#appGrid .tile').forEach(function (t) { t.classList.toggle('in', S.dock.indexOf(t.dataset.app) >= 0); });
  }
  function saveDock() {
    store('dock', S.dock);
    if (!direct) api('/dock', { dock: S.dock }).catch(function () {});
  }
  function toggleDock(id) {
    var i = S.dock.indexOf(id);
    if (i >= 0) S.dock.splice(i, 1); else S.dock.push(id);
    saveDock(); renderDock(); paintAppGrid();
    toast((i >= 0 ? 'Removed ' : 'Added ') + titleOf(id));
  }

  /* ------------------------------------------------------------ HDMI shortcuts */
  var KIND_NAMES = { ps5: 'PS5', pc: 'PC', streamer: 'Streamer' };
  var KIND_CHOICES = [['ps5', 'PS5'], ['pc', 'PC'], ['streamer', 'Streamer'], ['tv', 'TV’s own icon'], ['hdmi', 'HDMI'], ['auto', 'Automatic']];
  function inputById(id) { return S.inputs.filter(function (x) { return x.id === id; })[0]; }
  function inputName(i) { return KIND_NAMES[i.shown] || i.label || 'HDMI ' + i.port; }
  function inputChip(id) { return all('#hdmiRow .hdmi').filter(function (c) { return c.dataset.input === id; })[0]; }
  // picture for a shortcut: your own image file, else the TV's icon (when chosen), else Aurora's drawing
  function inputIcon(i, box) {
    var drawn = KIND_ICONS[i.shown] || KIND_ICONS.hdmi;
    var src = S.logos[i.shown] || (i.shown === 'tv' ? i.tvIcon : '');
    if (!src) { box.innerHTML = drawn; return; }
    var img = document.createElement('img'); img.alt = ''; img.src = src.charAt(0) === '/' ? API + src : src;
    img.onerror = function () { box.innerHTML = drawn; };
    box.appendChild(img);
  }
  function renderInputs() {
    var row = $('hdmiRow');
    var had = S.focus && row.contains(S.focus) ? S.focus.dataset.input : null;
    row.innerHTML = '';
    S.inputs.filter(function (i) { return /^com\.webos\.app\.hdmi[1-3]$/.test(i.id); }).forEach(function (i) {
      var c = document.createElement('div'); c.className = 'hdmi f'; c.dataset.input = i.id;
      var ico = document.createElement('div'); ico.className = 'ico'; inputIcon(i, ico);
      var txt = document.createElement('div'); txt.className = 'txt';
      var name = document.createElement('div'); name.className = 'name'; name.textContent = inputName(i);
      var port = document.createElement('div'); port.className = 'port'; port.textContent = 'HDMI ' + i.port;
      var state = inputState(i);
      if (state !== 'unplugged' && state !== 'unknown') {
        var dot = document.createElement('span');
        dot.className = 'dot' + (state === 'off' || state === 'no-signal' ? ' off' : '');
        dot.title = INPUT_STATES[state]; dot.setAttribute('aria-label', dot.title);
        port.appendChild(dot);
      }
      txt.appendChild(name); txt.appendChild(port); c.appendChild(ico); c.appendChild(txt); row.appendChild(c);
    });
    if (had) { if (inputChip(had)) setFocus(inputChip(had)); else focusDock(); }
    if (glassURL && !OVERLAY) placeGlass();
  }
  var INPUT_STATES = { on: 'On', idle: 'Connected · display idle', off: 'Off', 'no-signal': 'No signal',
    unplugged: 'Unplugged', unknown: 'Status unavailable' };
  function inputState(input) {
    return input.deviceState || (input.connected === false ? 'unplugged' :
      input.signalActive === false ? 'no-signal' : input.connected === true ? 'on' : 'unknown');
  }
  function applyInputs(r) {
    if (!r || !r.inputs) return;
    if (JSON.stringify(r.inputs) === JSON.stringify(S.inputs) && JSON.stringify(r.logos || {}) === JSON.stringify(S.logos)) return;
    S.inputs = r.inputs; S.logos = r.logos || {};
    store('inputs', { inputs: S.inputs, logos: S.logos });
    renderInputs();
  }
  var inputsRead = null, inputsRevision = 0;
  function loadInputs() {
    if (inputsRead) return inputsRead;
    var revision = inputsRevision;
    inputsRead = api('/inputs').then(function (r) {
      if (revision === inputsRevision && S.mode !== 'menu') applyInputs(r);
    }).catch(function () {}).then(function () { inputsRead = null; });
    return inputsRead;
  }
  function changeInput(change) {
    var revision = ++inputsRevision;
    return api('/inputs', change).then(function (r) { if (revision === inputsRevision) applyInputs(r); });
  }
  function openInputMenu(el) {
    var i = inputById(el.dataset.input); if (!i) return;
    var items = [{ k: 'open', t: 'Open', icon: MI.open }];
    KIND_CHOICES.forEach(function (c) {
      if (c[0] === 'tv' && !i.tvIcon) return;
      items.push({ k: 'kind', v: c[0], t: c[1] + (i.kind === c[0] ? '  ✓' : ''), icon: KIND_ICONS[c[0]] || KIND_ICONS.hdmi });
    });
    items.push({ t: 'Manage inputs', icon: UI.input, run: function () { hook('inputMenu', true); } });
    S.menuInput = i.id;
    showMenu(el, 'HDMI ' + i.port, items);
  }

  /* ------------------------------------------------------------ launching */
  function appAllowed(id) {
    return id !== 'com.webos.app.livetv' || (window.Aurora && window.Aurora.cfg && window.Aurora.cfg.blockLiveTv === false);
  }
  // resolves true when webOS accepted the launch
  function tryLaunch(id, params, returnToPc) {
    if (!appAllowed(id)) return Promise.resolve(false);
    if (id === 'com.aurora.watched' && window.Aurora && window.Aurora.cfg) {
      var appearance = window.Aurora.cfg;
      params = Object.assign({ streamingTheme: appearance.streamingTheme,
        overallTheme: appearance.overallTheme, mylookBase: appearance.mylookBase, theme: appearance.theme,
        glassTint: appearance.glassTint, glassTintStrength: appearance.glassTintStrength }, params || {});
    }
    // A PC player launch without a title names itself, so the TV cannot replay the last title's Play link
    // (aurorad's launch() does the same for requests that go through it).
    if (id === PLEX_APP && !(params && params.plex)) {
      params = Object.assign({}, params, { aurora: Object.assign({ resume: true }, params && params.aurora) });
    }
    var viaLuna = function () {
      return luna('luna://com.webos.applicationManager/launch', { id: id, params: params || {} })
        .then(function (r) { return r.returnValue === true; });
    };
    if (direct) return viaLuna();
    var body = { id: id, params: params };
    if (returnToPc) body.returnToPc = true;
    return api('/launch', body).then(function (r) { return !!r && r.returnValue === true; }, viaLuna);
  }
  function launchFirst(ids, name) {
    tryLaunch(ids[0]).then(function (ok) {
      if (ok) return;
      if (ids.length > 1) return launchFirst(ids.slice(1), name);
      toast('Could not open ' + name);
    });
  }
  var recentLaunchId = '', recentLaunchAt = 0;
  function launch(id) {
    var now = Date.now();
    if (id === recentLaunchId && now - recentLaunchAt < 450) return;
    recentLaunchId = id; recentLaunchAt = now;
    launchFirst([id], titleOf(id));
  }
  var openingPlex = false;
  function openNativePlex(params, returnToPc) {
    if (openingPlex) return;
    openingPlex = true;
    function launched(ok) {
      openingPlex = false;
      if (!ok) toast('Could not open PC player');
      return ok;
    }
    return tryLaunch(PLEX_APP, params, returnToPc).then(launched, function () { return launched(false); });
  }
  function prefersThemedPc() {
    return window.Aurora && window.Aurora.cfg && window.Aurora.cfg.pcAppearance === 'previous';
  }
  var pcModule;
  function preparePc() {
    if (window.Aurora && window.Aurora.pcCatalog) return Promise.resolve();
    if (pcModule) return pcModule;
    if (!$('pcAppearanceStyle')) {
      var css = document.createElement('link');
      css.id = 'pcAppearanceStyle'; css.rel = 'stylesheet'; css.href = 'pc-appearance.css';
      document.head.appendChild(css);
    }
    pcModule = new Promise(function (resolve, reject) {
      var script = document.createElement('script'); script.src = 'pc-catalog.js';
      script.onload = resolve; script.onerror = function () { script.remove(); reject(new Error('PC catalog did not load')); };
      document.head.appendChild(script);
    }).then(function () {
      if (!window.Aurora.pcCatalog) throw new Error('PC catalog did not load');
    }).then(function () { pcModule = null; }, function (error) { pcModule = null; throw error; });
    return pcModule;
  }
  /* 2.5.3: which PC submenu to open is the saved PC appearance. Until the backend's settings are in (a page that has just
     started, the overlay app with its own empty cache) the default ("native") used to open the PC player's own menu now
     and then instead of Aurora's PC submenu. The choice waits for the settings now (at most 2.5 s). */
  var pcChoiceRead = null;
  function knownPcChoice() {
    if (window.Aurora && window.Aurora.cfgLoaded) return Promise.resolve();
    if (!pcChoiceRead) pcChoiceRead = api('/settings', undefined, 2500).then(function (s) {
      if (s && typeof s.pcAppearance === 'string' && window.Aurora && window.Aurora.cfg) window.Aurora.cfg.pcAppearance = s.pcAppearance;
    }).catch(function () {}).then(function () { pcChoiceRead = null; });
    return pcChoiceRead;
  }
  function openPlex(resume) {
    if (!(window.Aurora && window.Aurora.cfgLoaded) && !direct) return knownPcChoice().then(function () {
      if (window.Aurora) window.Aurora.cfgLoaded = true;
      return openPlex(resume);
    });
    if (!prefersThemedPc() || OVERLAY) return openNativePlex();
    if (S.view !== 'plex') showView('plex', true, resume === true);
    if (resume === true && window.Aurora.pcCatalog) return window.Aurora.pcCatalog.resume();
    if (window.Aurora.pcCatalog) return window.Aurora.pcCatalog.open();
    var view = $('viewPlex');
    view.textContent = '';
    // A catalog script that did not load is asked for again once; the PC player's own menu is no longer opened in its
    // place (2.5.3: the owner wants Aurora's PC submenu only, without the player's menu in between).
    return preparePc().catch(function () {
      return new Promise(function (r) { setTimeout(r, 800); }).then(preparePc);
    }).then(function () {
      if (S.view === 'plex') window.Aurora.pcCatalog.open();
    }).catch(function () {
      if (S.view === 'plex') { showView('home', false, true); toast('Could not open the PC submenu. Try again.'); }
    });
  }
  // Scripts and stylesheets loaded on first use, once each (in order for scripts).
  function loadAsset(name) {
    return new Promise(function (resolve, reject) {
      if (document.querySelector('[data-asset="' + name + '"]')) return resolve();
      var css = /\.css$/.test(name), node = document.createElement(css ? 'link' : 'script');
      if (css) { node.rel = 'stylesheet'; node.href = name; }
      else { node.async = false; node.src = name; }
      node.onload = function () { node.dataset.asset = name; resolve(); };
      node.onerror = function () { node.remove(); reject(new Error('Could not load ' + name)); };
      document.head.appendChild(node);
    });
  }
  var openingWatched = false, watchedAssets = null, watchedReady = false;
  function prepareWatched() {
    if (watchedReady) return Promise.resolve();
    if (watchedAssets) return watchedAssets;
    watchedAssets = Promise.all(['streaming.css', 'captions.js', 'streaming-motion.js', 'watched-player.js', 'tv-submenu.js'].map(loadAsset)).then(function () {
      watchedReady = true;
    }).then(function () { watchedAssets = null; }, function (error) { watchedAssets = null; throw error; });
    return watchedAssets;
  }
  function openWatchedPage() {
    return prepareWatched().then(function () { hook('watched'); }).catch(function () { toast('Could not open Aurora Streaming'); });
  }
  function openWatched() {
    if (openingWatched) return;
    var cfg = window.Aurora && window.Aurora.cfg;
    if (cfg && cfg.tvLaunchMode === 'watched') return openWatchedPage();
    if (cfg && (cfg.tvLaunchMode === 'plxnative' || cfg.tvLaunchMode === 'aurora-play')) return tryLaunch('com.beb.plxnative');
    if (cfg && cfg.tvLaunchMode === 'livetv') {
      return appAllowed('com.webos.app.livetv') ? launchFirst(['com.webos.app.livetv'], 'Live TV') : openWatchedPage();
    }
    if (cfg && cfg.tvLaunchMode === 'app' && !appAllowed(cfg.tvAppId)) return openWatchedPage();
    var appMode = cfg && cfg.tvLaunchMode === 'app';
    var id = appMode ? cfg.tvAppId : 'com.webos.app.browser';
    if (!id || (appMode && !S.apps[id])) {
      toast('Choose an installed app in Aurora settings → TV & streaming');
      return;
    }
    openingWatched = true;
    function launched(ok) {
      openingWatched = false;
      if (!ok) toast(appMode ? 'Could not open ' + titleOf(id) : 'Could not open Watched in the web browser');
    }
    tryLaunch(id, appMode ? undefined : { target: 'https://watched.cx/tvui' })
      .then(launched, function () { launched(false); });
  }
  function pulse(el) {
    var face = el && el.querySelector('.face');
    if (face && face.animate) face.animate([{ transform: 'scale(1)' }, { transform: 'scale(.92)' }, { transform: 'scale(1)' }],
      { duration: 260, easing: 'ease-out' });
  }

  /* ------------------------------------------------------------ focus */
  function setFocus(el) {
    if (wallpaperAdjusting && el !== $('ccWallpaperCycle')) adjustWallpaper(false);
    var layer = topLayer(), custom = el && layer && layer.onFocus && layer.el.contains(el);
    if (custom && S.focus === el) return;
    if (S.focus && S.focus !== el) S.focus.classList.remove('focus');
    S.focus = el || null;
    if (!el) return;
    el.classList.add('focus');
    if (custom) { layer.onFocus(el); return; }
    var strip = el.closest('.hscroll');
    if (strip) {                                  // keep the focused card inside its horizontal row
      var left = el.offsetLeft, right = left + el.offsetWidth;
      if (left - 30 < strip.scrollLeft) strip.scrollLeft = Math.max(0, left - 30);
      else if (right + 30 > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right + 30 - strip.clientWidth;
    }
    if (el.onFocused) el.onFocused(el);
    var inDock = $('dock').contains(el);
    if (inDock && el.dataset.app) S.lastDock = el.dataset.app;
    $('focusTitle').textContent = inDock && el.dataset.app ? dockTitle(el.dataset.app) : '';
    if (inDock) scrollDock();
    var wrap = el.closest('.gridWrap');
    if (wrap) {                                        // keep the focused grid item on screen
      var top = el.offsetTop, bottom = top + el.offsetHeight;
      if (top - 24 < wrap.scrollTop) wrap.scrollTop = Math.max(0, top - 24);
      else if (bottom + 24 > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = bottom + 24 - wrap.clientHeight;
    }
    if (el.closest('#cc')) {
      ccHint(el.dataset.act);
      var drawer = $('cc'), itemRect = el.getBoundingClientRect(), drawerRect = drawer.getBoundingClientRect();
      if (itemRect.top < drawerRect.top + 12) drawer.scrollTop += itemRect.top - drawerRect.top - 12;
      else if (itemRect.bottom > drawerRect.bottom - 12) drawer.scrollTop += itemRect.bottom - drawerRect.bottom + 12;
    }
  }
  function focusDock() { setFocus(dockTile(S.lastDock) || $('dock').firstElementChild); }
  // the element "above" a view: the current tab
  function activeTab() { return document.querySelector('#tabs .tab.f[data-view="' + S.view + '"]') ||
    document.querySelector('#tabs .tab[data-view="home"]'); }
  var VIEW_IDS = { home: 'viewHome', apps: 'viewApps', walls: 'viewWalls', plex: 'viewPlex' };
  var OPTIONAL_TABS = [['plex', 'PC'], ['tv', 'TV'], ['apps', 'Apps'], ['walls', 'Wallpapers']];
  function renderTabs(hidden) {
    hidden = Array.isArray(hidden) ? hidden : [];
    OPTIONAL_TABS.forEach(function (item) {
      var tab = item[0] === 'tv' ? $('tvTab') : document.querySelector('#tabs [data-view="' + item[0] + '"]');
      var show = hidden.indexOf(item[0]) < 0;
      tab.classList.toggle('hidden', !show); tab.classList.toggle('f', show);
      if (!show && S.focus === tab) setFocus(document.querySelector('#tabs [data-view="home"]'));
    });
  }
  function viewEl() { return $(VIEW_IDS[S.view] || 'viewHome'); }
  function focusFirstInView() {
    if (S.view === 'home') return focusDock();
    setFocus(hook('firstInView', S.view) || viewEl().querySelector('.f') || activeTab());
  }
  // nearest focusable element in a direction, judged by on-screen rectangles
  function nearest(from, list, dir) {
    var a = from.getBoundingClientRect(), best = null, bestScore = Infinity;
    var horiz = dir === 'left' || dir === 'right', sign = dir === 'left' || dir === 'up' ? -1 : 1;
    list.forEach(function (el) {
      if (el === from) return;
      var b = el.getBoundingClientRect();
      if (!b.width && !b.height) return;                // not displayed
      var main = sign * (horiz ? (b.left + b.right - a.left - a.right) : (b.top + b.bottom - a.top - a.bottom)) / 2;
      // must start beyond the current element's edge in that direction
      var beyond = dir === 'left' ? b.right <= a.left + 4 : dir === 'right' ? b.left >= a.right - 4 :
        dir === 'up' ? b.bottom <= a.top + 4 : b.top >= a.bottom - 4;
      if (!beyond || main <= 0) return;
      var gap = horiz ? Math.max(0, b.top - a.bottom, a.top - b.bottom) : Math.max(0, b.left - a.right, a.left - b.right);
      var centers = Math.abs(horiz ? (b.top + b.bottom - a.top - a.bottom) : (b.left + b.right - a.left - a.right)) / 2;
      var score = main + gap * 3 + centers * 0.3;
      score += horiz ? b.top * 0.05 : b.left * 0.05;  // two equally good targets: take the upper / left one
      if (score < bestScore) { bestScore = score; best = el; }
    });
    return best;
  }
  function navigate(dir) {
    var f = S.focus, L = topLayer();
    if (!f || !f.isConnected) return L ? setFocus(L.el.querySelector('.f')) : S.cc ? setFocus($('cc').querySelector('.f')) : focusFirstInView();
    var target = null;
    if (L) target = nearest(f, all('.f', L.el), dir);
    else if (S.cc) target = nearest(f, all('#cc .f'), dir);
    else if ($('dock').contains(f)) {
      if (dir === 'left') target = f.previousElementSibling;
      else if (dir === 'right') target = f.nextElementSibling;
      else if (dir === 'up') {
        if ($('hdmiRow').firstElementChild) target = nearest(f, all('#hdmiRow .f'), 'up') || $('hdmiRow').firstElementChild;
        else if (!hook('upFromHome')) target = activeTab();
      } else if (dir === 'down' && S.theme === 'glass') return showView('apps');    // slide to the app grid
    } else if ($('hdmiRow').contains(f)) {
      if (dir === 'left') target = f.previousElementSibling;
      else if (dir === 'right') target = f.nextElementSibling;
      else if (dir === 'up') { if (!hook('upFromHome')) target = activeTab(); }
      else return focusDock();
    } else if (f.closest('#top')) {
      if (dir === 'down') return focusFirstInView();
      target = nearest(f, all('#top .f'), dir);
    } else {
      target = nearest(f, all('.f', viewEl()), dir);
      if (!target && dir === 'up') {
        if (S.theme === 'glass' && S.view === 'apps' && !S.picking) return showView('home');
        target = activeTab();
      }
    }
    if (target) setFocus(target);
  }

  /* ------------------------------------------------------------ layers (pop-up screens) */
  /* Quick Settings opened over a screen (the TV submenu, a player, settings) leaves that screen where it is: the drawer lies
   * on top of it (body.ccOver puts #layers under #cc), takes the keys, and BACK or the Settings button closes only the
   * drawer. A panel opened from the drawer is a new layer above it again. ccBase is the number of layers under the open
   * drawer (-1 when it is closed). Before 2.5.1 the Settings button closed every screen first and left the viewer on Home. */
  var ccBase = -1, ccOverT = 0;
  function ccOnTop() { return S.cc && ccBase >= 0 && S.layers.length <= ccBase; }
  function syncCcStack() {
    if (ccBase > S.layers.length) ccBase = S.layers.length;
    document.body.classList.toggle('ccOver', ccOnTop() && S.layers.length > 0);
  }
  function topLayer() { return ccOnTop() ? undefined : S.layers[S.layers.length - 1]; }
  // L = { el, first?: selector, onKey?(dir) -> handled, onBack?() -> handled, onClose?(), onChar?(c) }
  /* A new screen is added invisible ("pre") and starts sliding in two frames later, once the browser has laid it out and
   * drawn it once. Started in the same frame as the insertion (a CSS animation), the first frames of the slide were spent
   * on that work and were dropped, which looked choppy on the TV. */
  function pushLayer(L) {
    closeMenu(); hint('');
    if (L.el.leaveTimer) { clearTimeout(L.el.leaveTimer); L.el.leaveTimer = 0; L.el.classList.remove('leaving'); }
    L.prev = S.focus;
    S.layers.push(L);
    syncCcStack();
    if (L.instant) {                       // no slide (Recently opened straight after coming from another app)
      $('layers').appendChild(L.el); if (glassURL) placeGlass();
      setFocus((L.first && L.el.querySelector(L.first)) || L.el.querySelector('.f'));
      return L;
    }
    L.el.classList.add('pre', 'entering');
    $('layers').appendChild(L.el); if (glassURL) placeGlass();
    setFocus((L.first && L.el.querySelector(L.first)) || L.el.querySelector('.f'));
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        L.el.classList.remove('pre');
        setTimeout(function () { L.el.classList.remove('entering'); }, 450);   // drops the layer hint once in place
      });
    });
    return L;
  }
  function popLayer(L) {
    var i = L ? S.layers.indexOf(L) : S.layers.length - 1;
    if (i < 0) return;
    var gone = S.layers.splice(i), bottom = gone[0];
    syncCcStack();
    gone.reverse().forEach(function (x) { leave(x); if (x.onClose) x.onClose(); });
    var t = topLayer();
    if (bottom.prev && bottom.prev.isConnected && reachable(bottom.prev)) setFocus(bottom.prev);
    else if (t) setFocus(t.el.querySelector('.f'));
    else if (S.cc) setFocus(S.focus && S.focus.isConnected && $('cc').contains(S.focus) ? S.focus : $('cc').querySelector('.f'));
    else focusFirstInView();
  }
  /* A closed panel, dialog or settings screen fades and slides out (themes.css .leaving) instead of vanishing; it is no
   * longer a layer, so it takes no focus or pointer while it goes. Players and the overlay app close at once. */
  var stillMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  function leave(L) {
    var node = L.el;
    if (OVERLAY || L.instant || stillMotion.matches || document.hidden || node.classList.contains('pre') ||
        !node.matches('.panel, .backdrop, .settings, .tvShell, .recentsGlass, .recentsClassic, .shelf')) return node.remove();
    node.classList.add('leaving');
    node.leaveTimer = setTimeout(function () { node.leaveTimer = 0; node.classList.remove('leaving'); node.remove(); }, 180);
  }
  function closeLayers() { if (S.layers.length) popLayer(S.layers[0]); }
  function reachable(el) { var L = topLayer(); return L ? L.el.contains(el) : (!S.cc || !!el.closest('#cc')); }

  /* ------------------------------------------------------------ views */
  function showView(v, keepFocus, instant) {
    if (!VIEW_IDS[v]) v = 'home';
    var changed = S.view !== v;
    S.view = v;
    if (v !== 'apps' && S.picking) { S.picking = false; hint(''); }
    Object.keys(VIEW_IDS).forEach(function (name) {
      var el = $(VIEW_IDS[name]);
      if (!el) return;
      el.classList.toggle('hidden', name !== v);
      // a short slide-in for the view that appears (transform + opacity only: composited, no layout)
      if (name === v && changed) {
        el.classList.remove('enter');
        if (!instant) { void el.offsetWidth; el.classList.add('enter'); }
      }
    });
    document.body.dataset.view = v;
    all('#tabs .tab').forEach(function (t) { t.classList.toggle('on', t.dataset.view === v); });
    if (v === 'apps') { $('viewApps').querySelector('.gridWrap').scrollTop = 0; renderAppGrid(); }
    if (v === 'walls') { renderWalls(); loadWalls(); }
    if (v === 'home') scrollDock();
    hook('view', v);
    placeGlass();
    if (!keepFocus) focusFirstInView();
  }
  function startPicking() {
    S.picking = true;
    showView('apps');
    hint('OK adds or removes an app  ·  BACK when done');
  }
  function goBack() {
    if (S.view !== 'home') return showView('home');
    hook('openRecents');
  }

  /* ------------------------------------------------------------ control center */
  var CC_HINTS = {
    cinema: 'Dim the TV and get help picking something', wifi: 'Wi-Fi networks', dnd: 'Silence notifications',
    bluetooth: 'Open the TV settings', sleep: 'Choose when the TV turns off', brightness: '◀ ▶ changes the brightness',
    wallpaper: 'Random wallpaper · hold for the gallery or to move', screenOff: 'Screen off', profile: 'Profiles',
    wallpaperCycle: 'OK to adjust the wallpaper',
    search: 'Search movies and shows', input: 'Inputs', picture: 'Picture mode', apps: 'All apps', volume: 'Sound',
    screensaver: 'Toggle fireworks · hold for speed settings', eco: 'Eco, pressed again Cinema', recent: 'Recently opened apps',
    settings: 'TV settings', plex: 'Your PC library', aurora: 'Launcher settings: theme and features',
    game: 'Game Optimizer on / off', dashboard: 'Open Game Dashboard', soundbar: 'Soundbar power',
    plexSync: 'Sync PC: scan the libraries for new files',
    pictureCycle: '◀ ▶ changes picture mode · OK opens picture settings',
    pixelCleaning: 'Pixel Cleaning', pixelCleaningBig: 'Run Pixel Cleaning',
    glassSettings: 'Liquid Glass for the TV settings screens: on / off'
  };
  // the second line under each button says it can be moved (hold OK)
  var CC_MOVABLE = ' · hold OK to move';
  function ccHintFor(act) {
    if (CC_FEATURES[act]) return CC_FEATURES[act][0] + ' · ' + connectionHint(act) + CC_MOVABLE;
    var h = CC_HINTS[act] || '';
    // Pixel Cleaning (2.5.4): when it last completed, from the TV's own record (aurorad /pixel-cleaning)
    if (act === 'pixelCleaning' || act === 'pixelCleaningBig') h += ' · ' + pixelLastRun();
    return h && h.indexOf('hold') < 0 && act !== 'brightness' && act !== 'screenOff' && act !== 'profile' ? h + CC_MOVABLE : h;
  }
  function ccHint(act) {
    if (S.mode === 'ccmove') return;
    $('ccHint').textContent = act === 'wallpaperCycle' && wallpaperAdjusting ?
      '◀ ▶ changes wallpaper · OK opens gallery · Back cancels adjustment' : ccHintFor(act);
  }
  var wallpaperAdjusting = false;
  function adjustWallpaper(on) {
    wallpaperAdjusting = on;
    $('ccWallpaperCycle').classList.toggle('wallpaperAdjusting', on);
    $('ccWallpaperHint').textContent = on ? 'OK for gallery' : 'OK to adjust';
    if (S.focus === $('ccWallpaperCycle')) ccHint('wallpaperCycle');
  }
  var ccReturn = null, ccT = 0;
  /* Opening only takes the drawer's .hidden off (style.css: it slides a picture that is already drawn). The focus ring
   * is set in the same frame; everything that writes into the drawer (profile, Do Not Disturb, Wi-Fi, sleep, picture)
   * waits until the slide is over. */
  function openCC() {
    if (S.cc) return;
    if (!$('hint').classList.contains('hidden')) hint('');
    ccReturn = S.focus;
    S.cc = true;
    ccBase = S.layers.length; clearTimeout(ccOverT); syncCcStack();
    var drawer = $('cc');
    setFocus(drawer.querySelector('.ccRound .f') || drawer.querySelector('.f'));    // the first round button (your order)
    if (OVERLAY && (!ccDrawn || document.hidden || glassReady)) {
      // A new overlay window has not drawn the drawer yet: draw it closed, then slide it in once the window shows,
      // so the slide is seen instead of finishing before webOS presents the window. A kept overlay (2.5.5) waits for
      // its window too, and for the glass of the new screen picture.
      ccDrawn = true;
      void drawer.offsetWidth;
      var glass = glassReady || Promise.resolve(); glassReady = null;
      clearTimeout(ccT);
      whenShown(function () {
        glass.then(function () {
          mark('glass');
          whenSteady(function () { if (S.cc) { drawer.classList.remove('hidden'); ccGlided(); } });
        });
      });
    } else whenSteady(function () { if (S.cc) { drawer.classList.remove('hidden'); ccGlided(); } });
  }
  /* The glide starts once the TV draws steady frames (2.5.5): four frames in a row under 22 ms, or after 0.4 s at most.
     Measured on the C4 over HDMI 3, the first frames after the overlay window appears came 33-67 ms apart (two or three
     dropped), which was the choppy start of the glide. */
  function whenSteady(run) {
    var last = 0, steady = 0, start = performance.now();
    function tick(t) {
      if (last) steady = t - last < 22 ? steady + 1 : 0;
      last = t;
      if (steady >= 4 || t - start > 400) return run();
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
  /* The drawer has started to fade in: its status reads (which write into it) wait until well after the fade (0.2 s), so
     it moves as one finished picture. 2.5.5: counted from the glide itself; counted from the button, they ran during the
     glide of a preloaded overlay, which starts about 0.4 s later. */
  function ccGlided() {
    measureGlide();
    clearTimeout(ccT);
    ccT = setTimeout(function () { if (S.cc) { hook('ccOpen'); refreshStatus(); refreshPicture(); refreshConnectionFeatures(); refreshPixelCleaning(); } }, 500);
  }
  /* Smoothness (2.5.5): the gaps between the frames the TV drew in the first 0.45 s of the glide, logged by aurorad as
     "Quick Settings glide frames". At 60 frames a second every gap is about 17 ms; a long gap is a visible stutter. */
  function measureGlide() {
    var times = [], start = performance.now();
    mark('slide');
    function tick(t) {
      times.push(t);
      if (t - start < 450) return requestAnimationFrame(tick);
      var gaps = [];
      for (var i = 1; i < times.length; i++) gaps.push(Math.round(times[i] - times[i - 1]));
      // one request after the glide, none during it (2.5.5): "shown" is counted back from here by aurorad
      ccShown(gaps.join(' '), Math.round(performance.now() - start));
    }
    requestAnimationFrame(tick);
  }
  /* How long Quick Settings took from the remote button (2.5.5): aurorad notes the button and logs the time when the drawer
     starts to slide in ("Quick Settings shown N ms after the button (...)"); a kept overlay page says so. */
  var pageStartedAt = Date.now();
  function ccShown(gaps, after) {
    var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (nav) { marks.html = Math.round(nav.responseEnd); marks.parsed = Math.round(nav.domInteractive); }
    var page = Object.keys(marks).sort(function (a, b) { return marks[a] - marks[b]; })
      .map(function (k) { return k + ' ' + marks[k]; }).join(', ');
    api('/cc-shown', { kept: Date.now() - pageStartedAt > 4000, page: page, gaps: gaps, after: after }, 3000).catch(function () {});
  }
  var ccDrawn = false;
  function whenShown(run) {
    if (!document.hidden) return run();
    document.addEventListener('visibilitychange', function shown() {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', shown);
      run();
    });
  }
  /* Your own order for the control center: hold OK on a tile or a round button, pick Move, then the arrows move it within
   * its group and OK (or BACK) puts it down. The order is kept in the backend's settings (ccOrder) by features.js. */
  var ccMoving = null;
  function ccGroup(el) { return el && el.parentNode && (el.parentNode.classList.contains('ccRound') || el.parentNode.classList.contains('ccGrid')) ? el.parentNode : null; }
  function startCcMove(el) {
    if (!ccGroup(el)) return;
    ccMoving = el; S.mode = 'ccmove';
    el.classList.add('moving'); setFocus(el);
    $('ccHint').textContent = '◀ ▶ ▲ ▼ move  ·  OK puts it here';
  }
  function ccMoveBy(dir) {
    var box = ccGroup(ccMoving); if (!box) return;
    var items = Array.prototype.filter.call(box.children, function (x) { return x.classList.contains('f'); });
    var i = items.indexOf(ccMoving), step = dir === 'left' || dir === 'up' ? -1 : 1;
    var vertical = dir === 'up' || dir === 'down';
    var j = i + step * (vertical ? 4 : 1);
    if (vertical && box.classList.contains('ccGrid')) {
      var row = ccMoving.offsetTop;
      j = i + step;
      while (items[j] && items[j].offsetTop === row) j += step;
      if (items[j]) {
        var next = items[j + step];
        if (next && next.offsetTop === items[j].offsetTop && (ccMoving.dataset.width === 'full' ||
            Math.abs(next.offsetLeft - ccMoving.offsetLeft) < Math.abs(items[j].offsetLeft - ccMoving.offsetLeft))) j += step;
      }
    }
    if (!items[j]) return;
    box.insertBefore(ccMoving, j > i ? items[j].nextSibling : items[j]);
  }
  function ccOrder() {
    var pick = function (sel) { return all('#cc ' + sel + ' > [data-act]').map(function (x) { return x.dataset.act; }); };
    return { grid: pick('.ccGrid'), round: pick('.ccRound') };
  }
  function applyCcOrder(o) {
    if (!o || typeof o !== 'object') return;
    [['.ccGrid', o.grid], ['.ccRound', o.round]].forEach(function (g) {
      var box = document.querySelector('#cc ' + g[0]);
      if (!box || !Array.isArray(g[1])) return;
      var kids = Array.prototype.slice.call(box.children);
      var rest = kids.filter(function (b) { return g[1].indexOf(b.dataset.act) < 0; });
      var byAct = new Map(kids.map(function (node) { return [node.dataset.act, node]; }));
      var order = Array.from(new Set(g[1])).map(function (act) { return byAct.get(act); }).filter(Boolean).concat(rest);
      order.forEach(function (node, index) {
        if (box.children[index] !== node) box.insertBefore(node, box.children[index] || null);
      });
    });
  }
  function endCcMove() {
    if (!ccMoving) { if (S.mode === 'ccmove') S.mode = 'nav'; return; }
    var el = ccMoving; ccMoving = null;
    el.classList.remove('moving'); S.mode = 'nav';
    hook('ccOrder', ccOrder());
    if (S.cc) setFocus(el);
  }
  function ccItemMenu(el) {
    if (wallpaperAdjusting) adjustWallpaper(false);
    var act = el.dataset.act, items = [];
    if (act === 'wallpaper') items.push({ t: 'Wallpaper gallery', icon: UI.walls, run: function () { ACTIONS.walls(); } });
    if (act === 'screensaver') items.push({ t: 'Fireworks speed', icon: UI.spark, run: function () { hook('screensaverPanel'); } });
    if (act === 'sleep') items.push({ t: 'Cancel sleep timer', icon: UI.recent, run: function () { setSleep(0).catch(needBackend); } });
    if (el.parentNode.classList.contains('ccGrid')) {
      var width = el.dataset.width === 'full' ? 'half' : 'full';
      items.push({ t: 'Use ' + width + ' width', icon: MI.width, run: function () { hook('ccWidth', act, width); } });
    }
    items.push({ t: 'Move', icon: MI.move, run: function () { startCcMove(el); } });
    items.push({ t: 'Remove from quick settings', icon: MI.remove, run: function () { hook('ccRemove', act); } });
    showMenu(el, ccName(act) || 'Control center', items);
  }
  var CC_FEATURES = {
    airplay: ['AirPlay', '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="m7 21 5-6 5 6Z"/>'],
    chromecast: ['Chromecast', '<path d="M3 7V5h18v14h-8M3 12a7 7 0 0 1 7 7m-7-4a4 4 0 0 1 4 4m-4 0h.01"/>'],
    miracast: ['Miracast', '<rect x="4" y="4" width="16" height="12" rx="2"/><path d="M12 16v4m-5 0h10M9 10l2 2 4-4"/>'],
    discovery: ['Device discovery', '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><path d="m12 12 6-6"/>'],
    voice: ['Voice listener', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v3m-4 0h8"/>'],
    webos: ['Optional webOS services', '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 1v4m6-4v4m-6 14v4m6-4v4M1 9h4m-4 6h4m14-6h4m-4 6h4"/><rect x="9" y="9" width="6" height="6" rx="1"/>']
  };
  var CC_FEATURE_IDS = Object.keys(CC_FEATURES);
  var connectionFeatures = {}, featureRead = null, featureBusy = {}, featureErrors = {}, featureVersion = 0;
  function connectionHint(id) {
    var state = connectionFeatures[id];
    if (featureBusy[id]) return 'Updating…';
    if (featureErrors[id]) return 'Could not update';
    if (!state) return 'Checking…';
    if (!state.available) return 'Unavailable on this TV';
    if (!state.applied) return state.enabled ? 'On requested · OK to turn off' : 'Off requested · OK to turn on';
    return state.enabled ? 'On · OK to turn off' : 'Off · OK to turn on';
  }
  function paintConnectionFeatures() {
    all('#cc .ccRound .featureBtn').forEach(function (el) {
      var id = el.dataset.act, state = connectionFeatures[id];
      el.classList.toggle('on', !!(state && state.available && state.applied && state.enabled));
      el.setAttribute('aria-pressed', state && state.available && state.applied ? String(state.enabled) : 'mixed');
      el.setAttribute('aria-disabled', String(!!(featureBusy[id] || (state && !state.available))));
    });
    if (S.cc && S.focus && CC_FEATURES[S.focus.dataset.act]) ccHint(S.focus.dataset.act);
  }
  function refreshConnectionFeatures() {
    if (!document.querySelector('#cc .featureBtn')) return Promise.resolve();
    if (featureRead) return featureRead;
    var version = featureVersion;
    featureRead = api('/connection-features', null, 25000).then(function (r) {
      if (version === featureVersion) { connectionFeatures = r; featureErrors = {}; }
    }).catch(function () {
      if (version === featureVersion) CC_FEATURE_IDS.forEach(function (id) { featureErrors[id] = true; });
    }).then(function () {
      featureRead = null; paintConnectionFeatures();
    });
    return featureRead;
  }
  function toggleConnectionFeature(id) {
    if (featureBusy[id]) return;
    var ready = connectionFeatures[id] ? Promise.resolve() : refreshConnectionFeatures();
    return ready.then(function () {
      var state = connectionFeatures[id];
      if (featureBusy[id] || !state || !state.available) return;
      featureBusy[id] = true; delete featureErrors[id]; featureVersion++; paintConnectionFeatures();
      return api('/connection-features', { id: id, enabled: !state.enabled }, 25000).then(function (r) {
        CC_FEATURE_IDS.forEach(function (key) {
          if (r[key] && (key === id || !featureBusy[key])) connectionFeatures[key] = r[key];
        });
      }).catch(function () { featureErrors[id] = true; }).then(function () {
        delete featureBusy[id]; featureVersion++; paintConnectionFeatures();
      });
    });
  }
  function ccName(act) { return /^app:/.test(act) ? titleOf(act.slice(4)) : (CC_FEATURES[act] || [CC_NAMES[act]])[0]; }
  /* The round buttons are built from the launcher settings: the built-in buttons you switched on (CC_BUTTONS) and your app
   * shortcuts ("app:<id>", they open that app). The order is then applied from ccOrder. */
  var CC_BUTTONS = [['picture', 'picture'], ['volume', 'volume'], ['input', 'input'], ['settings', 'settings'], ['screensaver', 'spark'],
    ['wallpaper', 'image'], ['eco', 'leaf'], ['aurora', 'aurora'], ['game', 'game'], ['plexSync', 'sync'], ['soundbar', 'soundbar'], ['plex', 'plex'],
    ['walls', 'walls'], ['search', 'search'], ['apps', 'apps'], ['recent', 'recent'], ['cinema', 'cinema'], ['screenOff', 'screenOff'], ['dnd', 'moon'],
    ['pixelCleaning', 'spark'], ['glassSettings', 'glassSettings']]
    .concat(CC_FEATURE_IDS.map(function (id) { return [id, id]; }));
  var CC_DEFAULT = ['picture', 'volume', 'input', 'settings', 'screensaver', 'wallpaper', 'eco', 'aurora', 'game', 'plexSync', 'soundbar', 'pixelCleaning', 'glassSettings'].concat(CC_FEATURE_IDS);
  var CC_GRID_DEFAULT = ['pictureCycle', 'wifi', 'bluetooth', 'sleep', 'dashboard', 'wallpaperCycle', 'pixelCleaningBig'];
  function renderCcGrid(shown, widths) {
    shown = Array.isArray(shown) ? shown : CC_GRID_DEFAULT;
    all('#cc .ccGrid > [data-act]').forEach(function (node) {
      var act = node.dataset.act, width = widths && widths[act];
      var visible = shown.indexOf(act) >= 0;
      width = width === 'full' || width === 'half' ? width :
        (act === 'pictureCycle' || act === 'pixelCleaningBig' ? 'full' : 'half');
      if (node.dataset.width !== width) node.dataset.width = width;
      node.classList.toggle('hidden', !visible); node.classList.toggle('f', visible);
      if (!visible && S.focus === node) setFocus(document.querySelector('#cc .ccRound .f') || $('cc').querySelector('.f'));
    });
  }
  var ccRoundSignature = '';
  function renderCcRound(shown, apps) {
    var box = document.querySelector('#cc .ccRound'), had = S.focus && box.contains(S.focus) ? S.focus.dataset.act : null;
    shown = Array.isArray(shown) ? shown : CC_DEFAULT;
    var buttons = CC_BUTTONS.filter(function (b) { return shown.indexOf(b[0]) >= 0; });
    var shortcuts = (Array.isArray(apps) ? apps : []).filter(function (id) { return typeof id === 'string'; })
      .map(function (id) { return [id, iconURL(S.apps[id]), titleOf(id).charAt(0)]; });
    var signature = JSON.stringify([buttons, shortcuts]);
    if (signature === ccRoundSignature) return;
    ccRoundSignature = signature;
    box.innerHTML = '';
    buttons.forEach(function (b) {
      var el = document.createElement('div'); el.className = 'cbtn f'; el.dataset.act = b[0]; el.innerHTML = UI[b[1]] || '';
      if (b[0] === 'pixelCleaning') { el.setAttribute('role', 'button'); el.setAttribute('aria-label', 'Pixel Cleaning'); }
      if (CC_FEATURES[b[0]]) {
        el.classList.add('featureBtn'); el.setAttribute('role', 'button'); el.setAttribute('aria-label', ccName(b[0]));
        el.innerHTML = SVG(CC_FEATURES[b[0]][1]);
        el.run = function () { return toggleConnectionFeature(b[0]); };
      }
      box.appendChild(el);
    });
    shortcuts.forEach(function (app) {
      var id = app[0], src = app[1], initial = app[2];
      var el = document.createElement('div'); el.className = 'cbtn f appBtn'; el.dataset.act = 'app:' + id;
      if (src) { var img = document.createElement('img'); img.src = src; img.alt = ''; img.onerror = function () { img.remove(); el.textContent = initial; }; el.appendChild(img); }
      else el.textContent = initial;
      el.run = function () { closeCC(); launch(id); };
      box.appendChild(el);
    });
    if (had) { var again = all('.f', box).filter(function (x) { return x.dataset.act === had; })[0]; if (again) setFocus(again); }
    paintPicture();
    paintConnectionFeatures();
  }
  var CC_NAMES = { picture: 'Picture mode', pictureCycle: 'Picture mode', volume: 'Sound', input: 'Inputs', settings: 'TV settings', screensaver: 'Fireworks',
    wallpaper: 'Wallpaper', eco: 'Eco', aurora: 'Launcher settings', wifi: 'Wi-Fi', dnd: 'Do Not Disturb', bluetooth: 'Bluetooth',
    sleep: 'Sleep', cinema: 'Cinema', game: 'Game Optimizer', dashboard: 'Dashboard', plexSync: 'Sync PC', soundbar: 'Soundbar power',
    walls: 'Wallpaper gallery', wallpaperCycle: 'Wallpaper', screenOff: 'Screen off', search: 'Search', apps: 'All apps', recent: 'Recently opened', plex: 'PC',
    pixelCleaning: 'Pixel Cleaning', pixelCleaningBig: 'Pixel Cleaning', glassSettings: 'Glass TV settings' };

  // ccFrom: the app the Settings button opened the control center over (closing it with BACK goes back there)
  var ccFrom = '';
  function closeCC(keepOverlay) {
    if (!S.cc) return;
    if (wallpaperAdjusting) adjustWallpaper(false);
    ccFrom = '';
    if (S.mode === 'ccmove') endCcMove();
    S.cc = false; $('cc').classList.add('hidden');
    // the screen below comes back on top once the drawer has slid away
    ccBase = -1; clearTimeout(ccOverT); ccOverT = setTimeout(syncCcStack, 180);
    var under = topLayer();
    if (ccReturn && ccReturn.isConnected && reachable(ccReturn)) setFocus(ccReturn);
    else if (under) setFocus(under.el.querySelector('.f')); else focusFirstInView();
    if (S.picking) hint('OK adds or removes an app  ·  BACK when done');
    // the overlay app (control center over another app) ends once its drawer has slid away: the app below is untouched
    if (OVERLAY && !keepOverlay) setTimeout(function () { if (!S.cc && S.mode !== 'fireworks' && !topLayer()) endOverlay(); }, 190);
  }
  function paintPicture() {
    var m = S.pic.pictureMode, b = S.pic.backlight;
    var preset = currentPicturePreset();
    $('ccPictureMode').textContent = preset ? preset.name : MODE_NAMES[m] || m || 'Loading…';
    hook('picture', m);
    all('#cc [data-act="eco"]').forEach(function (x) { x.classList.toggle('on', m === 'eco'); });     // only if shown
    var gameOn = S.pic.gameOptimizerActive === true;
    all('#cc [data-act="game"]').forEach(function (x) { x.classList.toggle('on', gameOn); });
    var dashboard = document.querySelector('#cc [data-act="dashboard"]');
    dashboard.classList.toggle('on', gameOn);
    $('ccDashboardState').textContent = S.pic.gameOptimizerActive ? 'Game Optimizer on' :
      S.pic.gameOptimizerActive === false ? 'Game Optimizer off' : 'Game Dashboard';
    $('ccBrightFill').style.transform = 'scaleX(' + (isNaN(b) ? 0 : b / 100) + ')';
    $('ccBrightVal').textContent = isNaN(b) ? '--' : b;
  }
  var picSeq = 0;             // replies that are older than the latest change are ignored
  /* Picture presets (2.5.4). Every preset: your own list (Picture mode > hold OK to rename, hide or remove), or LG's modes
   * of every kind of picture (SDR, HDR, Dolby Vision; aurorad lists them all). Each one says whether the picture on
   * screen can use it (available), whether you hid it, and for which kinds of picture it exists (ranges). */
  var RANGE_NAMES = { sdr: 'SDR', hdr: 'HDR', dolby: 'Dolby Vision' };
  function allPicturePresets() {
    var cfg = (window.Aurora && window.Aurora.cfg) || {}, modes = S.pic.modes || PICTURE_MODES, all = S.pic.allModes || {};
    var hidden = Array.isArray(cfg.pictureHidden) ? cfg.pictureHidden : [], list;
    if (Array.isArray(cfg.picturePresets)) list = cfg.picturePresets.slice();
    else {
      var seen = {};
      list = [];
      modes.concat(all.sdr || [], all.hdr || [], all.dolby || []).forEach(function (mode) {
        if (seen[mode]) return;
        seen[mode] = true;
        list.push({ id: mode, mode: mode, name: MODE_NAMES[mode] || mode });
      });
    }
    return list.map(function (preset) {
      return Object.assign({}, preset, { available: modes.indexOf(preset.mode) >= 0, hidden: hidden.indexOf(preset.id) >= 0,
        ranges: Object.keys(RANGE_NAMES).filter(function (range) { return (all[range] || []).indexOf(preset.mode) >= 0; }) });
    });
  }
  // The presets the picture on screen can use, without the hidden ones: the picture cycle (◀ ▶) and the usual list.
  function picturePresets() {
    return allPicturePresets().filter(function (preset) { return preset.available && !preset.hidden; });
  }
  function selectPicturePreset(preset) {
    if (!preset) return Promise.resolve();
    return setMode(preset.mode, preset.backlight, preset.id);
  }
  /* The preset the picture is in now: the one you chose last while the TV is still in its mode (the TV can change the
   * backlight, and two presets can share a mode: the owner's "Dolby vision" preset is Cinema Home with its own
   * backlight, which used to show as "cinemaBright"), else the one with this mode and backlight, else this mode's. */
  function currentPicturePreset(presets) {
    presets = presets || allPicturePresets().filter(function (preset) { return preset.available; });
    var same = presets.filter(function (p) { return p.mode === S.pic.pictureMode; });
    if (!same.length) return undefined;
    return (S.pic.presetId && same.find(function (p) { return p.id === S.pic.presetId; })) ||
      same.find(function (p) { return p.backlight === S.pic.backlight; }) ||
      same.find(function (p) { return p.backlight === undefined; }) ||
      same.slice().sort(function (a, b) { return Math.abs(a.backlight - S.pic.backlight) - Math.abs(b.backlight - S.pic.backlight); })[0];
  }
  var pictureRead = null;
  function applyPicture(seq, p) {
    if (seq !== picSeq || !p) return;
    S.pic = { backlight: parseInt(p.backlight, 10), pictureMode: p.pictureMode || '',
      modes: Array.isArray(p.modes) && p.modes.length ? p.modes : PICTURE_MODES,
      allModes: p.allModes && typeof p.allModes === 'object' ? p.allModes : S.pic.allModes,
      presetId: typeof p.presetId === 'string' ? p.presetId : '',
      gameOptimizerActive: p.gameOptimizerActive, range: p.range || 'sdr' };
    paintPicture();
    hook('pictureUpdated');
  }
  function refreshPicture() {
    if (pictureRead) return pictureRead;
    var seq = picSeq;
    pictureRead = api('/picture').then(function (p) { applyPicture(seq, p); }).catch(function () {})
      .then(function () { pictureRead = null; });
    return pictureRead;
  }
  setInterval(function () {
    if (!document.hidden && (S.cc || (topLayer() && HOOKS.pictureUpdated))) refreshPicture();
  }, 2000);
  var brightT = 0;
  var modeRequest = Promise.resolve();
  function setMode(want, backlight, presetId) {
    var seq = ++picSeq;
    S.pic.pictureMode = want; S.pic.presetId = presetId || ''; paintPicture();
    modeRequest = modeRequest.then(function () { return api('/picture', { pictureMode: want, backlight: backlight, presetId: presetId }); }).then(function (p) {
      if (seq === picSeq && p && p.pictureMode !== want) toast('The TV did not accept ' + (MODE_NAMES[want] || want));
      applyPicture(seq, p);
    }).catch(needBackend);
    return modeRequest;
  }
  function setBrightness(v) {
    if (isNaN(v)) return;
    S.pic.backlight = Math.max(0, Math.min(100, Math.round(v))); picSeq++; paintPicture();
    clearTimeout(brightT);
    brightT = setTimeout(function () {
      var seq = ++picSeq;
      api('/picture', { backlight: S.pic.backlight }).then(function (p) { applyPicture(seq, p); }).catch(needBackend);
    }, 150);
  }
  function needBackend() { toast('This needs the Aurora backend'); }
  function cmd(name) { return api('/cmd/' + name).catch(needBackend); }
  var sleepSeq = 0;
  function paintSleep(left) {
    $('ccSleep').textContent = !left ? 'Off' : left < 60 ? 'Off in ' + left + ' min' : 'Off in ' + Math.floor(left / 60) + ' h ' + (left % 60) + ' min';
    document.querySelector('#cc [data-act="sleep"]').classList.toggle('on', !!left);
  }
  function setSleep(minutes) {
    var seq = ++sleepSeq;
    return api('/sleep', { minutes: minutes }).then(function (r) {
      if (!r || typeof r.minutesLeft !== 'number') throw new Error('old backend');
      if (seq === sleepSeq) paintSleep(r.minutesLeft);
      return r;
    });
  }
  var pixelTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  var pixelHistory = null;
  function pixelLastRun() {
    if (!pixelHistory) return 'last run: checking…';
    var at = pixelHistory.finishedAt;
    return typeof at === 'number' && isFinite(at) ? 'last completed ' + pixelTime.format(new Date(at)) : 'no completed run recorded';
  }
  function paintPixelCleaning(history) {
    function format(at) { return typeof at === 'number' && isFinite(at) ? pixelTime.format(new Date(at)) : 'Not recorded'; }
    pixelHistory = history || {};
    $('ccPixelActivated').textContent = 'Activated · ' + format(history.activatedAt);
    $('ccPixelFinished').textContent = 'Finished · ' + format(history.finishedAt);
    var act = S.cc && S.focus && S.focus.dataset.act;
    if (act === 'pixelCleaning' || act === 'pixelCleaningBig') ccHint(act);
  }
  // Read whenever Quick Settings opens with a Pixel Cleaning button or tile: its hint names the last completed run.
  function refreshPixelCleaning() {
    if (document.querySelector('#cc [data-act="pixelCleaningBig"].f, #cc [data-act="pixelCleaning"].f')) {
      api('/pixel-cleaning').then(paintPixelCleaning).catch(function () {});
    }
  }
  function refreshStatus() {
    var seq = sleepSeq;
    api('/status').then(function (s) {
      if (s.weather) { weatherCfg = s.weather; updateWeather(); }
      if (s.sleep && seq === sleepSeq) paintSleep(s.sleep.minutesLeft);
      var on = s.wired || (s.wifi && s.wifi.on);
      $('ccNet').textContent = s.wired ? 'Wired' : s.wifi && s.wifi.on ? (s.wifi.ssid || 'Wi-Fi') : 'Offline';
      document.querySelector('#cc [data-act="wifi"]').classList.toggle('on', !!on);
    }).catch(function () { $('ccNet').textContent = 'Unknown'; });
  }
  var ACTIONS = {
    screenOff: function () { closeCC(); cmd('screen-off'); },
    settings: function () { closeCC(); launchFirst(['com.palm.app.settings'], 'Settings'); },
    pictureCycle: function () { hook('picturePanel'); },
    bluetooth: function () { closeCC(); launchFirst(['com.palm.app.settings'], 'Settings'); },
    eco: function () { picSeq++; cmd('eco').then(refreshPicture); },
    game: function () { picSeq++; cmd('game').then(refreshPicture); },
    soundbar: function () {
      return cmd('soundbar').then(function (r) {
        if (r && !r.returnValue) toast(r.errorText || 'Could not send soundbar power');
      });
    },
    dashboard: function () {
      return api('/cmd/dashboard').then(function (r) {
        if (r && r.returnValue) closeCC();
        else toast('Could not open Game Dashboard');
      }).catch(needBackend);
    },
    plexSync: function () {
      toast('Syncing PC…');
      api('/plex/refresh', {}, 20000).then(function (r) {
        if (!r || !r.ok) throw new Error('failed');
        toast('The PC is scanning your libraries for new files');
      }).catch(function () { toast('Could not reach the PC'); });
    },
    screensaver: startFireworks,
    wallpaper: function () { changeWallpaper({ random: true }, true); },
    brightness: function () {},
    input: function () { hook('inputMenu'); },
    apps: function () { closeCC(); showView('apps'); },
    walls: function () { closeCC(); showView('walls'); },
    plex: function () { closeCC(); return openPlex(); }
  };
  // actions provided by the feature files
  ['cinema', 'wifi', 'dnd', 'sleep', 'profile', 'search', 'volume', 'recent', 'aurora', 'glassSettings'].forEach(function (name) {
    ACTIONS[name] = function () { hook(name); };
  });
  ACTIONS.picture = function () { hook('picturePanel'); };
  ACTIONS.pixelCleaning = ACTIONS.pixelCleaningBig = function () { hook('pixelCleaning'); };
  ACTIONS.wallpaperCycle = function () {
    if (!wallpaperAdjusting) { adjustWallpaper(true); return; }
    adjustWallpaper(false);
    return ACTIONS.walls();
  };

  /* ------------------------------------------------------------ actions: tap and hold */
  function activate(el) {
    if (!el) return;
    if (el.getAttribute('aria-disabled') === 'true') return;
    if (el.run) return el.run(el);
    if (el.classList.contains('tab')) return showView(el.dataset.view, true);
    if (el.id === 'qsBtn') return openCC();
    if (el.id === 'dockAdd') return startPicking();
    if (el.dataset.act) return ACTIONS[el.dataset.act]();
    if (el.dataset.input) return launchFirst([el.dataset.input], inputName(inputById(el.dataset.input)));
    if (el.dataset.wall) return changeWallpaper({ id: el.dataset.wall });
    if (el.dataset.app) {
      if (S.picking && el.closest('#appGrid')) return toggleDock(el.dataset.app);
      pulse(el); launch(el.dataset.app);
    }
  }
  // what holding OK (or the pointer button) does on this element, or null
  function holdAction(el) {
    if (!el) return null;
    if (el.hold) return function () { el.hold(el); };
    if (el.dataset.act === 'screenOff') return function () { hook('restartTv'); };
    if (el.dataset.app && !(S.picking && el.closest('#appGrid'))) return function () { openMenu(el); };
    if (el.dataset.input) return function () { openInputMenu(el); };
    if (el.dataset.wall) return function () { wallMenu(el); };
    if (el.closest('#cc') && ccGroup(el)) return function () { ccItemMenu(el); };     // Move (+ the button's extra)
    return null;
  }

  /* ------------------------------------------------------------ menu */
  var MI = {
    open: SVG('<path d="M8 5l11 7-11 7z"/>'),
    move: SVG('<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>'),
    width: SVG('<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M12 6v12"/>'),
    remove: SVG('<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>'),
    add: SVG('<path d="M12 5v14M5 12h14"/>')
  };
  function openMenu(el) {
    var id = el.dataset.app, inDock = $('dock').contains(el), docked = S.dock.indexOf(id) >= 0;
    S.menuAppId = id;
    var items = inDock
      ? [{ k: 'open', t: 'Open' }, { k: 'move', t: 'Move' }, { k: 'remove', t: 'Remove from dock' }, { k: 'add', t: 'Add apps…' }]
      : [{ k: 'open', t: 'Open' }, docked ? { k: 'remove', t: 'Remove from dock' } : { k: 'dockadd', t: 'Add to dock' }];
    items.forEach(function (it) { it.icon = MI[it.k === 'dockadd' ? 'add' : it.k]; });
    if (!inDock) items.push({ t: 'Hide from Apps', icon: MI.remove, run: function () { hook('hideApp', id); } });
    if ($('appGrid').contains(el) && S.apps[id] && S.apps[id].removable && window.auroraLocalKey) {
      items.push({ t: 'Delete app', icon: MI.remove, run: function () { confirmUninstall(id); } });
    }
    showMenu(el, titleOf(id), items);
  }
  function confirmUninstall(id) {
    var title = titleOf(id);
    hook('confirmUninstall', title, function () {
      toast('Uninstalling ' + title + '…');
      api('/apps/uninstall', { id: id, localKey: window.auroraLocalKey }, 40000).then(function () {
        indexApps(S.all.filter(function (app) { return app.id !== id; }));
        S.dock = S.dock.filter(function (appId) { return appId !== id; });
        store('apps', S.all); store('dock', S.dock);
        hook('appUninstalled', id);
        redrawApps();
        toast(title + ' uninstalled');
      }).catch(function () {
        toast('Could not confirm the uninstall');
        refresh();
      });
    });
  }
  function showMenu(el, heading, items) {
    setFocus(el);
    S.menuItems = items; S.menuSel = 0; S.mode = 'menu';
    var m = $('menu');
    m.innerHTML = '';
    var title = document.createElement('div'); title.className = 'mtitle'; title.textContent = heading; m.appendChild(title);
    S.menuItems.forEach(function (it, i) {
      var row = document.createElement('div'); row.className = 'mi'; row.dataset.i = i;
      row.innerHTML = it.icon + '<span>' + it.t + '</span>';
      m.appendChild(row);
    });
    paintMenu();
    var r = el.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = Math.round(Math.max(24, Math.min(1920 - w - 24, r.left + r.width / 2 - w / 2))) + 'px';
    var y = r.top - h - 24; if (y < 24) y = Math.min(1080 - h - 24, r.bottom + 12);
    m.style.top = Math.round(y) + 'px';
    m.classList.remove('hidden');
    if (glassURL) glassAt(m, parseFloat(m.style.left), parseFloat(m.style.top));
  }
  function paintMenu() { all('#menu .mi').forEach(function (el, i) { el.classList.toggle('sel', i === S.menuSel); }); }
  function closeMenu() { $('menu').classList.add('hidden'); if (S.mode === 'menu') S.mode = 'nav'; }
  function menuPick() {
    var item = S.menuItems[S.menuSel], k = item.k, id = S.menuAppId;
    closeMenu();
    if (item.run) return item.run();
    if (S.focus && S.focus.dataset.input) {
      if (k === 'open') activate(S.focus);
      else if (k === 'kind') changeInput({ id: S.menuInput, kind: item.v }).catch(needBackend);
      return;
    }
    if (k === 'open') { pulse(S.focus); launch(id); }
    else if (k === 'move') {
      S.mode = 'move'; dockTile(id).classList.add('moving');
      hint('◀ ▶  move   ·   OK  place');
    } else if (k === 'remove') {
      var i = S.dock.indexOf(id), neighbour = S.dock[i + 1] || S.dock[i - 1] || '';
      if (S.focus && $('dock').contains(S.focus)) { S.lastDock = neighbour; S.focus = null; }
      toggleDock(id);
    } else if (k === 'dockadd') toggleDock(id);
    else if (k === 'add') startPicking();
  }

  function moveBy(d) {
    var i = S.dock.indexOf(S.menuAppId), j = i + d;
    if (i < 0 || j < 0 || j >= S.dock.length) return;
    S.dock.splice(j, 0, S.dock.splice(i, 1)[0]);
    renderDock();
  }
  function endMove() {
    var t = dockTile(S.menuAppId); if (t) t.classList.remove('moving');
    S.mode = 'nav'; hint(''); saveDock();
  }

  /* ------------------------------------------------------------ fireworks */
  function fwSpeed() { var c = window.Aurora && window.Aurora.cfg; return (c && c.fwSpeed) || 'slow'; }
  // A dismissal may close the overlay before the backend has received the report.
  var fireworksToken = '', fireworksReports = Promise.resolve(), fireworksRequest = 0;
  function reportFireworks(showing, token) {
    token = token || fireworksToken;
    if (direct || !token) return;
    fireworksReports = fireworksReports.then(function () {
      return api('/screensaver', { showing: showing, overlay: OVERLAY, token: token }, 2000, true);
    }).catch(function () {});
  }
  function startFireworks() {
    if (S.mode === 'fireworks') return dismissFireworks();
    if (OVERLAY) return api('/cmd/screensaver').then(function (r) {
      if (r.returnValue === false || r.ok === false) toast('Could not toggle the screensaver');
    }).catch(needBackend);
    showFireworks();
  }
  function showFireworks(speed, token, acknowledged) {
    if (!window.Fireworks) { if (OVERLAY) endOverlay(); return; }
    /* In Aurora the screensaver (#fw, above every layer) covers what is on screen and leaves it there: a key brings the
     * viewer back to the same place. Before 2.5.1 it closed every screen first, so the TV submenu, the PC catalog or a
     * paused title was gone after the black screen ("0 fireworks") and only Home was left. */
    if (OVERLAY) closeOverlays(true);
    else { cancelHold(); if (S.mode === 'move') endMove(); if (S.mode === 'ccmove') endCcMove(); closeMenu(); closeCC(true); }
    var previous = fireworksToken;
    fireworksToken = token || previous || 'local-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    S.mode = 'fireworks';
    window.Fireworks.start(speed || fwSpeed());
    if (!acknowledged && fireworksToken !== previous) reportFireworks(true);
  }
  function stopFireworks() {
    if (!window.Fireworks) return;
    var was = S.mode === 'fireworks' || window.Fireworks.running;
    window.Fireworks.stop();
    if (S.mode === 'fireworks') S.mode = 'nav';
    if (was) reportFireworks(false);
    fireworksToken = '';
  }
  // Closing the overlay exposes the app already underneath it.
  function dismissFireworks() {
    stopFireworks();
    if (OVERLAY) endOverlay();
  }
  /* A short fade to black before an app opens from Recently opened, so Aurora's home screen does not flash up in between.
   * It stays black until the app is in front (Aurora hidden), 2.5 s at most. */
  var blackT = 0, blackLaunchT = 0, blackFrame = 0;
  function blackout(then) {
    var b = $('blackout');
    if (!b) { b = document.createElement('div'); b.id = 'blackout'; document.body.appendChild(b); }
    endBlackout(true);
    blackFrame = requestAnimationFrame(function () {
      if (!document.hidden) b.classList.add('on');
    });
    blackLaunchT = setTimeout(function () { if (!document.hidden && then) then(); }, 170);
    blackT = setTimeout(endBlackout, 2500);
  }
  function endBlackout(instant) {
    clearTimeout(blackT); clearTimeout(blackLaunchT); cancelAnimationFrame(blackFrame);
    var b = $('blackout'); if (!b || !b.classList.contains('on')) return;
    if (instant) b.style.transition = 'none';
    b.classList.remove('on');
    if (instant) { void b.offsetWidth; b.style.transition = ''; }
  }
  function cancelHold() {
    if (S.backHold) { clearTimeout(S.backHold); S.backHold = 0; }
    if (S.hold) { clearTimeout(S.hold.timer); S.hold = null; }
    if (S.mouseHold) { clearTimeout(S.mouseHold.timer); S.mouseHold = null; }
  }
  function closeOverlays(keepOverlay) {
    cancelHold();
    if (S.mode === 'move') endMove();
    closeMenu(); closeLayers(); closeCC(keepOverlay);
  }

  /* ------------------------------------------------------------ input */
  var idleT = 0, reportedAt = 0;
  // tell the backend the user is active, so its idle screensaver doesn't start while they use Aurora
  function reportActivity() {
    if (direct || Date.now() - reportedAt < 3000) return;
    reportedAt = Date.now();
    api('/cmd/activity').catch(function () {});
  }
  var playbackActivityTimer = 0;
  var activeMedia = new Set();
  var playbackReportedAt = 0;
  function playbackActivity() {
    activeMedia.forEach(function (media) {
      if (media.paused || media.ended || !document.body.contains(media)) activeMedia.delete(media);
    });
    if (document.hidden || !activeMedia.size) {
      clearInterval(playbackActivityTimer); playbackActivityTimer = 0;
      return;
    }
    if (!direct && Date.now() - playbackReportedAt >= 2800) {
      playbackReportedAt = Date.now();
      api('/cmd/media-active', null, 2000).catch(function () {});
    }
    if (!playbackActivityTimer) playbackActivityTimer = setInterval(playbackActivity, 3000);
  }
  if (!OVERLAY) {
    document.addEventListener('play', function (e) {
      if (e.target.tagName !== 'VIDEO' && e.target.tagName !== 'AUDIO') return;
      activeMedia.add(e.target); playbackActivity();
    }, true);
    ['pause', 'ended', 'emptied', 'error'].forEach(function (event) {
      document.addEventListener(event, function (e) {
        if (activeMedia.delete(e.target)) { reportActivity(); playbackActivity(); }
      }, true);
    });
  }
  function poke() {
    document.body.classList.remove('idle');
    clearTimeout(idleT); idleT = setTimeout(function () { document.body.classList.add('idle'); }, 20000);
  }
  var DIRS = {}; DIRS[K.LEFT] = 'left'; DIRS[K.UP] = 'up'; DIRS[K.RIGHT] = 'right'; DIRS[K.DOWN] = 'down';

  document.addEventListener('keydown', function (e) {
    // webOS sends 1536 / 1537 when the Magic Remote's pointer appears / hides (it hides ~5 s after the remote stops
    // moving). They are not button presses: they used to close the fireworks by themselves after about 5 seconds.
    if (e.keyCode === 1536 || e.keyCode === 1537) return;
    poke();
    if (S.mode === 'fireworks') reportedAt = 0;      // always report the key that closes the screensaver
    reportActivity();
    var k = e.keyCode;
    if (backGuard) {                                  // the BACK that opened Recently opened is still held (see guarded)
      if ((k === K.BACK || k === K.ESC) && guarded()) { e.preventDefault(); return; }
      backGuard = 0;
    }
    if (hook('introKey')) { e.preventDefault(); S.okDown = k === K.OK; return; }
    if (S.mode === 'fireworks') {
      e.preventDefault();
      S.okDown = k === K.OK;           // so the matching keyup / auto-repeat does nothing
      dismissFireworks();
      return;
    }
    var L = topLayer();
    if (L && L.onMedia && L.onMedia(k, e)) { e.preventDefault(); return; }
    var typing = !!(L && L.onChar);    // a screen with a keyboard: letters and Backspace belong to it
    var back = k === K.BACK || k === K.ESC || (k === K.BKSP && !typing), dir = DIRS[k];
    if (back || dir || k === K.OK) e.preventDefault();
    if (typing && (k === K.BKSP || (e.key && e.key.length === 1))) { e.preventDefault(); return L.onChar(k === K.BKSP ? '\b' : e.key); }
    if (k === K.OK) {
      if (S.okDown) return;            // auto-repeat while held
      S.okDown = true;
      if (S.mouseHold || (S.focus === pointerPressedEl && Date.now() - pointerPressedAt < 150)) return;
      if (S.mode === 'menu') return menuPick();
      if (S.mode === 'move') return endMove();
      if (S.mode === 'ccmove') return endCcMove();
      var el = S.focus, held = holdAction(el);
      if (!held) return activate(el);
      var h = S.hold = { el: el, timer: 0 };
      h.timer = setTimeout(function () {
        if (S.hold !== h) return;
        S.hold = null;
        if (S.okDown && h.el === S.focus && h.el.isConnected && reachable(h.el) && !document.hidden) held();
      }, LONG_MS);
      return;
    }
    if (S.hold || (S.backHold && !back)) cancelHold();
    if (S.mode === 'menu') {
      var n = S.menuItems.length;
      if (k === K.UP) { S.menuSel = (S.menuSel + n - 1) % n; paintMenu(); }
      else if (k === K.DOWN) { S.menuSel = (S.menuSel + 1) % n; paintMenu(); }
      else if (back || k === K.LEFT || k === K.RIGHT) closeMenu();
      return;
    }
    if (S.mode === 'move') {
      if (k === K.LEFT) moveBy(-1);
      else if (k === K.RIGHT) moveBy(1);
      else if (back) endMove();
      return;
    }
    if (S.mode === 'ccmove') {
      if (dir) ccMoveBy(dir); else if (back) endCcMove();
      return;
    }
    if (L) {
      if (back) { if (!(L.onBack && L.onBack())) popLayer(L); return; }
      if (dir && !(L.onKey && L.onKey(dir))) navigate(dir);
      return;
    }
    if (back) {
      // BACK acts at once. Holding it opens the recent apps: the backend sees the long press in every app (tv/aurorad.js)
      if (e.repeat) return;
      if (S.cc && wallpaperAdjusting) return adjustWallpaper(false);
      // opened over another app by the Settings button: BACK goes back to that app
      if (S.cc) { var from = ccFrom; closeCC(); if (from) launch(from); return; }
      return goBack();
    }
    if (!dir) return;
    if (S.cc && (dir === 'left' || dir === 'right') && S.focus && S.focus.dataset.act === 'brightness')
      return setBrightness(S.pic.backlight + (dir === 'left' ? -5 : 5));
    if (S.cc && wallpaperAdjusting && (dir === 'left' || dir === 'right'))
      return changeWallpaper({ direction: dir === 'left' ? -1 : 1 });
    if (S.cc && (dir === 'left' || dir === 'right') && S.focus && S.focus.dataset.act === 'pictureCycle') {
      return refreshPicture().then(function () {
        var presets = picturePresets();
        if (!presets.length) return hook('picturePanel');
        var selected = currentPicturePreset(presets);
        var at = presets.findIndex(function (p) { return selected && p.id === selected.id; });
        var next = at < 0 ? (dir === 'left' ? presets.length - 1 : 0) :
          (at + (dir === 'left' ? presets.length - 1 : 1)) % presets.length;
        return selectPicturePreset(presets[next]);
      });
    }
    navigate(dir);
  });
  document.addEventListener('keyup', function (e) {
    var k = e.keyCode;
    if (k === K.BACK || k === K.ESC) backGuard = 0;  // let go: BACK works normally again
    if (k !== K.OK) return;
    S.okDown = false;
    var h = S.hold; if (!h) return;
    clearTimeout(h.timer); S.hold = null;
    if (h.el === S.focus) activate(h.el);
  });

  function focusable(t) { return t && t.closest ? t.closest('.f') : null; }
  var mouseX = -1, mouseY = -1, pointerPressedAt = 0, pointerPressedEl = null;
  document.addEventListener('mousemove', function (e) {
    poke();
    // ignore "moves" caused by content scrolling under a resting pointer
    if (e.clientX === mouseX && e.clientY === mouseY) return;
    mouseX = e.clientX; mouseY = e.clientY;
    if (S.mouseHold && !S.mouseHold.fired && (Math.abs(e.clientX - S.mouseHold.x) > 12 || Math.abs(e.clientY - S.mouseHold.y) > 12 ||
        !S.mouseHold.el.contains(e.target))) {
      clearTimeout(S.mouseHold.timer); S.mouseHold = null;
    }
    if (S.mode === 'fireworks' || S.mode === 'move' || S.mode === 'ccmove') return;
    var row = e.target.closest && e.target.closest('#menu .mi');
    if (S.mode === 'menu') { if (row) { S.menuSel = +row.dataset.i; paintMenu(); } return; }
    var el = focusable(e.target);
    if (el && el !== S.focus && reachable(el)) setFocus(el);
  });
  document.addEventListener('mousedown', function (e) {
    poke();
    S.swallowClick = 0;
    if (S.mode === 'fireworks') reportedAt = 0;
    reportActivity();
    if (e.button !== 0) return;
    pointerPressedAt = Date.now();
    pointerPressedEl = focusable(e.target);
    if (S.hold) { clearTimeout(S.hold.timer); S.hold = null; }
    if (S.mode === 'fireworks') { S.swallowClick = Date.now() + 1000; dismissFireworks(); return; }
    if (S.mode === 'menu') { if (!$('menu').contains(e.target)) { closeMenu(); S.swallowClick = Date.now() + 1000; } return; }
    if (S.mode === 'move') { endMove(); S.swallowClick = Date.now() + 1000; return; }
    if (S.mode === 'ccmove') { endCcMove(); S.swallowClick = Date.now() + 1000; return; }
    if (!topLayer() && S.cc && !$('cc').contains(e.target)) { closeCC(); S.swallowClick = Date.now() + 1000; return; }
    var el = pointerPressedEl;
    if (el && !reachable(el)) return;
    var held = holdAction(el);
    if (!held) return;
    var h = S.mouseHold = { el: el, x: e.clientX, y: e.clientY, timer: 0, fired: false };
    h.timer = setTimeout(function () {
      if (S.mouseHold !== h || !h.el.isConnected || !reachable(h.el) || document.hidden) return;
      h.fired = true;
      held();
    }, LONG_MS);
  });
  document.addEventListener('mouseup', function () {
    if (S.mouseHold) {
      clearTimeout(S.mouseHold.timer);
      if (S.mouseHold.fired) S.swallowClick = Date.now() + 1000;
      S.mouseHold = null;
    }
  });
  window.addEventListener('blur', function () { cancelHold(); S.okDown = false; });
  document.addEventListener('click', function (e) {
    if (S.mouseHold) {
      clearTimeout(S.mouseHold.timer);
      if (S.mouseHold.fired) S.swallowClick = Date.now() + 1000;
      S.mouseHold = null;
    }
    if (S.swallowClick > Date.now()) { S.swallowClick = 0; return; }
    if (S.mode === 'menu') {
      var row = e.target.closest('#menu .mi');
      if (row) { S.menuSel = +row.dataset.i; menuPick(); }
      return;
    }
    if (S.mode !== 'nav') return;
    var el = focusable(e.target); if (!el || !reachable(el)) return;
    setFocus(el);
    if (el.matches('input[type="range"]')) return;
    var wallpaperStep = e.target.closest('[data-wall-step]');
    if (wallpaperStep && wallpaperAdjusting && el.dataset.act === 'wallpaperCycle')
      return changeWallpaper({ direction: Number(wallpaperStep.dataset.wallStep) });
    if (el.dataset.act === 'brightness') {
      var r = el.querySelector('.track').getBoundingClientRect();
      if (e.clientX >= r.left - 10 && e.clientX <= r.right + 10) setBrightness((e.clientX - r.left) / r.width * 100);
      return;
    }
    activate(el);
  });
  document.addEventListener('wheel', function (e) {
    poke();
    if (S.mode === 'fireworks') return dismissFireworks();
    if (S.mode !== 'nav' || S.cc || topLayer()) return;
    if (S.view === 'home') {
      if ($('dock').contains(S.focus) || $('hdmiRow').contains(S.focus)) navigate(e.deltaY > 0 ? 'right' : 'left'); else focusDock();
    } else { var gw = viewEl().querySelector('.gridWrap'); if (gw) gw.scrollTop += e.deltaY; }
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
  var drawnApps = '', drawnDock = '';
  function indexApps(list) {
    S.all = Array.isArray(list) ? list.filter(function (app) { return app && typeof app.id === 'string' && appAllowed(app.id); }) : [];
    S.apps = Object.create(null);
    S.all.forEach(function (a) { S.apps[a.id] = a; });
  }
  function redrawApps() {
    var sig = JSON.stringify(S.all), dock = JSON.stringify(S.dock);
    if (sig !== drawnApps) {         // rebuild tiles only when icons/titles changed (keeps it smooth)
      drawnApps = sig;
      var focusedId = S.focus && $('dock').contains(S.focus) ? S.focus.dataset.app : '';
      if (focusedId) S.focus = null;
      $('dock').innerHTML = '';
      renderDock();
      if (S.view === 'apps') renderAppGrid();
      var previous = focusedId && dockTile(focusedId);
      if (previous && !S.cc && !topLayer()) setFocus(previous);
      else if (!S.focus || !S.focus.isConnected) focusFirstInView();
    } else if (dock !== drawnDock) { renderDock(); paintAppGrid(); }
    drawnDock = dock;
  }
  var refreshRead = null, refreshRetry = 0;
  function refresh() {
    if (refreshRead) return refreshRead;
    clearTimeout(refreshRetry);
    loadInputs();
    refreshRead = fetchAll().then(function (r) {
      if (S.mode === 'move' || S.mode === 'menu' || S.hold || S.mouseHold) {
        refreshRetry = setTimeout(function () { if (!document.hidden) refresh(); }, 750);
        return;
      }
      indexApps(r[0].apps || []);
      // keep dock entries for installed apps only
      S.dock = (Array.isArray(r[1].dock) ? r[1].dock : []).filter(function (id) { return S.apps[id]; });
      if (JSON.stringify(S.all) !== drawnApps) store('apps', S.all);
      if (JSON.stringify(S.dock) !== JSON.stringify(load('dock', []))) store('dock', S.dock);
      hook('apps', S.all);
      if (r[2] && r[2].weather) { weatherCfg = r[2].weather; store('weatherCfg', weatherCfg); }
      redrawApps();
    }).catch(function (e) {
      // In the first 90 s the backend may still be starting (a cold start brings Aurora up before aurorad listens):
      // no message then, and a quicker retry.
      var starting = performance.now() < 90000;
      if (!starting) toast('Could not read installed apps: ' + (e && e.message || 'unknown'));
      refreshRetry = setTimeout(function () { if (!document.hidden) refresh(); }, starting ? 3000 : 10000);
    }).then(function () { refreshRead = null; });
    return refreshRead;
  }

  function launchParams() {
    try { return JSON.parse((window.PalmSystem && window.PalmSystem.launchParams) || '{}') || {}; } catch (e) { return {}; }
  }
  var paramsAt = 0;                        // a launch with a job just came in: the page becoming visible must not undo it
  /* Each launch from the backend carries the time it was made (_t). webOS can hand Aurora its previous parameters again
   * on a later relaunch (the Home button used to bring back the fireworks that were last started over HDMI), so only a
   * launch newer than every one already handled is acted on, and one older than 30 s is ignored. */
  var handledT = 0;
  function fresh(p) {
    if (!p || typeof p !== 'object') return {};
    if (p._t) {
      if (handledT > Date.now() + 60000) handledT = 0;          // the TV's clock was set back
      if (p._t <= handledT || Math.abs(Date.now() - p._t) > 30000) return null;
      handledT = p._t;
    }
    return p;
  }
  function goHome() {
    paramsAt = Date.now();
    if (S.view === 'home' && !S.layers.length && !S.cc && S.mode === 'nav') return;
    closeOverlays();
    if (S.view !== 'home') showView('home', false, true); else focusDock();
  }
  /* Holding BACK in another app opens Recently opened while BACK is still down. Until it is let go (4 s at most), its
   * auto-repeat must not close the screen again, and webOS's own long-BACK action (it opens Home after about 1.5 s) must
   * not take it away: both used to make the screen flicker and Recently opened vanish. */
  var backGuard = 0, shownAt = 0;
  function guarded() { return backGuard && Date.now() - backGuard < 4000; }
  function justShown() { return document.hidden || Date.now() - shownAt < 1000; }
  // relaunch: Aurora was already running and was opened again (Home button, BACK out of an app, a remote button)
  function handleParams(p, relaunch) {
    p = fresh(p);
    if (!p) return;
    // Preloaded by aurorad (2.5.5): the overlay loads hidden and waits; the Settings or Input button then only shows it.
    if (OVERLAY && p.preload) {
      mark('preloaded');
      // The drawer's values (picture mode, network, sleep, buttons) are read while it waits, so it does not arrive with
      // placeholders that change a moment later; they are read again after the glide (ccGlided).
      hook('ccOpen'); refreshStatus(); refreshPicture(); refreshConnectionFeatures(); refreshPixelCleaning();
      return;
    }
    var request = ++fireworksRequest;
    endBlackout(true);
    if (p.fireworks) {
      if (!p.fwAuto) return showFireworks(p.fwSpeed, p.fwToken);
      // The foreground can change while webOS is still opening the overlay.
      function accepted(reply) {
        if (request !== fireworksRequest || document.hidden || !reply.accepted) {
          if (reply.accepted) reportFireworks(false, p.fwToken);
          if (request === fireworksRequest && OVERLAY && !S.cc && !topLayer()) endOverlay();
          return;
        }
        showFireworks(p.fwSpeed, p.fwToken, true);
      }
      return api('/screensaver', { showing: true, overlay: OVERLAY, token: p.fwToken }, 2000, true)
        .then(accepted, function () { accepted({ accepted: false }); });
    }
    if (p.stopFireworks) {
      paramsAt = Date.now();
      if (S.mode === 'fireworks') dismissFireworks();
      else if (OVERLAY && !S.cc && !topLayer()) endOverlay();
      return;
    }
    stopFireworks();
    if (p.controlCenter) {                 // toggle, so the same remote button closes it again
      mark('open');
      paramsAt = Date.now();
      // p.fallback: webOS opens the page after a direct opening (directOpen) did not confirm: it stays open
      if (S.cc && p.fallback) return;
      if (S.cc) { var back = ccFrom; closeCC(); if (back) launch(back); }
      else if (OVERLAY) { closeOverlays(true); overlayGlass(); openCC(); ccFrom = p.returnTo || ''; }
      else {
        // In Aurora: over whatever is on screen (the TV submenu, a playing title, settings), which stays below it.
        cancelHold(); if (S.mode === 'move') endMove(); closeMenu();
        S.layers.filter(function (L) { return L.inputPicker; }).forEach(function (L) { popLayer(L); });
        openCC(); ccFrom = p.returnTo || '';
      }
      return;
    }
    if (p.inputs) {
      paramsAt = Date.now();
      // The Input button opens the picker over whatever is on screen (the TV submenu, a playing title, settings) and
      // closes it again; it no longer closes those screens and drops the viewer on Home.
      var picker = S.layers.filter(function (L) { return L.inputPicker; })[0];
      if (picker) {
        popLayer(picker);
        if (OVERLAY && !S.layers.length && !S.cc) endOverlay();
        return;
      }
      if (OVERLAY) { closeOverlays(true); overlayGlass(); }
      else { cancelHold(); if (S.mode === 'move') endMove(); closeMenu(); if (S.cc) closeCC(); }
      hook('inputMenu');
      return;
    }
    if (p.recents) {
      paramsAt = Date.now();
      if (p.hold && !OVERLAY) backGuard = Date.now();
      var instant = justShown();             // coming from another app: appear at once, no slide while Aurora is redrawn
      closeOverlays(true);
      hook('openRecents', p.recent, { instant: OVERLAY || instant, returnTo: p.returnTo });
      return;
    }
    if (p.view === 'plex' || p.open === 'openPlex') { paramsAt = Date.now(); closeOverlays(true); return openPlex(p.resumePc === true); }
    if (p.view && VIEW_IDS[p.view]) { paramsAt = Date.now(); closeOverlays(); showView(p.view); return; }
    if (p.open && HOOKS[p.open]) { paramsAt = Date.now(); closeOverlays(); hook(p.open); return; }   // from the overlay
    if (OVERLAY) { if (!S.cc) { overlayGlass(); openCC(); } return; }
    // the Home button, and anything else that opens Aurora: its Home tab (not webOS's own long-BACK relaunch, see above)
    // aurorad closed the web browser just before the TV ran out of memory (tv/aurorad.js memoryGuard, 2.5.2)
    if (p.memoryNote) toast('The web browser was closed: the TV was about to run out of memory.');
    // Home from the browser the TV submenu opened (watched.cx): back to the TV submenu, see backFromSite
    if (backFromSite() || Date.now() - siteReturnAt < 1500) return;
    if (p.home) return goHome();
    if (relaunch && !guarded()) goHome();
  }
  /* The TV submenu's "Play on watched.cx" opens the title in the TV's browser, where watched.cx may first show its
   * "Verify you are human" check (Cloudflare). Aurora never answers that check: the viewer does, on the page. When Aurora
   * comes back (BACK out of the browser, or the Home button while the browser is in front, within 30 minutes), the TV
   * submenu and its player are still there and the player asks Aurora's servers again (watched-player.js). Otherwise,
   * coming back to Aurora closes its screens as before. */
  var siteTrip = 0, siteReturnAt = 0;
  function backFromSite() {
    if (!siteTrip) return false;
    var pending = Date.now() - siteTrip < 30 * 60000 && S.layers.length > 0;
    siteTrip = 0;
    if (!pending) return false;
    siteReturnAt = paramsAt = Date.now();
    closeMenu(); if (S.cc) closeCC();
    var L = topLayer();
    if (L && (!S.focus || !S.focus.isConnected || !L.el.contains(S.focus))) setFocus(L.el.querySelector('.f'));
    hook('siteReturn');
    return true;
  }
  /* Quick Settings and the input picker straight from aurorad (2.5.5): while Aurora is in front, aurorad answers this
     waiting request with the button's launch parameters instead of asking webOS to relaunch Aurora, which saves the round
     trip through webOS. The overlay app does not listen (aurorad launches it). */
  /* The preloaded overlay (2.5.5) waits the same way while it is hidden (?overlay=1): the Settings or Input button reaches
     it straight from aurorad, and it shows itself (directOpen) instead of webOS launching it. */
  var listening = false, preloadedPage = false;
  function listenPage() {
    var overlayWaits = OVERLAY && preloadedPage && document.hidden;
    if (listening || (OVERLAY ? !overlayWaits : document.hidden)) return;
    listening = true;
    api('/page-events' + (OVERLAY ? '?overlay=1' : ''), undefined, 30000).then(function (r) {
      listening = false;
      if (r && r.params) {
        if (OVERLAY) return directOpen(r.params);
        if (!document.hidden) handleParams(r.params, true);
      }
      // webOS freezes the timers of the hidden overlay (2.5.5: one request, then none), so it asks again at once
      if (OVERLAY) listenPage(); else setTimeout(listenPage, 20);
    }, function () {
      listening = false;
      setTimeout(listenPage, 3000);                 // aurorad not answering: try again a little later
    });
  }
  /* Shows the preloaded overlay with webOS's activate and opens what the button asked for. aurorad waits for the answer
     (/overlay-ack): shown with the remote's focus, or not, and then lets webOS launch it (params.fallback). */
  function directOpen(params) {
    var sys = window.webOSSystem && typeof window.webOSSystem.activate === 'function' ? window.webOSSystem :
      window.PalmSystem && typeof window.PalmSystem.activate === 'function' ? window.PalmSystem : null;
    function ack(shown, why) { api('/overlay-ack', { shown: shown, why: why || '' }, 3000).catch(function () {}); }
    if (!sys) return ack(false, 'no activate');
    preloadedPage = false;
    function shown() {
      document.removeEventListener('visibilitychange', shown);
      if (document.hidden) return;
      if (!document.hasFocus || document.hasFocus()) return ack(true);
      // Shown, but the remote's keys may come a moment later; without them aurorad lets webOS launch it (params.fallback
      // keeps the drawer open), which gives them.
      var timer = setTimeout(function () { window.removeEventListener('focus', got); ack(false, 'no key focus'); }, 200);
      function got() { clearTimeout(timer); window.removeEventListener('focus', got); ack(true); }
      window.addEventListener('focus', got);
    }
    document.addEventListener('visibilitychange', shown);
    try { sys.activate(); } catch (e) { document.removeEventListener('visibilitychange', shown); return ack(false, 'activate failed'); }
    handleParams(params, true);
    if (!document.hidden) shown();
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) listenPage(); });
  document.addEventListener('webOSRelaunch', function (e) {
    var d = e && e.detail;
    try { handleParams(d && Object.keys(d).length ? d : launchParams(), true); }
    finally { if (window.PalmSystem && typeof window.PalmSystem.activate === 'function') window.PalmSystem.activate(); }
  });
  var refreshedAt = 0, visT = 0;
  document.addEventListener('visibilitychange', function () {
    S.okDown = false;
    clearTimeout(visT);
    if (document.hidden) {            // another app took over
      fireworksRequest++;
      cancelHold();
      endBlackout(true);
      if (S.mode === 'fireworks') dismissFireworks();
      playbackActivity();
      return;
    }
    shownAt = Date.now();
    tick();
    if (OVERLAY) return;
    // The HDMI dots on Home are read at once when Aurora comes back (the TV answers in about 20 ms), not after the
    // slide-in delay or the next poll.
    loadInputs();
    playbackActivity();
    if (!backFromSite() && S.mode !== 'fireworks' && Date.now() - paramsAt > 1500 && !guarded()) closeOverlays();
    // after the page and whatever opened it (recent apps, control center) have finished sliding in: rebuilding the dock
    // or decoding a wallpaper during the animation is what made it stutter
    visT = setTimeout(function () {
      flushWallpaper();
      updateWallpaper();
      if (Date.now() - refreshedAt > 60000) { refreshedAt = Date.now(); refresh(); }
      hook('visible');
    }, 700);
  });

  /* ------------------------------------------------------------ boot */
  all('[data-icon]').forEach(function (el) { el.innerHTML = UI[el.dataset.icon] || ''; });
  $('pcTab').run = openPlex;
  $('tvTab').run = openWatched;
  $('qsBtn').innerHTML = UI.sliders;
  indexApps(load('apps', []));
  paintTemperature();
  var cachedInputs = load('inputs', null);
  // The overlay's input picker lists the last known inputs at once and corrects them when the TV answers.
  if (OVERLAY && cachedInputs && Array.isArray(cachedInputs.inputs)) { S.inputs = cachedInputs.inputs; S.logos = cachedInputs.logos || {}; }
  if (!OVERLAY) {
  if (cachedInputs && Array.isArray(cachedInputs.inputs)) { S.inputs = cachedInputs.inputs; S.logos = cachedInputs.logos || {}; renderInputs(); }
  loadInputs();                           // the dots from the TV straight away, before the rest of the start-up reads
  var cachedDock = load('dock', []);
  S.dock = Array.isArray(cachedDock) ? cachedDock.filter(function (id) { return !!S.apps[id]; }) : [];
  document.body.dataset.view = 'home';
  all('#tabs .tab')[0].classList.add('on');
  if (!wallId.test(localDay)) setWallpaper(load('wpUrl', ''));
  tick(); poke();
  redrawApps();
  refreshedAt = Date.now();
  /* Crash audit (2.5.1): the page tells aurorad when it starts (a start that is not the TV's own start means webOS ended
     Aurora meanwhile) and which script errors happen, so /tmp/aurorad.log shows them next to the app changes and memory. */
  (function () {
    var reported = 0;
    function report(event, detail, tries) {
      if (!tries && reported++ >= 12) return;
      api('/launcher-event', { event: event, detail: String(detail || '').slice(0, 280) }, 4000).catch(function () {
        // at a cold start aurorad may not listen yet: the start report is sent again for a minute
        if (event === 'start' && (tries || 0) < 12) setTimeout(function () { report(event, detail, (tries || 0) + 1); }, 5000);
      });
    }
    window.addEventListener('error', function (e) {
      report('error', (e.message || 'error') + ' at ' + String(e.filename || '').split('/').pop() + ':' + (e.lineno || 0));
    });
    window.addEventListener('unhandledrejection', function (e) {
      var r = e.reason; report('rejection', r && (r.stack || r.message) || r);
    });
    setTimeout(function () {
      var nav = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      report('start', 'page ready ' + Math.round(nav ? nav.domContentLoadedEventEnd : performance.now()) + ' ms' +
        (document.hidden ? ', hidden' : '') + ', JS heap ' +
        (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) + ' MB' : '?'));
    }, 3000);
  })();
  function deferredHeader(id, prepare) {
    var tab = $(id);
    tab.setAttribute('aria-disabled', 'true'); tab.classList.add('loadingTab');
    function load() {
      if (document.hidden) { setTimeout(load, 2000); return; }
      prepare().then(function () {
        tab.setAttribute('aria-disabled', 'false'); tab.classList.remove('loadingTab');
      }).catch(function () { setTimeout(load, 5000); });
    }
    // After the first paint and the first key presses: in an idle moment, so parsing the scripts never delays a key.
    setTimeout(function () {
      if (window.requestIdleCallback) window.requestIdleCallback(load, { timeout: 2500 }); else load();
    }, 1600);
  }
  // The PC header opens the PC player, so its themed catalog (and the Plex reads behind it) is prepared only when the
  // previous PC appearance is chosen. The TV header is ready once its scripts load; Watched's Home is read behind it
  // into the TV submenu's copy (tv-submenu.js prefetch), so a slow Watched never keeps the header disabled.
  // (The saved settings are read by features.js, which runs after this file: decide once every script has run.)
  document.addEventListener('DOMContentLoaded', function () {
    if (prefersThemedPc()) deferredHeader('pcTab', function () {
      return preparePc().then(function () {
        return api('/plex/status', undefined, 5000).then(function (status) {
          if (status.linked) return api('/plex/sections', undefined, 12000);
        }).catch(function () { /* PC player can still offer its own sign-in or retry. */ });
      });
    });
  });
  deferredHeader('tvTab', function () {
    return prepareWatched().then(function () {
      var cfg = window.Aurora && window.Aurora.cfg;
      if ((!cfg || cfg.tvLaunchMode === 'watched') && window.Aurora.tvPrefetch) window.Aurora.tvPrefetch();
    });
  });
  setTimeout(function () {
    refresh().then(function () { if (!document.hidden) updateWeather(); });
  }, 100);
  // The full wallpaper replaces the small preview. Since 2.5.1 it is the 1920x1080 screen copy (aurorad), a quarter of
  // the 4K file's decoding work, so it comes at 1.2 s instead of 2.6 s.
  setTimeout(function () { if (!document.hidden) updateWallpaper(); }, 1200);
  setInterval(function () { if (!document.hidden) updateWallpaper(); }, 5000);
  setInterval(updateWeather, WEATHER_REFRESH_MS);
  setInterval(function () {
    if (!document.hidden && S.view === 'home' && !S.cc && !topLayer() && S.mode === 'nav') loadInputs();
  }, 2000);
  } else {
    tick();
  }
  window.Aurora = {
    API: API, S: S, K: K, SVG: SVG, UI: UI, KIND_ICONS: KIND_ICONS, ICONS: ICONS, hooks: HOOKS, overlay: OVERLAY, endOverlay: endOverlay,
    openPlex: openPlex, openNativePlex: openNativePlex,
    openPcSettings: function () { return openNativePlex({ aurora: { settings: true } }); },
    // A title in Watched's own player, in the TV's web browser (the TV submenu's fallback, app/watched-player.js).
    openSite: function (url) {
      if (!/^https:\/\/watched\.cx\/(?:tv|movie)\/\d+(?:\?s=\d+&e=\d+)?$/.test(url || '')) return;
      siteTrip = Date.now();                // set first: Aurora is hidden as soon as the browser comes in front
      tryLaunch('com.webos.app.browser', { target: url }).then(function (ok) {
        if (!ok) { siteTrip = 0; toast('Could not open the web browser'); }
      });
    },
    MODES: PICTURE_MODES, MODE_NAMES: MODE_NAMES, RANGE_NAMES: RANGE_NAMES, picturePresets: picturePresets,
    allPicturePresets: allPicturePresets, selectPicturePreset: selectPicturePreset,
    currentPicturePreset: currentPicturePreset,
    api: api, store: store, load: load, loadAsset: loadAsset, toast: toast, hint: hint, iconURL: iconURL, makeTile: makeTile, titleOf: titleOf,
    setFocus: setFocus, focusDock: focusDock, activeTab: activeTab, pushLayer: pushLayer, popLayer: popLayer, closeLayers: closeLayers, topLayer: topLayer,
    showMenu: showMenu, showView: showView, openCC: openCC, closeCC: closeCC, tryLaunch: tryLaunch, launch: launch, launchFirst: launchFirst,
    renderDock: renderDock, saveDock: saveDock, setMode: setMode, refreshPicture: refreshPicture, setSleep: setSleep,
    paintPixelCleaning: paintPixelCleaning, needBackend: needBackend,
    inputById: inputById, inputName: inputName, inputIcon: inputIcon, inputState: inputState, INPUT_STATES: INPUT_STATES,
    renderAppGrid: renderAppGrid,
    renderInputs: renderInputs, loadInputs: loadInputs, changeInput: changeInput, launchParams: launchParams,
    closeOverlays: closeOverlays, scrollDock: scrollDock,
    goHome: goHome, applyCcOrder: applyCcOrder, blackout: blackout, renderCcRound: renderCcRound, renderCcGrid: renderCcGrid,
    wallpaperEdit: wallpaperEdit,
    renderTabs: renderTabs, OPTIONAL_TABS: OPTIONAL_TABS, CC_GRID_DEFAULT: CC_GRID_DEFAULT,
    CC_BUTTONS: CC_BUTTONS, CC_DEFAULT: CC_DEFAULT, CC_FEATURE_IDS: CC_FEATURE_IDS, ccName: ccName,
    weatherPlace: function () { return weatherCfg; },
    CLOCK_ZONES: CLOCK_ZONES, paintClock: function () { paintClock(); paintTemperature(); },
    setWeatherPlace: function (w) { weatherCfg = w; store('weatherCfg', w); updateWeather(); },
    placeGlass: placeGlass, startFireworks: startFireworks, reportActivity: function () { reportedAt = 0; reportActivity(); }
  };
  if (OVERLAY) {
    /* In the overlay, whatever needs the whole screen is handed to the launcher (which then comes in front), and launching
     * an app or input ends the overlay. */
    var plainLaunch = tryLaunch;
    var toLauncher = function (params) {
      return function () {
        api('/home').then(function (h) { return plainLaunch(h.launcherId || SELF, params); })
          .catch(function () { return plainLaunch(SELF, params); }).then(function (ok) {
            if (ok) endOverlay(); else toast('Could not open Aurora');
          });
      };
    };
    ACTIONS.apps = toLauncher({ view: 'apps' }); ACTIONS.walls = toLauncher({ view: 'walls' });
    // the saved PC appearance first (2.5.3, knownPcChoice): an empty cache opened the PC player's menu instead
    ACTIONS.plex = function () { return knownPcChoice().then(function () { return prefersThemedPc() ? toLauncher({ view: 'plex' })() : openNativePlex(); }); };
    ACTIONS.recent = function () { cmd('recents'); };
    ['search', 'cinema'].forEach(function (n) { ACTIONS[n] = toLauncher({ open: n }); });
    window.Aurora.loadOverlayApps = function () {
      return api('/apps').then(function (r) {
        indexApps(r.apps || []); store('apps', S.all);
      }).catch(function () {});
    };
    window.Aurora.tryLaunch = tryLaunch = function (id, params) {
      return plainLaunch(id, params).then(function (ok) { if (ok) endOverlay(); return ok; });
    };
  }
  document.addEventListener('DOMContentLoaded', function () {
    mark('ready');
    handleParams(launchParams());
    listenPage();
  });
  window.Aurora.mark = mark;
})();
