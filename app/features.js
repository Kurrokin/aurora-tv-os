/* Aurora features: themes, greeting, notifications, control-center panels, sleep picker, profiles, recent apps, settings */
(function () {
  'use strict';
  var A = window.Aurora, S = A.S, K = A.K, hooks = A.hooks;
  if (A.mark) A.mark('featuresStart');
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  // a focusable button inside a pop-up screen
  function button(cls, text, run, hold) {
    var b = el('div', cls + ' f', text);
    b.run = run;
    if (hold) b.hold = hold;
    return b;
  }
  A.el = el; A.button = button;

  /* ------------------------------------------------------------ settings */
  var DEFAULTS = { theme: 'glass', intro: false, notifications: true, dnd: false, profiles: null, activeProfile: 'p1', fwSpeed: 'slow',
    profilesOff: false, tvLaunchMode: 'watched', tvAppId: '', pcAppearance: 'native',
    overallTheme: 'aurora', inputPickerTheme: 'overall', inputPickerSize: 'medium', streamingTheme: 'overall', settingsDesign: 'split' };
  // Profiles off: no profile circle next to the clock, no profile button in the control center
  function applyProfiles() { document.body.classList.toggle('noProfiles', !!cfg.profilesOff); }
  var cfg = Object.assign({}, DEFAULTS, A.load('settings', {}));
  var dirty = {}, revision = 0, settingWrites = Promise.resolve();
  function save(change) {
    var version = ++revision;
    Object.assign(cfg, change);
    Object.keys(change).forEach(function (key) { dirty[key] = version; });
    A.store('settings', cfg);
    settingWrites = settingWrites.then(function () { return A.api('/settings', change); }).then(function () {
      Object.keys(change).forEach(function (key) { if (dirty[key] === version) delete dirty[key]; });
      return true;
    }, function () { A.needBackend(); return false; });
    return settingWrites;
  }
  A.cfg = cfg;

  /* ------------------------------------------------------------ themes */
  var THEMES = { classic: 'Classic', glass: 'Glass' };
  var OVERALL_THEMES = { aurora: 'Aurora', glass: 'Liquid Glass' };
  var STREAMING_THEMES = { overall: 'Match overall theme', aurora: 'Aurora', glass: 'Liquid Glass', cinema: 'Midnight Cinema' };
  var PICKER_THEMES = { overall: 'Match overall theme', regular: 'Regular', aurora: 'Aurora', glass: 'Liquid Glass' };
  var PICKER_SIZES = { small: 'Small', medium: 'Medium', large: 'Large' };
  // Liquid Glass tint (themes.css body[data-glass-tint], and Glass TV settings through aurorad).
  var GLASS_TINTS = { none: 'None', classic: 'Classic', blue: 'Blue', purple: 'Purple', pink: 'Pink', red: 'Red', orange: 'Orange', gold: 'Gold',
    green: 'Green', teal: 'Teal' };
  var TINT_STRENGTHS = { light: 'Light', medium: 'Medium', strong: 'Strong' };
  function applyTint() {
    document.body.dataset.glassTint = GLASS_TINTS[cfg.glassTint] ? cfg.glassTint : 'none';
    document.body.dataset.glassStrength = TINT_STRENGTHS[cfg.glassTintStrength] ? cfg.glassTintStrength : 'medium';
    document.body.dataset.hdmiStyle = cfg.hdmiStyle === 'glass' ? 'glass' : 'dark';
    if (A.placeGlass) A.placeGlass();
  }
  function overallBase() {
    return (cfg.overallTheme === 'mylook' ? cfg.mylookBase : cfg.overallTheme) === 'glass' ? 'glass' : 'aurora';
  }
  function applyTheme(name) {
    if (!THEMES[name]) name = 'classic';
    var overall = overallBase();
    document.body.dataset.overallTheme = overall;
    // Glass TV settings: Aurora's settings screens take the Liquid Glass material in any theme (themes.css).
    document.body.dataset.settingsGlass = cfg.glassTvSettings ? 'on' : 'off';
    applyTint();
    if (hooks.streamingTheme) hooks.streamingTheme(cfg);
    if (overall === 'glass') name = 'glass';
    var changed = S.theme !== name;
    S.theme = name;
    document.body.dataset.theme = name;
    $('timePill').classList.toggle('f', name === 'glass');     // Classic has its own control-center button
    if (!changed || A.overlay) return;
    S.dockOffset = 0;
    if (!S.cc && !A.topLayer()) A.showView(S.view);
    // tile sizes differ between themes: reposition after layout
    requestAnimationFrame(function () { A.scrollDock(); A.placeGlass(); });
  }
  function setTheme(name) { applyTheme(name); save({ theme: name }); rememberInProfile(); }

  /* ------------------------------------------------------------ profiles */
  var COLORS = ['#4a7dff', '#ff8a3d', '#ff7aa8', '#2bb7a3', '#8d6bff', '#f2b632'];
  var FACES = ['', '🦊', '🐱', '🐼', '🦄', '🐻', '🐯', '🐶', '🐸'];     // '' = first letter of the name
  function profiles() {
    var p = cfg.profiles;
    if (!p || !p.list || !p.list.length) p = { list: [{ id: 'p1', name: 'Me', color: COLORS[0], face: '' }] };
    return p;
  }
  function activeProfile() {
    var list = profiles().list;
    return list.filter(function (x) { return x.id === cfg.activeProfile; })[0] || list[0];
  }
  function saveProfiles(p, active) {
    save(active ? { profiles: p, activeProfile: active } : { profiles: p });
    paintAvatars();
  }
  function paintAvatar(node, p) {
    node.style.background = p.color;
    node.textContent = p.face || (p.name || '?').charAt(0).toUpperCase();
  }
  function paintAvatars() {
    var p = activeProfile();
    paintAvatar($('ccAvatar'), p);
    paintAvatar($('pillAvatar'), p);
  }
  // keep the active profile's dock and theme up to date
  function rememberInProfile() {
    var p = profiles(), a = activeProfile();
    p.list.forEach(function (x) {
      if (x.id !== a.id) return;
      if (!A.overlay) x.dock = S.dock.slice();
      x.theme = cfg.theme;
    });
    saveProfiles(p);
  }
  function switchProfile(id) {
    rememberInProfile();
    var p = profiles(), next = p.list.filter(function (x) { return x.id === id; })[0];
    if (!next) return;
    saveProfiles(p, id);
    if (next.dock) {
      S.dock = next.dock.filter(function (a) { return S.apps[a]; });
      S.lastDock = ''; A.saveDock(); A.renderDock();
    }
    cfg.theme = next.theme || cfg.theme;
    save({ theme: cfg.theme });
    applyTheme(cfg.theme);
    A.toast('Profile: ' + next.name);
  }

  function profilePanel() {
    var box = el('div', 'panel');
    var L;
    function draw() {
      box.innerHTML = '';
      box.appendChild(el('h3', '', 'Switch profile'));
      var grid = el('div', 'avatars');
      profiles().list.forEach(function (p) {
        var item = button('person', undefined, function () { A.popLayer(L); switchProfile(p.id); }, function (node) { personMenu(node, p, draw); });
        var face = el('div', 'face'); paintAvatar(face, p);
        item.appendChild(face);
        item.appendChild(el('div', 'label', p.name + (p.id === activeProfile().id ? ' ✓' : '')));
        grid.appendChild(item);
      });
      if (profiles().list.length < 6) {
        var add = button('person', undefined, function () {
          askText('New profile name', '', function (name) {
            var all = profiles(), id = 'p' + Date.now();
            all.list.push({ id: id, name: name, color: COLORS[all.list.length % COLORS.length], face: '', dock: S.dock.slice(), theme: S.theme });
            saveProfiles(all); draw(); A.setFocus(box.querySelector('.f'));
          });
        });
        add.appendChild(el('div', 'face plus', '+'));
        add.appendChild(el('div', 'label', 'Add profile'));
        grid.appendChild(add);
      }
      box.appendChild(grid);
      box.appendChild(el('p', 'help', 'OK switches · hold OK to rename, change the picture or delete'));
    }
    draw();
    L = A.pushLayer({ el: box });
  }
  function personMenu(node, p, redraw) {
    function change(fn) {
      var all = profiles(); fn(all); saveProfiles(all); redraw();
      var L = A.topLayer(); if (L) A.setFocus(L.el.querySelector('.f'));
    }
    function edit(prop, value) { change(function (all) { all.list.forEach(function (x) { if (x.id === p.id) x[prop] = value; }); }); }
    var items = [
      { t: 'Change name', icon: A.UI.user, run: function () { askText('Profile name', p.name, function (n) { edit('name', n); }); } },
      { t: 'Change picture', icon: A.UI.image, run: function () { avatarPicker(p, edit); } }
    ];
    if (profiles().list.length > 1 && p.id !== activeProfile().id) items.push({
      t: 'Delete profile', icon: A.UI.screenOff,
      run: function () {
        confirmBox('Delete the profile “' + p.name + '”?', 'Delete', function () {
          change(function (all) { all.list = all.list.filter(function (x) { return x.id !== p.id; }); });
        });
      }
    });
    A.showMenu(node, p.name, items);
  }
  function avatarPicker(p, edit) {
    var box = el('div', 'dialog'), L;
    box.appendChild(el('h3', '', 'Picture for ' + p.name));
    function row(values, prop) {
      var r = el('div', 'swatches');
      values.forEach(function (v) {
        var s = button('swatch', undefined, function () { A.popLayer(L); edit(prop, v); });
        paintAvatar(s, { name: p.name, color: prop === 'color' ? v : p.color, face: prop === 'face' ? v : p.face });
        r.appendChild(s);
      });
      box.appendChild(r);
    }
    row(FACES, 'face'); row(COLORS, 'color');
    L = A.pushLayer({ el: wrapDialog(box) });
  }
  function wrapDialog(box) { var w = el('div', 'backdrop'); w.appendChild(box); return w; }
  function confirmBox(question, yes, run, detail) {
    var box = el('div', 'dialog small'), L;
    box.appendChild(el('h3', '', question));
    if (detail) box.appendChild(el('p', 'help', detail));
    var row = el('div', 'buttons');
    row.appendChild(button('btn', 'Cancel', function () { A.popLayer(L); }));
    row.appendChild(button('btn', yes, function () { A.popLayer(L); run(); }));
    box.appendChild(row);
    L = A.pushLayer({ el: wrapDialog(box) });
  }

  /* ------------------------------------------------------------ on-screen keyboard (English) */
  // Caps (2.5.3): a toggle for capital letters (picture preset names, search); the letter keys show the case they type.
  function keyboard(onKey) {
    var kb = el('div', 'keyboard'), caps = false, letters = [];
    ['abcdefghijklm', 'nopqrstuvwxyz', '1234567890'].forEach(function (chars, r) {
      var row = el('div', 'kbRow');
      chars.split('').forEach(function (c) {
        var key = button('key', c, function () { onKey(caps && /[a-z]/.test(c) ? c.toUpperCase() : c); });
        if (/[a-z]/.test(c)) letters.push([key, c]);
        row.appendChild(key);
      });
      if (r === 1) {
        var capsKey = button('key wide capsKey', 'Caps', function () {
          caps = !caps;
          capsKey.classList.toggle('on', caps);
          capsKey.setAttribute('aria-pressed', caps ? 'true' : 'false');
          letters.forEach(function (item) { item[0].textContent = caps ? item[1].toUpperCase() : item[1]; });
        });
        capsKey.setAttribute('aria-pressed', 'false');
        row.appendChild(capsKey);
      }
      if (r === 2) {
        row.appendChild(button('key wide', 'space', function () { onKey(' '); }));
        row.appendChild(button('key', '⌫', function () { onKey('\b'); }));
        row.appendChild(button('key wide', 'clear', function () { onKey(null); }));
      }
      kb.appendChild(row);
    });
    return kb;
  }
  A.keyboard = keyboard;
  function typed(value, c, max) {
    if (c === null) return '';
    if (c === '\b') return value.slice(0, -1);
    return (value + c).slice(0, max);
  }
  A.typed = typed;
  function askText(title, value, done, max) {
    var box = el('div', 'dialog'), L, text = value;
    box.appendChild(el('h3', '', title));
    var field = el('div', 'field');
    function paint() { field.textContent = text || ' '; }
    function type(c) {
      text = typed(text, c, max || 16);
      if (text.length === 1) text = text.toUpperCase();
      paint();
    }
    box.appendChild(field); box.appendChild(keyboard(type));
    var row = el('div', 'buttons');
    row.appendChild(button('btn', 'Cancel', function () { A.popLayer(L); }));
    row.appendChild(button('btn', 'Done', function () {
      if (!text.trim()) return A.toast('Type a name first');
      A.popLayer(L); done(text.trim());
    }));
    box.appendChild(row); paint();
    L = A.pushLayer({ el: wrapDialog(box), onChar: type });
  }

  A.askText = askText;

  /* ------------------------------------------------------------ list panels over the control center */
  function listPanel(title, className) {
    var box = el('div', 'panel ' + (className || ''));
    box.appendChild(el('h3', '', title));
    var list = el('div', 'rows'); box.appendChild(list);
    return { box: box, list: list };
  }
  function row(label, value, run, hold) {
    var r = button('row', undefined, run, hold);
    r.appendChild(el('span', 'rLabel', label));
    r.appendChild(el('span', 'rValue', value || ''));
    return r;
  }

  hooks.wifi = function () {
    var p = listPanel('Wi-Fi'), L;
    var openSettings = row('Wi-Fi settings', '›', function () { A.closeCC(); A.closeLayers(); A.launchFirst(['com.palm.app.settings'], 'Settings'); });
    p.list.appendChild(openSettings);
    var note = el('p', 'help', 'Looking for networks…'); p.box.appendChild(note);
    L = A.pushLayer({ el: p.box });
    Promise.all([A.api('/wifi'), A.api('/status')]).then(function (r) {
      var current = (r[1].wifi || {}).ssid;
      (r[0].networks || []).forEach(function (n) {
        p.list.insertBefore(row(n.ssid, n.ssid === current ? 'Connected ✓' : n.secure ? 'Secured' : 'Open',
          function () { openSettings.run(); }), openSettings);
      });
      note.textContent = r[0].networks && r[0].networks.length ? 'To connect, open Wi-Fi settings' : 'No network list from the TV';
      if (S.focus === openSettings && L.el.isConnected) A.setFocus(p.list.firstElementChild);
    }).catch(function () { note.textContent = 'The network list needs the Aurora backend'; });
  };

  hooks.picture = function (mode) {
    var eco = document.querySelector('#cc [data-act="eco"]');
    if (eco) eco.classList.toggle('on', mode === 'eco');
  };
  /* Picture mode (2.5.4): your presets for the picture on screen; "Show all presets" lists every preset, also those for
     another kind of picture (in SDR the Dolby Vision and HDR ones; marked, chosen once such a picture is on screen) and
     the hidden ones. Hold OK on a preset to rename, hide or remove it. */
  var picturePanel = function () {
    var p = scrollPanel('Picture mode'), L, last = '';
    // the presets to keep (your own list, or LG's modes of every kind of picture), without the launcher's notes
    function allPresets() {
      return (Array.isArray(cfg.picturePresets) ? cfg.picturePresets : A.allPicturePresets()).map(function (preset) {
        var plain = { id: preset.id, name: preset.name, mode: preset.mode };
        if (typeof preset.backlight === 'number') plain.backlight = preset.backlight;
        return plain;
      });
    }
    function changePresets(presets) {
      save({ picturePresets: presets }).then(function () { last = ''; draw(); A.refreshPicture(); });
    }
    function hiddenIds() { return Array.isArray(cfg.pictureHidden) ? cfg.pictureHidden : []; }
    function setHidden(preset, hide) {
      var ids = hiddenIds().filter(function (id) { return id !== preset.id; });
      save({ pictureHidden: hide ? ids.concat(preset.id) : ids }).then(function () { last = ''; draw(); A.refreshPicture(); });
    }
    function rangesText(preset) {
      return preset.ranges && preset.ranges.length ? preset.ranges.map(function (r) { return A.RANGE_NAMES[r]; }).join(' · ') : 'Not on this TV';
    }
    function edit(preset) {
      var panel = listPanel(preset.name), layer;
      panel.list.appendChild(row('Rename', '›', function () {
        askText('Preset name', preset.name, function (name) {
          A.popLayer(layer);
          changePresets(allPresets().map(function (p) { return p.id === preset.id ? Object.assign({}, p, { name: name }) : p; }));
        }, 48);
      }));
      panel.list.appendChild(row(preset.hidden ? 'Show in the list' : 'Hide from the list', '›', function () {
        A.popLayer(layer); setHidden(preset, !preset.hidden);
      }));
      panel.list.appendChild(row('Remove preset', '›', function () {
        A.popLayer(layer); changePresets(allPresets().filter(function (p) { return p.id !== preset.id; }));
      }));
      panel.box.appendChild(el('p', 'help', 'For ' + rangesText(preset) + ' pictures. A hidden preset stays out of the list and of ◀ ▶ on the Picture mode tile.'));
      layer = A.pushLayer({ el: panel.box });
    }
    var add = row('Add current picture as preset', '+', function () {
      if (allPresets().length >= 40) return A.toast('Remove a preset before adding another.');
      A.refreshPicture().then(function () {
        if (!S.pic.pictureMode || !isFinite(S.pic.backlight)) return A.needBackend();
        askText('Preset name', A.MODE_NAMES[S.pic.pictureMode] || S.pic.pictureMode, function (name) {
          changePresets(allPresets().concat([{ id: 'p' + Date.now(), name: name,
            mode: S.pic.pictureMode, backlight: S.pic.backlight }]));
        }, 48);
      });
    });
    add.dataset.mode = 'add';
    var showAll = row('Show all presets', cfg.pictureShowAll ? 'On' : 'Off', function () {
      save({ pictureShowAll: !cfg.pictureShowAll }).then(function () { last = ''; draw(); });
    });
    showAll.dataset.mode = 'showAll';
    var advanced = row('Advanced picture settings', '›', function () {
      A.closeLayers();
      A.tryLaunch('com.palm.app.settings', { target: 'AddOptions' })
        .then(function (ok) { if (!ok) A.toast('Could not open picture settings'); });
    });
    advanced.dataset.mode = 'advanced';
    function draw() {
      var all = A.allPicturePresets(), presets = cfg.pictureShowAll ? all : all.filter(function (preset) { return preset.available && !preset.hidden; });
      var signature = JSON.stringify(presets) + ':' + S.pic.pictureMode + ':' + S.pic.backlight + ':' + S.pic.presetId + ':' + !!cfg.pictureShowAll;
      if (signature === last) return;
      last = signature;
      var focus = S.focus && S.focus.dataset.mode;
      p.list.textContent = '';
      var selected = A.currentPicturePreset();
      presets.forEach(function (preset) {
        var current = selected && preset.id === selected.id;
        var value = current ? '✓' : !preset.available ? rangesText(preset) : preset.hidden ? 'Hidden' : '';
        var r = row(preset.name, value, function () {
          if (!preset.available) return A.toast(preset.name + ': only for ' + rangesText(preset) + ' pictures');
          A.popLayer(L); A.selectPicturePreset(preset);
        }, function () { edit(preset); });
        r.dataset.mode = preset.id;
        if (current) r.classList.add('current');
        if (!preset.available) r.classList.add('presetUnavailable');
        if (preset.hidden) r.classList.add('presetHidden');
        p.list.appendChild(r);
      });
      showAll.querySelector('.rValue').textContent = cfg.pictureShowAll ? 'On' : 'Off';
      p.list.appendChild(add);
      p.list.appendChild(showAll);
      p.list.appendChild(advanced);
      if (L && A.topLayer() === L) A.setFocus(Array.prototype.find.call(p.list.children, function (node) {
        return focus && node.dataset.mode === focus;
      }) || p.list.querySelector('.current, .row'));
    }
    draw();
    p.box.appendChild(el('p', 'help', 'Hold OK on a preset to rename, hide or remove it.'));
    hooks.pictureUpdated = draw;
    L = A.pushLayer({ el: p.box, first: '.current', onClose: function () { hooks.pictureUpdated = null; } });
    A.refreshPicture();
  };

  /* ------------------------------------------------------------ screensaver: how fast the fireworks go */
  var screensaverPanel = function () {
    var p = listPanel('Screensaver'), L;
    var speeds = window.Fireworks.SPEEDS, cur = cfg.fwSpeed || 'slow';
    Object.keys(speeds).forEach(function (name) {
      var r = row(speeds[name].label, name === cur ? '✓' : '', function () {
        save({ fwSpeed: name }).then(function (ok) {
          if (!ok || A.topLayer() !== L) return;
          A.popLayer(L); A.startFireworks();
        });
      });
      if (name === cur) r.classList.add('current');
      p.list.appendChild(r);
    });
    var when = row('Starts after', ssLabel(ssSeconds()), function () {
      ssTimePanel(function () { when.querySelector('.rValue').textContent = ssLabel(ssSeconds()); help.textContent = ssHelp(); });
    });
    p.list.appendChild(when);
    var whenPaused = row('After a title is paused', pausedLabel(pausedSeconds()), function () {
      pausedTimePanel(function () { whenPaused.querySelector('.rValue').textContent = pausedLabel(pausedSeconds()); help.textContent = ssHelp(); });
    });
    p.list.appendChild(whenPaused);
    p.list.appendChild(row('Start now', '›', function () { A.popLayer(L); A.startFireworks(); }));
    var help = el('p', 'help', ssHelp());
    p.box.appendChild(help);
    L = A.pushLayer({ el: p.box, first: '.current' });
  };
  hooks.screensaverPanel = screensaverPanel;

  /* ------------------------------------------------------------ when the screensaver starts (seconds; 0 = never) */
  var SS_TIMES = [[15, '15 seconds'], [30, '30 seconds'], [60, '1 minute'], [120, '2 minutes'], [300, '5 minutes'],
    [600, '10 minutes'], [1800, '30 minutes'], [0, 'Never']];
  function ssSeconds() { return typeof cfg.idleSeconds === 'number' ? cfg.idleSeconds : 15; }
  function ssLabel(s) { var t = SS_TIMES.filter(function (x) { return x[0] === s; })[0]; return t ? t[1] : s + ' s'; }
  /* After a pause (2.5.4): the screensaver this long after a title is paused (aurorad pausedIdleSeconds, 15 s unless
     chosen); "Same as above" waits the general time. Only a button press restarts this wait, not the pointer. */
  var PAUSE_TIMES = [[15, '15 seconds'], [30, '30 seconds'], [60, '1 minute'], [120, '2 minutes'], [300, '5 minutes'],
    [600, '10 minutes'], [0, 'Same as “starts after”']];
  function pausedSeconds() { return typeof cfg.pausedIdleSeconds === 'number' ? cfg.pausedIdleSeconds : 15; }
  function pausedLabel(s) { var t = PAUSE_TIMES.filter(function (x) { return x[0] === s; })[0]; return t ? t[1] : s + ' s'; }
  function pausedText(s) { return s ? pausedLabel(s) : ssLabel(ssSeconds()); }
  function ssHelp() {
    var s = ssSeconds(), paused = pausedSeconds();
    return (s ? 'Starts after ' + ssLabel(s) + ' with no media playing, and ' + pausedText(paused) +
      ' after a title is paused (in any app, the TV submenu and the PC player; moving the pointer does not restart it)' +
      '. HDMI is excluded. ' : 'Never starts by itself. ') + 'The Movies button starts and stops it.';
  }
  function timePanel(title, times, cur, change, after) {
    var p = listPanel(title), L;
    times.forEach(function (t) {
      var r = row(t[1], t[0] === cur ? '✓' : '', function () {
        change(t[0]);
        A.popLayer(L);
        if (after) after();
      });
      if (t[0] === cur) r.classList.add('current');
      p.list.appendChild(r);
    });
    L = A.pushLayer({ el: p.box, first: '.current' });
  }
  function ssTimePanel(after) {
    timePanel('Screensaver starts after', SS_TIMES, ssSeconds(), function (v) { save({ idleSeconds: v }); }, after);
  }
  function pausedTimePanel(after) {
    timePanel('After a title is paused', PAUSE_TIMES, pausedSeconds(), function (v) { save({ pausedIdleSeconds: v }); }, after);
  }

  /* ------------------------------------------------------------ a tall panel whose list scrolls (long lists) */
  function scrollPanel(title) {
    var box = el('div', 'panel tall'), wrap = el('div', 'gridWrap panelWrap'), list = el('div', 'rows');
    box.appendChild(el('h3', '', title)); wrap.appendChild(list); box.appendChild(wrap);
    return { box: box, list: list };
  }

  /* ------------------------------------------------------------ which buttons the quick settings show */
  // Built-in buttons on / off, and app shortcuts (a button that opens the app). Saved as ccShown and ccApps.
  function addPixelShortcut(shown, id) {
    return !cfg.ccPixelButtonsManaged && shown.indexOf(id) < 0 ? shown.concat(id) : shown;
  }
  function visibleCcButtons() {
    if (!Array.isArray(cfg.ccShown)) return A.CC_DEFAULT;
    var shown = cfg.ccFeatureButtonsManaged ? cfg.ccShown : cfg.ccShown.concat(A.CC_FEATURE_IDS.filter(function (id) {
      return cfg.ccShown.indexOf(id) < 0;
    }));
    shown = addPixelShortcut(shown, 'pixelCleaning');
    // Glass TV settings (2.4.0) appears in Quick Settings until its visibility is chosen in launcher settings.
    return !cfg.ccGlassButtonManaged && shown.indexOf('glassSettings') < 0 ? shown.concat('glassSettings') : shown;
  }
  function visibleCcGrid() {
    return Array.isArray(cfg.ccGridShown) ? addPixelShortcut(cfg.ccGridShown, 'pixelCleaningBig') : A.CC_GRID_DEFAULT;
  }
  function saveCcVisibility(change) {
    save(Object.assign({ ccShown: visibleCcButtons(), ccGridShown: visibleCcGrid(),
      ccFeatureButtonsManaged: true, ccPixelButtonsManaged: true, ccGlassButtonManaged: true }, change));
  }
  function applyCc() {
    A.renderCcRound(visibleCcButtons(), cfg.ccApps);
    A.renderCcGrid(visibleCcGrid(), cfg.ccGridWidths);
    A.applyCcOrder(cfg.ccOrder);
    paintDnd();
  }
  function visibilityPanel(title, choices, key, defaults, invert, apply) {
    var p = scrollPanel(title), L;
    function draw(focus) {
      p.list.textContent = '';
      var selected = key === 'ccGridShown' ? visibleCcGrid() : Array.isArray(cfg[key]) ? cfg[key] : defaults;
      choices.forEach(function (choice) {
        var has = selected.indexOf(choice[0]) >= 0;
        var item = row(choice[1], has !== invert ? 'Shown' : 'Hidden', function () {
          var change = {};
          change[key] = has ? selected.filter(function (id) { return id !== choice[0]; }) : selected.concat([choice[0]]);
          if (key === 'ccGridShown') saveCcVisibility(change); else save(change);
          apply(); draw(choice[0]);
        });
        p.list.appendChild(item);
        if (choice[0] === focus) A.setFocus(item);
      });
    }
    draw();
    L = A.pushLayer({ el: p.box });
    return L;
  }
  function headerPanel() {
    visibilityPanel('Header tabs', A.OPTIONAL_TABS, 'headerHidden', [], true, function () { A.renderTabs(cfg.headerHidden); });
  }
  function largeShortcutsPanel() {
    visibilityPanel('Large quick settings shortcuts', A.CC_GRID_DEFAULT.map(function (id) { return [id, A.ccName(id)]; }),
      'ccGridShown', A.CC_GRID_DEFAULT, false, applyCc);
  }
  function ccButtonsPanel() {
    var p = scrollPanel('Quick settings buttons'), L;
    function draw(focusKey) {
      p.list.innerHTML = '';
      var shown = visibleCcButtons(), apps = cfg.ccApps || [];
      var put = function (key, r) { r.dataset.k = key; p.list.appendChild(r); if (key === focusKey) A.setFocus(r); };
      A.CC_BUTTONS.forEach(function (b) {
        put(b[0], row(A.ccName(b[0]), shown.indexOf(b[0]) >= 0 ? 'On' : 'Off', function () {
          var s = shown.slice(), i = s.indexOf(b[0]);
          if (i >= 0) s.splice(i, 1); else s.push(b[0]);
          saveCcVisibility({ ccShown: s }); applyCc(); draw(b[0]);
        }));
      });
      apps.forEach(function (id) {
        put('app:' + id, row(A.titleOf(id) + ' (app)', 'Remove', function () {
          save({ ccApps: apps.filter(function (x) { return x !== id; }) }); applyCc(); draw('add');
        }));
      });
      put('add', row('+ Add an app shortcut', '›', function () { appPicker(function () { draw('add'); }); }));
      if (!focusKey) A.setFocus(p.list.querySelector('.f'));
    }
    L = A.pushLayer({ el: p.box });
    draw();
  }
  function appPicker(after) {
    var p = scrollPanel('Add an app to quick settings'), L, apps = cfg.ccApps || [];
    S.all.forEach(function (a) {
      var has = apps.indexOf(a.id) >= 0;
      p.list.appendChild(row(a.title, has ? 'Added ✓' : '', function () {
        if (!has) { save({ ccApps: apps.concat([a.id]) }); applyCc(); A.toast(a.title + ' added to quick settings'); }
        A.popLayer(L); if (after) after();
      }));
    });
    L = A.pushLayer({ el: p.box });
  }
  function hideApp(id) {
    var ids = cfg.hiddenLauncherApps || [];
    if (ids.indexOf(id) < 0) save({ hiddenLauncherApps: ids.concat(id) });
    A.renderAppGrid();
  }
  function hiddenAppsPanel() {
    var p = scrollPanel('Hidden apps'), L;
    function draw(focus) {
      p.list.textContent = '';
      (cfg.hiddenLauncherApps || []).forEach(function (id, index) {
        var item = row(A.titleOf(id), 'Show', function () {
          save({ hiddenLauncherApps: cfg.hiddenLauncherApps.filter(function (hidden) { return hidden !== id; }) });
          draw(Math.min(index, cfg.hiddenLauncherApps.length - 1));
        });
        p.list.appendChild(item);
      });
      if (!p.list.firstChild) {
        p.list.appendChild(el('p', 'help', 'Hold OK on an app in Apps to hide it here.'));
        p.list.appendChild(button('btn', 'Back', function () { A.popLayer(L); }));
      }
      if (A.topLayer() === L && L) A.setFocus(p.list.children[focus] || p.list.querySelector('.f'));
    }
    draw(0);
    L = A.pushLayer({ el: p.box, onClose: function () { if (S.view === 'apps') A.renderAppGrid(); } });
  }
  hooks.ccWidth = function (act, width) {
    save({ ccGridWidths: Object.assign({}, cfg.ccGridWidths, { [act]: width }) });
    A.renderCcGrid(visibleCcGrid(), cfg.ccGridWidths);
  };
  hooks.ccRemove = function (act) {
    if (/^app:/.test(act)) save({ ccApps: (cfg.ccApps || []).filter(function (x) { return x !== act.slice(4); }) });
    else if (A.CC_GRID_DEFAULT.indexOf(act) >= 0)
      saveCcVisibility({ ccGridShown: visibleCcGrid().filter(function (x) { return x !== act; }) });
    else saveCcVisibility({ ccShown: visibleCcButtons().filter(function (x) { return x !== act; }) });
    applyCc();
    A.setFocus(document.querySelector('#cc .ccRound .f') || document.querySelector('#cc .f'));
  };

  function inputMenu(manage, after) {
    var p = scrollPanel(manage ? 'Manage inputs' : 'Inputs'), L, loading = !S.inputs.length, refreshTimer, drawnInputs;
    if (!manage) {
      p.box.classList.add('inputPicker', 'liquidMaterial');
      p.box.dataset.pickerTheme = cfg.inputPickerTheme !== 'overall' ? cfg.inputPickerTheme : overallBase();
      p.box.dataset.pickerSize = cfg.inputPickerSize;
    }
    function draw(focus) {
      drawnInputs = S.inputs;
      p.list.textContent = '';
      function add(key, label, value, run) {
        var item = row(label, value, run); item.dataset.inputChoice = key;
        p.list.appendChild(item);
        if (key === focus) A.setFocus(item);
      }
      var inputs = S.inputs.filter(function (input) {
        return /^com\.webos\.app\.hdmi[1-4]$/.test(input.id) &&
          (manage || (!input.hidden && ['unplugged', 'off', 'no-signal'].indexOf(A.inputState(input)) < 0));
      });
      inputs.forEach(function (input) {
        var port = 'HDMI ' + input.port;
        var name = A.inputName(input), label = name === port ? name : port + ' · ' + name;
        var visible = !input.hidden;
        var status = A.INPUT_STATES[A.inputState(input)];
        var value = manage ? (visible ? 'Show when available' : 'Hidden in picker') : status;
        add(input.id, label, value, function () {
          if (manage) {
            A.changeInput({ id: input.id, hidden: visible }).then(function () {
              if (A.topLayer() === L) draw(input.id);
            }).catch(A.needBackend);
            return;
          }
          A.tryLaunch(input.id).then(function (ok) {
            if (ok && !A.overlay) { A.popLayer(L); A.closeCC(); }
            if (!ok) A.toast('Could not open ' + name);
          });
        });
      });
      if (!manage) {
        if (!inputs.length) p.list.appendChild(el('p', 'help', loading ? 'Looking for HDMI inputs…' : 'No HDMI inputs are visible.'));
        add('manage', 'Manage inputs', '›', function () {
          inputMenu(true, function () { if (A.topLayer() === L) draw('manage'); });
        });
      }
    }
    draw();
    L = A.pushLayer({
      el: p.box, inputPicker: !manage, onClose: function () {
        clearTimeout(refreshTimer); if (after) after();
      },
      onBack: !manage && A.overlay && !S.cc && !A.topLayer() ? function () {
        A.popLayer(L); A.endOverlay(); return true;
      } : undefined
    });
    function refresh(first) {
      if (!p.box.isConnected) return;
      // The first read starts at once, also while webOS is still bringing the overlay window up (the page is hidden
      // then). Waiting for the next poll made the Input button take about 1.5 s to list the inputs.
      if (!first && (document.hidden || A.topLayer() !== L)) { refreshTimer = setTimeout(refresh, 1500); return; }
      var wasLoading = loading;
      A.loadInputs().then(function () {
        loading = false;
        if (!p.box.isConnected) return;
        if (A.topLayer() === L && (drawnInputs !== S.inputs || wasLoading)) {
          draw(S.focus && S.focus.dataset.inputChoice);
          if (!S.focus || !S.focus.isConnected) A.setFocus(p.list.querySelector('.f'));
        }
        refreshTimer = setTimeout(refresh, 1500);
      });
    }
    refresh(true);
  }

  var volumePanel = function () {
    A.api('/volume').then(function (r) {
      if (typeof r.volume !== 'number') return A.toast('The TV did not report the volume');
      var p = listPanel('Volume'), v = r.volume, timer = 0;
      var s = button('slider', undefined, function () {});
      var track = el('div', 'track'), fill = el('div', 'fill'), val = el('div', 'val');
      track.appendChild(fill); s.appendChild(track); s.appendChild(val);
      function paint() { fill.style.transform = 'scaleX(' + v / 100 + ')'; val.textContent = v; }
      paint(); p.list.appendChild(s);
      p.box.appendChild(el('p', 'help', '◀ ▶ changes the volume'));
      A.pushLayer({ el: p.box, onKey: function (dir) {
        if (dir !== 'left' && dir !== 'right') return false;
        v = Math.max(0, Math.min(100, v + (dir === 'left' ? -2 : 2))); paint();
        clearTimeout(timer); timer = setTimeout(function () { A.api('/volume', { volume: v }).catch(A.needBackend); }, 150);
        return true;
      } });
    }).catch(A.needBackend);
  };

  /* ------------------------------------------------------------ sleep: pick the time the TV turns off */
  function launcherUpdate() {
    var p = listPanel('Update Aurora'), L, timer;
    var state = el('p', 'help', 'Checking update access…'); p.box.appendChild(state);
    function request(action) {
      state.textContent = action === 'check' ? 'Checking GitHub…' : 'Downloading update…';
      return A.api('/update', { action: action, localKey: window.auroraLocalKey }, 30000).then(draw,
        function () { state.textContent = 'Update failed. Check GitHub access and try again.'; });
    }
    function draw(result) {
      if (!p.box.isConnected) return;
      p.list.textContent = '';
      if (!result.configured) {
        state.textContent = 'GitHub update access needs to be connected for this TV.';
      } else if (result.phase === 'downloading' || result.phase === 'installing') {
        state.textContent = result.phase === 'installing' ? 'Installing Aurora. The launcher will restart.' : 'Downloading and verifying the update…';
        timer = setTimeout(read, 1500);
      } else {
        state.textContent = result.phase === 'error' ? result.error :
          result.available ? 'Aurora ' + result.latest + ' is available.' :
          result.latest ? 'Aurora is up to date.' : 'Installed version ' + result.current;
        p.list.appendChild(row('Check for updates', '›', function () { request('check'); }));
        if (result.available) p.list.appendChild(row('Install and restart Aurora', result.latest, function () { request('install'); }));
      }
      if (A.topLayer() === L && (!S.focus || !S.focus.isConnected)) A.setFocus(p.list.querySelector('.f'));
    }
    function read() { A.api('/update').then(draw, function () {
      if (p.box.isConnected) { state.textContent = 'Waiting for the updated launcher…'; timer = setTimeout(read, 1500); }
    }); }
    L = A.pushLayer({ el: p.box, onClose: function () { clearTimeout(timer); } });
    read();
  }

  function two(n) { return (n < 10 ? '0' : '') + n; }
  function minutesUntil(h, m, now) {
    var d = new Date(now); d.setHours(h, m, 0, 0);
    if (d <= now) d.setDate(d.getDate() + 1);
    return Math.ceil((d - now) / 60000);
  }
  function spanText(min) { return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + (min % 60) + ' min'; }
  var sleepPicker = function () {
    A.api('/sleep').then(function (cur) {
      var start = new Date(Date.now() + (cur.minutesLeft || 30) * 60000);
      var h = start.getHours(), m = Math.ceil(start.getMinutes() / 5) * 5;
      if (m === 60) { m = 0; h = (h + 1) % 24; }
      var col = 0, L;
      var p = listPanel('Turn off at', 'sleepPanel');
      var wheel = button('wheel', undefined, function () { apply(minutesUntil(h, m, new Date())); });
      var hours = el('div', 'wcol'), mins = el('div', 'wcol');
      var times = el('div', 'wtimes');
      times.appendChild(hours); times.appendChild(el('div', 'colon', ':')); times.appendChild(mins);
      var left = el('div', 'wleft');
      wheel.appendChild(times); wheel.appendChild(left);
      p.list.appendChild(wheel);
      var cancel = row('Cancel sleep timer', cur.minutesLeft ? spanText(cur.minutesLeft) + ' left' : 'Off', function () { apply(0); });
      p.list.appendChild(cancel);
      var power = row('Turn TV off now', '›', function () {
        confirmBox('Turn off the TV now?', 'Turn off', function () {
          A.api('/sleep', { powerOff: true }, 22000).then(function (reply) {
            if (reply.ok) A.popLayer(L);
          }).catch(function () { A.toast('The TV did not confirm power-off'); });
        });
      });
      p.list.appendChild(power);
      p.box.appendChild(el('p', 'help', '▲ ▼ change the time · ▶ after minutes reaches actions · OK starts the timer'));
      function column(node, value, step, mod, active) {
        node.innerHTML = '';
        [-2, -1, 0, 1, 2].forEach(function (i) {
          node.appendChild(el('div', 'n' + (i === 0 ? ' now' : '') + (Math.abs(i) === 2 ? ' far' : ''), two(((value + i * step) % mod + mod) % mod)));
        });
        node.classList.toggle('active', active);
      }
      function paint() {
        column(hours, h, 1, 24, col === 0); column(mins, m, 5, 60, col === 1);
        left.textContent = 'Turns off in ' + spanText(minutesUntil(h, m, new Date()));
      }
      function apply(minutes) {
        A.setSleep(minutes).then(function () {
          A.popLayer(L);
          A.toast(minutes ? 'The TV turns off in ' + spanText(minutes) : 'Sleep timer off');
        }).catch(A.needBackend);
      }
      paint();
      L = A.pushLayer({ el: p.box, onKey: function (dir) {
        if (S.focus !== wheel) {
          if (dir !== 'left') return false;
          A.setFocus(wheel); return true;
        }
        if (dir === 'left') col = Math.max(0, col - 1);
        else if (dir === 'right') {
          if (col === 1) { A.setFocus(cancel); return true; }
          col = 1;
        }
        else {
          var d = dir === 'up' ? -1 : 1;
          if (col === 0) h = (h + d + 24) % 24;
          else if (col === 1) m = (m + d * 5 + 60) % 60;
        }
        paint(); return true;
      } });
    }).catch(A.needBackend);
  };

  /* ------------------------------------------------------------ notifications (glass banners from the left) */
  var queue = [], showing = null;
  function allowed() { return cfg.notifications && !cfg.dnd; }
  function notify(n) {
    if (!allowed() && !n.force) return;
    queue.push(n); nextNote();
  }
  function nextNote() {
    if (showing || !queue.length || document.hidden || S.mode === 'fireworks' || A.topLayer()) return;
    var n = queue.shift();
    var node = el('div', 'note' + (n.rain ? ' rain' : ''));
    var ico = el('div', 'nIcon'); if (n.icon) ico.innerHTML = n.icon; if (n.big) ico.textContent = n.big;
    var txt = el('div', 'nText');
    txt.appendChild(el('div', 'nTitle', n.title));
    if (n.sub) txt.appendChild(el('div', 'nSub', n.sub));
    node.appendChild(ico); node.appendChild(txt);
    if (n.toggle !== undefined) node.appendChild(el('div', 'switch' + (n.toggle ? ' on' : '')));
    $('notes').appendChild(node);
    showing = node;
    requestAnimationFrame(function () { requestAnimationFrame(function () { node.classList.add('show'); }); });
    setTimeout(function () {
      node.classList.remove('show');
      setTimeout(function () { node.remove(); showing = null; nextNote(); }, 500);
    }, n.ms || 6000);
  }
  A.notify = notify;
  if (!A.overlay) setInterval(nextNote, 4000);

  var lastWeather = A.load('lastWeatherNote', {}), weatherShown = false;
  hooks.weather = function (w) {
    var today = new Date().toDateString();
    if (!weatherShown || lastWeather.text !== w.text) {
      if (!allowed()) return;
      weatherShown = true;
      notify({ big: w.temp + '°', title: w.text, sub: w.city + ' · max ' + w.max + '° min ' + w.min + '°', rain: /rain|drizzle|shower|thunder/i.test(w.text) });
      lastWeather.text = w.text;
    }
    // from the forecast only: this is not an official weather warning
    if (w.gusts >= 60 && lastWeather.windDay !== today && allowed()) {
      lastWeather.windDay = today;
      notify({ icon: A.ICONS.storm, title: 'Strong wind in today’s forecast', sub: 'Gusts up to ' + w.gusts + ' km/h (forecast, not an official warning)' });
    }
    A.store('lastWeatherNote', lastWeather);
  };
  hooks.apps = function (list) {
    if ((cfg.ccApps || []).length && S.mode !== 'ccmove') applyCc();     // app shortcuts get their real icons

    var known = A.load('knownApps', null);
    var ids = list.map(function (a) { return a.id; });
    if (known && known.length) {
      var added = list.filter(function (a) { return known.indexOf(a.id) < 0; });
      added.slice(0, 3).forEach(function (a) { notify({ icon: A.UI.apps, title: a.title + ' was installed', sub: 'Find it in Apps' }); });
    }
    if (ids.length) A.store('knownApps', ids);
  };

  function setDnd(on, quiet) {
    save({ dnd: !!on }); paintDnd();
    if (on) queue.length = 0;
    if (!quiet) A.toast('Do Not Disturb ' + (on ? 'on' : 'off'));
  }
  function paintDnd() {
    var button = document.querySelector('#cc [data-act="dnd"]');
    if (button) button.classList.toggle('on', !!cfg.dnd);
    var glass = document.querySelector('#cc [data-act="glassSettings"]');
    if (glass) glass.classList.toggle('on', !!cfg.glassTvSettings);
  }
  // Quick Settings > Glass TV settings: Aurora's settings screens here, and aurorad restyles the TV's own settings apps.
  function setGlassSettings(on) {
    save({ glassTvSettings: on });
    applyTheme(cfg.theme);
    paintDnd();
  }
  hooks.glassSettings = function () { setGlassSettings(!cfg.glassTvSettings); };
  A.setDnd = setDnd;

  /* ------------------------------------------------------------ recently opened apps */
  // Opened by holding BACK in any app (the backend sees the long press) or from the control center.
  // Classic: a dark full screen. Glass: a frosted card floating over the wallpaper, like the control center.
  // The list comes with the launch from the backend (hold BACK) or from the copy kept here, so the screen opens at once
  // instead of after a round trip; the copy is refreshed whenever Aurora comes back to the front.
  var recentIds = A.load('recent', []);
  function fetchRecent() {
    return A.api('/recent').then(function (r) {
      if (Array.isArray(r.recent)) { recentIds = r.recent; A.store('recent', recentIds); }
      return recentIds;
    });
  }
  var recents = function (list, opts) {
    if (A.topLayer() || S.mode !== 'nav') return;
    A.closeCC(true);
    if (Array.isArray(list)) { recentIds = list; A.store('recent', list); }
    var ready = Array.isArray(list) || recentIds.length ? Promise.resolve(recentIds) : fetchRecent();
    ready.then(function (got) {
      if (A.topLayer()) return;
      var ids = (got || []).filter(function (id) { return typeof id === 'string' && id; }).slice(0, 7);
      var glass = A.overlay || S.theme === 'glass';
      var box = el('div', 'full recents ' + (glass ? 'recentsGlass' : 'recentsClassic')), L;
      var card = glass ? el('div', 'recentsCard glass glassbg') : box;
      if (glass) box.appendChild(card);
      var heading = el('div', 'recentsHeading'), closing = false;
      heading.appendChild(el('h2', '', 'Recently opened')); card.appendChild(heading);
      var strip = el('div', 'strip hscroll'), help = el('p', 'help', '');
      var closeAll = button('btn recentsCloseAll', 'Close all', function () {
        if (closing) return;
        closing = true;
        closeAll.textContent = 'Closing…';
        A.api('/recent/close-all', {}, 16000).then(function (result) {
          recentIds = result.recent || []; A.store('recent', recentIds);
          if (A.topLayer() !== L) return;
          if (A.overlay && !result.failed) return dismiss();
          Array.prototype.slice.call(strip.children).forEach(function (col) {
            if (recentIds.indexOf(col.dataset.recentApp) < 0) col.remove();
          });
          if (!strip.children.length) empty();
          if (result.failed) A.toast(result.failed === 1 ? 'One app could not close' : result.failed + ' apps could not close');
        }).catch(A.needBackend).then(function () {
          closing = false; closeAll.textContent = 'Close all';
        });
      });
      if (ids.length) heading.appendChild(closeAll);
      function empty() {
        closeAll.remove();
        help.textContent = 'Nothing open. Apps you open appear here.';
        strip.appendChild(button('btn', 'Back', dismiss));
        if (A.topLayer() === L) A.setFocus(strip.querySelector('.f'));
      }
      // Each app: a close button (×) above it, then the app. Closing stops the app on the TV (an HDMI input is only taken
      // off the list) and the row closes up.
      function closeApp(id, col) {
        var cols = Array.prototype.slice.call(strip.children), i = cols.indexOf(col);
        var next = cols[i + 1] || cols[i - 1];
        A.api('/recent/close', { id: id }).catch(function () {});
        recentIds = recentIds.filter(function (x) { return x !== id; }); A.store('recent', recentIds);
        if (next) A.setFocus(next.querySelector('.rclose'));
        col.classList.add('gone');
        setTimeout(function () { col.remove(); if (!strip.children.length && A.topLayer() === L) empty(); }, 230);
      }
      function dismiss() {
        A.popLayer(L);
        if (A.overlay) A.endOverlay();
      }
      var tiles = {};
      function recentTile(id) {
        var input = A.inputById(id), tile;
        if (input) {
          tile = el('div', 'tile f'); var face = el('div', 'face'), ico = el('div', 'inputFace');
          A.inputIcon(input, ico); face.appendChild(ico); tile.appendChild(face);
          tile.appendChild(el('div', 'label', A.inputName(input)));
        } else {
          tile = A.makeTile(id);
          if (id === 'com.aurora.watched') tile.querySelector('.label').textContent = 'Watched';
        }
        delete tile.dataset.app;
        tile.run = function () {
          if (A.overlay) {
            if (opts && opts.returnTo === id) return dismiss();
            return A.tryLaunch(id).then(function (ok) { if (!ok) A.toast('Could not open ' + A.titleOf(id)); });
          }
          A.blackout(function () { A.popLayer(L); A.launch(id); });
        };
        return tile;
      }
      ids.forEach(function (id) {
        var tile = tiles[id] = recentTile(id);
        var col = el('div', 'rcol');
        col.dataset.recentApp = id;
        var x = button('rclose', undefined, function () { closeApp(id, col); });
        x.innerHTML = A.SVG('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>');
        col.appendChild(x); col.appendChild(tile);
        strip.appendChild(col);
      });
      card.appendChild(strip);
      help.textContent = 'OK opens · ▲ to the × closes an app · BACK goes back · hold BACK in any app to come here';
      card.appendChild(help);
      L = A.pushLayer({ el: box, first: '.tile', instant: !!(opts && opts.instant),
        onKey: function (direction) {
          if (direction === 'up' && S.focus && S.focus.classList.contains('rclose') && closeAll.isConnected) {
            A.setFocus(closeAll); return true;
          }
          if (direction === 'down' && S.focus === closeAll) {
            A.setFocus(strip.querySelector('.rclose')); return true;
          }
          return false;
        },
        onBack: function () { dismiss(); return true; } });
      if (A.overlay && ids.length) {
        var refreshApps = A.api('/apps').then(function (r) {
          (r.apps || []).forEach(function (app) { S.apps[app.id] = app; });
          A.store('apps', r.apps || []);
        }).catch(function () {});
        var refreshInputs = ids.some(function (id) { return /^com\.webos\.app\.hdmi[1-4]$/.test(id); })
          ? A.api('/inputs').then(function (r) { S.inputs = r.inputs || []; S.logos = r.logos || {}; }).catch(function () {})
          : Promise.resolve();
        Promise.all([refreshApps, refreshInputs]).then(function () {
          if (A.topLayer() !== L) return;
          ids.forEach(function (id) {
            var old = tiles[id];
            if (!old.isConnected || old.parentNode.classList.contains('gone')) return;
            var next = recentTile(id);
            old.replaceWith(next);
            if (S.focus === old) A.setFocus(next);
          });
        });
      }
      if (!ids.length) empty();
      A.placeGlass();
    }).catch(A.needBackend);
  };

  /* ------------------------------------------------------------ weather location */
  // Type a city; Open-Meteo's place search (the same free service the weather comes from) gives its position. Kept in the
  // backend's settings.json, so a deploy does not put the old place back.
  function askWeatherPlace(after) {
    askText('Weather location: city', '', function (name) {
      A.toast('Looking for ' + name + '…');
      fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=' + encodeURIComponent(name))
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var p = j && j.results && j.results[0];
          if (!p) return A.toast('No place called ' + name);
          var w = { city: p.name, lat: Math.round(p.latitude * 10000) / 10000, lon: Math.round(p.longitude * 10000) / 10000 };
          A.setWeatherPlace(w); save({ weather: w });
          A.toast('Weather: ' + p.name + (p.country ? ', ' + p.country : ''));
          if (after) after();
        }).catch(function () { A.toast('Could not look up the place (no internet?)'); });
    }, 28);
  }

  /* ------------------------------------------------------------ TV tab */
  function tvTargetPanel(after) {
    var p = listPanel('TV tab'), L;
    p.list.appendChild(row('Watched in Aurora', cfg.tvLaunchMode === 'watched' ? '✓' : '', function () {
      save({ tvLaunchMode: 'watched' }); A.popLayer(L); after();
    }));
    p.list.appendChild(row('Browser', cfg.tvLaunchMode === 'browser' ? '✓' : '', function () {
      save({ tvLaunchMode: 'browser' }); A.popLayer(L); after();
    }));
    p.list.appendChild(row('PlxNative', cfg.tvLaunchMode === 'plxnative' || cfg.tvLaunchMode === 'aurora-play' ? '✓' : '›', function () {
      save({ tvLaunchMode: 'plxnative' }); A.popLayer(L); after();
    }));
    if (cfg.blockLiveTv === false) {
      p.list.appendChild(row('Live TV', cfg.tvLaunchMode === 'livetv' ? '✓' : '', function () {
        save({ tvLaunchMode: 'livetv' }); A.popLayer(L); after();
      }));
    }
    p.list.appendChild(row('Installed app', cfg.tvLaunchMode === 'app' ? '✓' : '›', function () {
      var picker = scrollPanel('Choose an app for the TV tab'), apps = S.all.filter(function (app) {
        return !app.store && app.id !== 'com.webos.app.browser';
      });
      if (!apps.length) picker.list.appendChild(el('p', 'help', 'No compatible apps are installed.'));
      apps.forEach(function (app) {
        picker.list.appendChild(row(app.title, app.id === cfg.tvAppId ? '✓' : '', function () {
          save({ tvLaunchMode: 'app', tvAppId: app.id }); A.popLayer(L); after();
        }));
      });
      A.pushLayer({ el: picker.box });
    }));
    var selected = { watched: 1, browser: 2, 'aurora-play': 3, plxnative: 3, app: cfg.blockLiveTv === false ? 5 : 4 };
    if (cfg.blockLiveTv === false) selected.livetv = 4;
    L = A.pushLayer({ el: p.box, first: '.row:nth-child(' + (selected[cfg.tvLaunchMode] || 1) + ')' });
  }
  /* ------------------------------------------------------------ Aurora settings */
  function restartTv() {
    confirmBox('Restart the TV now?', 'Restart', function () {
      A.api('/reboot', {}).then(function () { A.toast('Restarting the TV…'); }).catch(A.needBackend);
    });
  }
  /* 2.5.3: a report for fixing bugs (aurorad /report, tv/report.js). The repository is public, so the report is cleaned on the
     TV before it leaves. Without a GitHub token on the TV it is kept there and filed from the PC (deploy.ps1). */
  function sendReport() {
    confirmBox('Send a report to GitHub?', 'Send', function () {
      A.toast('Preparing the report…');
      A.api('/report', { kind: 'report' }, 40000).then(function (r) {
        A.toast(r.sent ? 'Report sent to GitHub' + (r.number ? ' (issue #' + r.number + ')' : '') :
          'Report kept on the TV; it goes to GitHub with the next deploy from the PC');
      }).catch(function () { A.toast('Could not make the report'); });
    }, 'The repository is public. The report holds Aurora\'s version, the TV\'s memory, the app in front and the recent ' +
      'log, with addresses, titles and keys removed. A restart after a kernel fault sends one by itself.');
  }
  // 2.5.3: every open app is closed first (nothing is left running in standby), then the TV turns off (aurorad /power-off).
  function turnOffTv() {
    confirmBox('Turn the TV off now?', 'Turn off', function () {
      A.api('/power-off', {}).then(function () { A.toast('Closing the apps and turning the TV off…'); }).catch(A.needBackend);
    }, 'Every open app is closed first (the browser, the PC player, streaming apps), so nothing is left running.');
  }
  function settingChoices(label, values, selected, change, hold, help) {
    var p = listPanel(label), L;
    function close() { A.popLayer(L); }
    Object.keys(values).forEach(function (id) {
      var r = row(values[id], id === selected ? '✓' : '', function () { close(); change(id); },
        hold ? function () { hold(id, close); } : undefined);
      if (id === selected) r.classList.add('current');
      p.list.appendChild(r);
    });
    if (help) p.box.appendChild(el('p', 'help', help));
    L = A.pushLayer({ el: p.box, first: '.current' });
  }
  function resetOption(label, run) {
    confirmBox('Reset ' + label + ' to defaults?', 'Reset', run);
  }
  // The second clock's place: Off or one of main.js's CLOCK_ZONES, shown with the time there now.
  function zoneName(id) {
    var zone = (A.CLOCK_ZONES || []).filter(function (z) { return z[0] === id; })[0];
    return zone ? zone[1] : 'Off';
  }
  function zoneChoices(title, key, after) {
    var p = scrollPanel(title), L;
    var choices = [['', 'Off']].concat((A.CLOCK_ZONES || []).map(function (z) { return [z[0], z[1]]; }));
    choices.forEach(function (choice) {
      var current = (cfg[key] || '') === choice[0];
      var item = row(choice[1], current ? '✓' : '', function () {
        var change = {}; change[key] = choice[0];
        save(change); A.paintClock();
        A.popLayer(L);
        if (after) after();
      });
      if (current) item.classList.add('current');
      p.list.appendChild(item);
    });
    L = A.pushLayer({ el: p.box, first: '.current' });
  }
  function chooseMyLook(done, source) {
    ++revision;
    var body = source ? { mylookSource: source } : { overallTheme: 'mylook' };
    settingWrites = settingWrites.then(function () { return A.api('/settings', body, 15000); }).then(function (remote) {
      applyRemoteSettings(remote);
      done();
    }).catch(function () { A.toast('Could not restore Default'); });
  }
  function resetAppearance(id, done) {
    if (id === 'mylook') return confirmBox('Restore the Default theme’s saved appearance?', 'Restore', function () { chooseMyLook(done); });
    resetOption(OVERALL_THEMES[id] + ' appearance', function () {
      save({ overallTheme: id, theme: DEFAULTS.theme, inputPickerTheme: DEFAULTS.inputPickerTheme,
        inputPickerSize: DEFAULTS.inputPickerSize });
      applyTheme(cfg.theme);
      rememberInProfile();
      done();
    });
  }

  function wallpaperRotation() {
    var p = listPanel('Wallpaper rotation'), layer, config = S.walls.rotation, writes = Promise.resolve();
    var times = { 1: '1 minute', 5: '5 minutes', 15: '15 minutes', 30: '30 minutes', 60: '1 hour',
      180: '3 hours', 360: '6 hours', 720: '12 hours', 1440: '1 day' };
    var categories = { all: 'All', nature: 'Nature', animals: 'Animals', city: 'City', others: 'Others', favorites: 'Favorites' };
    function update(key, value) {
      var rotation = Object.assign({}, config);
      rotation[key] = value;
      config = rotation; draw(key);
      writes = writes.then(function () { return A.wallpaperEdit({ action: 'rotation', rotation: rotation }); }).then(function (data) {
        if (config === rotation) config = data.rotation;
      }, function () {
        if (config === rotation) {
          config = S.walls.rotation;
          if (A.topLayer() === layer) draw(key);
        }
        A.needBackend();
      });
    }
    function draw(focus) {
      p.list.textContent = '';
      if (!config) { p.list.appendChild(el('p', 'help', 'Loading wallpaper rotation…')); return; }
      var options = [
        ['enabled', 'Rotate wallpapers', config.enabled ? 'On' : 'Off', function () { update('enabled', !config.enabled); }],
        ['minutes', 'Change every', times[config.minutes], function () {
          settingChoices('Change every', times, String(config.minutes), function (id) { update('minutes', Number(id)); });
        }],
        ['category', 'Wallpaper category', categories[config.category], function () {
          settingChoices('Wallpaper category', categories, config.category, function (id) { update('category', id); });
        }],
        ['random', 'Random order', config.random ? 'On' : 'Off', function () { update('random', !config.random); }]
      ];
      options.forEach(function (option) {
        var item = row(option[1], option[2], option[3]); p.list.appendChild(item);
        if (focus === option[0]) A.setFocus(item);
      });
    }
    draw();
    layer = A.pushLayer({ el: p.box });
    if (!config) A.api('/wallpapers').then(function (data) {
      if (A.topLayer() !== layer) return;
      config = data.rotation;
      if (config) draw('enabled');
      else p.list.textContent = 'Wallpaper rotation needs the Aurora backend.';
    }).catch(function () { p.list.textContent = 'Could not load wallpaper rotation.'; });
  }

  var settingsScreen = function () {
    var fromQuickSettings = S.cc;
    A.closeCC(true);
    if (A.loadOverlayApps) A.loadOverlayApps();
    var box = el('div', 'full settings settingsIndex'), L;
    var card = el('section', 'settingsCard'), list = el('div', 'rows');
    card.appendChild(el('h2', '', 'Aurora settings')); card.appendChild(list); box.appendChild(card);
    var onOff = function (v) { return v ? 'On' : 'Off'; };
    var tmdb = 'Checking…', mediaRow;
    var labels = { appearance: 'Appearance', home: 'Home & header', quick: 'Quick Settings', inputs: 'Inputs', remote: 'Remote buttons',
      streaming: 'TV & streaming', pc: 'PC', apps: 'Apps', screensaver: 'Screensaver',
      profiles: 'Profiles', privacy: 'Privacy', system: 'System' };
    var ico = { appearance: 'image', home: 'home', quick: 'sliders', inputs: 'input', remote: 'remote', streaming: 'play', pc: 'plex',
      apps: 'apps', screensaver: 'spark', profiles: 'user', privacy: 'dnd', system: 'settings' };
    var pages = {
      appearance: function (draw) { return [
        ['Overall theme', cfg.overallTheme === 'mylook' ? 'Default' : OVERALL_THEMES[cfg.overallTheme], function () {
          var choices = cfg.mylookBase ? Object.assign({}, OVERALL_THEMES, { mylook: 'Default' }) : OVERALL_THEMES;
          settingChoices('Overall theme', choices, cfg.overallTheme, function (id) {
            if (id === 'mylook') return chooseMyLook(function () { draw('Overall theme'); });
            save({ overallTheme: id }); applyTheme(cfg.theme); draw('Overall theme');
          }, function (id, close) {
            if (id === 'mylook') {
              settingChoices('Copy a style to Default', OVERALL_THEMES, cfg.mylookBase, function (source) {
                chooseMyLook(function () { close(); draw('Overall theme'); }, source);
              });
              return;
            }
            resetAppearance(id, function () { close(); draw('Overall theme'); });
          }, cfg.mylookBase ? 'Hold OK on Default to copy a theme style.' : 'Hold OK on a theme to restore its default appearance.');
        }, function () { resetAppearance(DEFAULTS.overallTheme, function () { draw('Overall theme'); }); }],
        ['Liquid Glass tint', GLASS_TINTS[cfg.glassTint] || 'None', function () {
          settingChoices('Liquid Glass tint', GLASS_TINTS, GLASS_TINTS[cfg.glassTint] ? cfg.glassTint : 'none', function (id) {
            save({ glassTint: id }); applyTint(); draw('Liquid Glass tint');
          }, null, 'Classic is the glass as it was before the tints. None gives the dock the same tint as Quick Settings; a colour lies over every glass surface, the TV submenu and Glass TV settings.');
        }, function () { resetOption('Liquid Glass tint', function () { save({ glassTint: 'none', glassTintStrength: 'medium' }); applyTint(); draw('Liquid Glass tint'); }); }],
        GLASS_TINTS[cfg.glassTint] && ['none', 'classic'].indexOf(cfg.glassTint) < 0 ? ['Tint strength', TINT_STRENGTHS[cfg.glassTintStrength] || 'Medium', function () {
          settingChoices('Tint strength', TINT_STRENGTHS, TINT_STRENGTHS[cfg.glassTintStrength] ? cfg.glassTintStrength : 'medium', function (id) {
            save({ glassTintStrength: id }); applyTint(); draw('Tint strength');
          });
        }] : null,
        ['Liquid Glass TV settings', onOff(cfg.glassTvSettings), function () { setGlassSettings(!cfg.glassTvSettings); }],
        ['Settings pages', SETTINGS_DESIGNS[design()], function () {
          settingChoices('Settings pages', SETTINGS_DESIGNS, design(), function (id) {
            if (id === design()) return;
            save({ settingsDesign: id }); reopenCategory('appearance', 'Settings pages');
          }, null, 'How each Launcher settings page looks. Classic is the look from before 2.5.5. The main Launcher settings list stays the same in all of them.');
        }],
        ['Restore default appearance', '›', function () {
          resetAppearance(cfg.overallTheme, function () { draw('Restore default appearance'); });
        }],
        overallBase() !== 'glass' ? ['Home layout', THEMES[cfg.theme], function () {
          settingChoices('Home layout', THEMES, cfg.theme, function (id) { setTheme(id); draw('Home layout'); });
        }, function () { resetOption('Home layout', function () { setTheme(DEFAULTS.theme); draw('Home layout'); }); }] : null,
        ['Weather location', (A.weatherPlace() || {}).city || '', function () {
          askWeatherPlace(function () { draw('Weather location'); });
        }]
      ]; },
      home: function (draw) { return [
        ['Header tabs', '›', headerPanel],
        ['Second clock', zoneName(cfg.clockZone), function () {
          zoneChoices('Second clock', 'clockZone', function () { draw('Second clock'); });
        }],
        ['Temperature beside the clock', onOff(cfg.clockTemp), function () { save({ clockTemp: !cfg.clockTemp }); A.paintClock(); }],
        ['HDMI shortcuts', cfg.hdmiStyle === 'glass' ? 'Liquid Glass' : 'Dark', function () {
          settingChoices('HDMI shortcuts', { dark: 'Dark', glass: 'Liquid Glass' }, cfg.hdmiStyle === 'glass' ? 'glass' : 'dark', function (id) {
            save({ hdmiStyle: id }); applyTint(); draw('HDMI shortcuts');
          });
        }],
        ['“hello” greeting at start', onOff(cfg.intro), function () { save({ intro: !cfg.intro }); }]
      ]; },
      quick: function (draw) { return [
        ['Second clock in Quick Settings', zoneName(cfg.ccClockZone), function () {
          zoneChoices('Second clock in Quick Settings', 'ccClockZone', function () { draw('Second clock in Quick Settings'); });
        }],
        ['Temperature in Quick Settings', onOff(cfg.ccTemp !== false), function () { save({ ccTemp: cfg.ccTemp === false }); A.paintClock(); }],
        ['Quick settings buttons', '›', ccButtonsPanel],
        ['Large quick settings shortcuts', '›', largeShortcutsPanel],
        ['Notification banners', onOff(cfg.notifications), function () { save({ notifications: !cfg.notifications }); }],
        ['Do Not Disturb', onOff(cfg.dnd), function () { setDnd(!cfg.dnd, true); }]
      ]; },
      inputs: function (draw) { return [
        ['Input picker theme', PICKER_THEMES[cfg.inputPickerTheme], function () {
          settingChoices('Input picker theme', PICKER_THEMES, cfg.inputPickerTheme, function (id) {
            save({ inputPickerTheme: id }); draw('Input picker theme');
          });
        }, function () { resetOption('Input picker theme', function () {
          save({ inputPickerTheme: DEFAULTS.inputPickerTheme }); draw('Input picker theme');
        }); }],
        ['Liquid Glass picker size', PICKER_SIZES[cfg.inputPickerSize], function () {
          settingChoices('Liquid Glass picker size', PICKER_SIZES, cfg.inputPickerSize, function (id) {
            save({ inputPickerSize: id }); draw('Liquid Glass picker size');
          });
        }, function () { resetOption('Liquid Glass picker size', function () {
          save({ inputPickerSize: DEFAULTS.inputPickerSize }); draw('Liquid Glass picker size');
        }); }],
        ['Preview input picker', '›', function () { inputMenu(false); }],
        ['Manage picker inputs', '›', function () { inputMenu(true); }]
      ]; },
      streaming: function (draw) { return [
        ['TV tab', cfg.tvLaunchMode === 'app' ? A.titleOf(cfg.tvAppId) :
          ({ browser: 'Browser', 'aurora-play': 'PlxNative', plxnative: 'PlxNative', livetv: 'Live TV' })[cfg.tvLaunchMode] || 'Watched in Aurora',
          function () { tvTargetPanel(function () { draw('TV tab'); }); }],
        ['Streaming theme', STREAMING_THEMES[cfg.streamingTheme], function () {
          settingChoices('Streaming theme', STREAMING_THEMES, cfg.streamingTheme, function (id) {
            save({ streamingTheme: id });
            if (hooks.streamingTheme) hooks.streamingTheme(cfg);
            draw('Streaming theme');
          });
        }, function () { resetOption('Streaming theme', function () {
          save({ streamingTheme: DEFAULTS.streamingTheme });
          if (hooks.streamingTheme) hooks.streamingTheme(cfg);
          draw('Streaming theme');
        }); }],
        ['Search & Cinema Mode', tmdb, function () { A.toast('Save your TMDB key as tv/tmdb.key, then deploy'); }]
      ]; },
      pc: function (draw) {
        var themes = { aurora: 'Aurora Night', classic: 'Classic', native: 'Native Stage',
          cinema: 'Home Theater', fusion: 'Cinema Mix', showcase: 'Showcase' };
        var modes = { native: 'PC player', previous: (themes[cfg.pcTheme] || themes.classic) + ' (previous)' };
        return [
          ['PC appearance', modes[cfg.pcAppearance] || modes.native, function () {
            settingChoices('PC appearance', modes, cfg.pcAppearance, function (mode) {
              save({ pcAppearance: mode }); draw('PC appearance');
            });
          }],
          ['PC player settings', '›', function () { A.openPcSettings(); }],
          ['Open PC player', '›', function () { A.openNativePlex(); }]
        ];
      },
      apps: function () { return [['Hidden apps', (cfg.hiddenLauncherApps || []).length || '›', hiddenAppsPanel]]; },
      screensaver: function (draw) { return [
        ['Screensaver starts after', ssLabel(ssSeconds()), function () { ssTimePanel(function () { draw('Screensaver starts after'); }); }],
        ['After a title is paused', pausedLabel(pausedSeconds()), function () { pausedTimePanel(function () { draw('After a title is paused'); }); }],
        ['Fireworks', '›', function () { if (hooks.screensaverPanel) hooks.screensaverPanel(); }]
      ]; },
      profiles: function () { return [
        ['Profiles', onOff(!cfg.profilesOff), function () { save({ profilesOff: !cfg.profilesOff }); applyProfiles(); }],
        cfg.profilesOff ? null : ['Profile', activeProfile().name, profilePanel]
      ]; },
      privacy: function () { return [['Privacy & ads', '›', function () {
        // The Privacy screen's script loads on first use (it is not needed to start the launcher).
        A.loadAsset('privacy-ui.js').then(function () { if (hooks.privacy) hooks.privacy(); }, A.needBackend);
      }]]; },
      /* Remote buttons (2.5.3, aurorad /remote, tv/remote.js): Aurora's button preset, all at once or one button at a
         time; each row says which button it is and what Aurora makes it do. Off gives the button back to the TV. */
      remote: function (draw) {
        if (!remoteState) {
          A.api('/remote').then(function (r) { remoteState = r; draw(); }, function () { remoteState = { error: true, buttons: [] }; draw(); });
          return [['Reading the remote buttons…', '', function () {}]];
        }
        if (remoteState.error || !remoteState.available) return [['Remote buttons need the Aurora backend and its button preset', '', function () {
          remoteState = null; draw();
        }]];
        function change(body, label) {
          A.api('/remote', body).then(function (r) { remoteState = r; draw(label); }, function () { A.toast('Could not change the remote buttons'); });
        }
        var all = remoteState.on === remoteState.total ? 'All on' : remoteState.on ? remoteState.on + ' of ' + remoteState.total + ' on' : 'All off';
        return [['All remote buttons', all, function () { change({ all: remoteState.on < remoteState.total }, 'All remote buttons'); }]]
          .concat(remoteState.buttons.map(function (b) {
            var label = b.button + ': ' + b.does;
            return [label, b.on ? 'On' : 'Off', function () { change({ code: b.code, on: !b.on }, label); }, undefined, 'rowWrap'];
          }));
      },
      system: function () { return [
        ['Start on Aurora at power-on', onOff(cfg.startOnLauncher !== false), function () {
          save({ startOnLauncher: cfg.startOnLauncher === false });
        }],
        ['TV settings', '›', function () { A.launchFirst(['com.palm.app.settings'], 'Settings'); }],
        ['Update launcher', '›', launcherUpdate],
        ['Send a report to GitHub', '›', sendReport],
        ['Aurora version', '2.5.5', function () { A.toast('Aurora 2.5.5'); }]
      ]; }
    };
    var remoteState = null;
    /* Remote buttons (2.5.4; drawn after the owner's own remote in 2.5.5): a picture of the remote instead of a list.
       Point at a button, or move to it with the arrows, to read what it does now and what Aurora's preset makes it do; OK
       (or a click) changes it: an Aurora action, nothing, or the TV's own. Power, the numbers, volume, mute, the
       wheel and NETFLIX stay the TV's (drawn dimmed). The layout follows the owner's photo of the remote (2026-12-12):
       power, 1-9, LIST / 0 (QUICK ACCESS) / AD/SAP, the volume and channel rockers with mute and the microphone between
       them, Home and Input, the wheel, BACK and Settings, the four colour keys, then NETFLIX / Apps, Disney+ / VIVO go,
       LG Channels / alexa and the NFC mark; on a 260 x 880 drawing. The codes are what each button sent in the button
       check of 2026-12-12: LIST 362, AD/SAP 994, Apps 1038, VIVO go 1083. [code, face, x, y, width, height, classes, name] */
    var REMOTE_KEYS = [
      ['power', 'svg:power', 94, 54, 44, 44, 'round fixedKey powerKey', 'Power'],
      ['num1', '1', 54, 105, 42, 42, 'round fixedKey digitKey', 'Number 1'], ['num2', '2', 130, 105, 42, 42, 'round fixedKey digitKey', 'Number 2'],
      ['num3', '3', 206, 105, 42, 42, 'round fixedKey digitKey', 'Number 3'], ['num4', '4', 54, 155, 42, 42, 'round fixedKey digitKey', 'Number 4'],
      ['num5', '5', 130, 155, 42, 42, 'round fixedKey digitKey', 'Number 5'], ['num6', '6', 206, 155, 42, 42, 'round fixedKey digitKey', 'Number 6'],
      ['num7', '7', 54, 205, 42, 42, 'round fixedKey digitKey', 'Number 7'], ['num8', '8', 130, 205, 42, 42, 'round fixedKey digitKey', 'Number 8'],
      ['num9', '9', 206, 205, 42, 42, 'round fixedKey digitKey', 'Number 9'],
      ['362', 'svg:list', 54, 255, 42, 42, 'round'], ['num0', '0', 130, 255, 42, 42, 'round fixedKey digitKey', 'Number 0 (held: Quick Access)'],
      ['994', '•••', 206, 255, 42, 42, 'round'],
      ['volume', '+\n\n\n−', 54, 352, 46, 116, 'rocker fixedKey', 'Volume'],
      ['mute', 'svg:mute', 130, 336, 42, 42, 'round fixedKey', 'Mute'],
      ['402', 'svg:chUp', 206, 324, 46, 58, 'rockerTop', 'Channel ▲'], ['403', 'svg:chDown', 206, 381, 46, 58, 'rockerBottom', 'Channel ▼'],
      ['428', 'svg:mic', 130, 404, 42, 42, 'round'],
      ['773', 'svg:home', 54, 440, 44, 44, 'round homeKey'], ['241', 'svg:input', 206, 440, 44, 44, 'round'],
      ['wheel', '', 130, 532, 170, 170, 'wheel fixedKey', 'Wheel and arrows'],
      ['ok', '', 130, 532, 64, 64, 'round okKey fixedKey', 'OK (press the wheel)'],
      ['412', 'svg:back', 54, 625, 44, 44, 'round'], ['139', 'svg:settings', 206, 625, 44, 44, 'round'],
      ['398', '•', 50, 668, 44, 18, 'colour red'], ['399', '••', 104, 668, 44, 18, 'colour green'],
      ['400', '•••', 158, 668, 44, 18, 'colour yellow'], ['blue-hold', '••••', 212, 668, 44, 18, 'colour blue'],
      ['netflix', 'NETFLIX', 76, 708, 100, 32, 'appKey fixedKey netflixKey', 'NETFLIX'], ['1038', 'Apps', 184, 708, 100, 32, 'appKey'],
      ['1042', 'Disney+', 76, 746, 100, 32, 'appKey'], ['1083', 'VIVO go', 184, 746, 100, 32, 'appKey'],
      ['1043', 'LG Channels', 76, 784, 100, 32, 'appKey smallApp'], ['1086', 'alexa', 184, 784, 100, 32, 'appKey']
    ];
    // Printed on the remote, not buttons: the captions under the LIST row and the NFC mark. [text, x, y, classes]
    var REMOTE_PRINT = [['LIST', 54, 282, 'remoteCaption'], ['QUICK\nACCESS', 130, 286, 'remoteCaption'],
      ['AD/SAP', 206, 282, 'remoteCaption'], ['N', 130, 838, 'remoteNfc']];
    function remotePage() {
      var page = el('div', 'full settings settingsCategory remotePage'), card = el('section', 'settingsCard remoteCard');
      var wrap = el('div', 'remoteWrap'), body = el('div', 'remoteBody'), info = el('div', 'remoteInfo');
      var name = el('h3', 'remoteKeyName', 'Remote buttons'), now = el('p', 'remoteNow', 'Reading the remote buttons…');
      var preset = el('p', 'help remotePreset', ''), note = el('p', 'help remoteNote',
        'Point at a button, or move to it with the arrows. OK changes what it does.');
      var nodes = {}, layer, shown = null;
      card.appendChild(el('h2', '', 'Remote buttons'));
      info.appendChild(name); info.appendChild(now); info.appendChild(preset); info.appendChild(note);
      var allRow = row('All remote buttons', '', function () {
        if (!remoteState || !remoteState.available) return;
        change({ all: remoteState.on < remoteState.total });
      });
      allRow.classList.add('remoteAll');
      info.appendChild(allRow);
      wrap.appendChild(body); wrap.appendChild(info); card.appendChild(wrap); page.appendChild(card);
      function buttonOf(code) {
        return remoteState && remoteState.buttons ? remoteState.buttons.filter(function (b) { return b.code === code; })[0] : null;
      }
      function describe(key) {
        shown = key;
        var b = buttonOf(key[0]);
        name.textContent = b ? b.button : key[7] || key[0];
        if (!remoteState) return;
        if (remoteState.error || !remoteState.available) {
          now.textContent = 'Remote buttons need the Aurora backend and its button preset.'; preset.textContent = ''; return;
        }
        if (!b) {
          now.textContent = 'The TV\'s own. Aurora cannot change this button.';
          preset.textContent = '';
          return;
        }
        now.textContent = 'Now: ' + b.does;
        preset.textContent = 'Aurora\'s preset: ' + b.preset + (b.on === true ? ' (as now)' : '');
      }
      function paint() {
        REMOTE_KEYS.forEach(function (key) {
          var node = nodes[key[0]], b = buttonOf(key[0]);
          if (!node) return;
          node.classList.toggle('mapped', !!b && b.action !== 'tv');
          node.classList.toggle('changed', !!b && b.on === false);
        });
        var all = !remoteState || !remoteState.available ? '' : remoteState.on === remoteState.total ? 'All on' :
          remoteState.on ? remoteState.on + ' of ' + remoteState.total + ' as Aurora\'s preset' : 'All off';
        allRow.querySelector('.rValue').textContent = all;
        if (shown) describe(shown);
      }
      function change(body, focusCode) {
        A.api('/remote', body).then(function (r) {
          remoteState = r; paint();
          if (focusCode && nodes[focusCode] && A.topLayer() === layer) A.setFocus(nodes[focusCode]);
        }, function () { A.toast('Could not change the remote buttons'); });
      }
      function remap(key) {
        var b = buttonOf(key[0]);
        if (!b) { describe(key); now.textContent = 'The TV\'s own. Aurora cannot change this button.'; return; }
        var p = scrollPanel(b.button + ': what it does'), choiceLayer;
        b.choices.forEach(function (action) {
          var label = (remoteState.actions || {})[action] || action;
          if (action === b.presetAction) label += ' · Aurora\'s preset';
          var r = row(label, action === b.action ? '✓' : '', function () {
            A.popLayer(choiceLayer);
            if (action !== b.action) change({ code: b.code, action: action }, b.code);
          });
          if (action === b.action) r.classList.add('current');
          p.list.appendChild(r);
        });
        if (b.code === '773') p.box.appendChild(el('p', 'help', 'LG\'s own Home is blocked on this TV: with “The TV\'s own”, Home does nothing.'));
        if (b.code === '412') p.box.appendChild(el('p', 'help', 'BACK is Aurora\'s (held: Recently opened) or the TV\'s own.'));
        choiceLayer = A.pushLayer({ el: p.box, first: '.current' });
      }
      // The channel rocker's arrows are drawn (2.5.5): the ⌃ ⌄ characters are not in the TV's fonts and showed nothing.
      var KEY_ICONS = { chUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>',
        chDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
        mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
        back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7 4.5 11.5 9 16"/><path d="M5 11.5h9a5 5 0 0 1 0 10h-2"/></svg>',
        list: '<svg viewBox="0 0 30 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 7h9M3 12h9M3 17h9M17 18l4-12M23 12h5"/></svg>',
        power: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3.5v8M7.2 6.6a7.5 7.5 0 1 0 9.6 0"/></svg>',
        mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/></svg>' };
      REMOTE_PRINT.forEach(function (print) {
        var mark = el('span', print[3], print[0]);
        mark.style.left = print[1] + 'px'; mark.style.top = print[2] + 'px';
        body.appendChild(mark);
      });
      REMOTE_KEYS.forEach(function (key) {
        var icon = /^svg:/.test(key[1]) ? key[1].slice(4) : '';
        var node = button('remoteKey ' + key[6], icon ? '' : key[1], function () { remap(key); });
        if (icon) node.innerHTML = KEY_ICONS[icon] || A.UI[icon] || '';
        node.style.left = (key[2] - key[4] / 2) + 'px'; node.style.top = (key[3] - key[5] / 2) + 'px';
        node.style.width = key[4] + 'px'; node.style.height = key[5] + 'px';
        node.dataset.key = key[0];
        node.onFocused = function () { describe(key); };
        node.addEventListener('mouseenter', function () { describe(key); });
        if (key[0] === 'wheel') node.classList.remove('f');    // the OK key in its middle is the one to point at
        nodes[key[0]] = node;
        body.appendChild(node);
      });
      layer = A.pushLayer({ el: page, instant: A.overlay, first: '[data-key="773"]' });
      A.api('/remote').then(function (r) { remoteState = r; paint(); }, function () {
        remoteState = { error: true, buttons: [] }; now.textContent = 'Remote buttons need the Aurora backend.';
      });
    }
    /* Settings pages (2.5.5, the owner's redesign of every Launcher settings page; the main list stays as it is). Four
       designs, chosen in Appearance > Settings pages:
       - Split view (the default): the category's icon, name and summary on the left; its settings on the right in
         named groups, each with a line that says what it does.
       - Tiles: one tile per setting (icon, name, what it does, its value).
       - Sidebar: every category down the left (moving onto one shows it on the right), its settings on the right.
       - Classic: the single list of 2.5.4 and before.
       In the new designs an On / Off setting is drawn as a switch. META: [group, what it does, icon] per setting. */
    var SETTINGS_DESIGNS = { split: 'Split view', tiles: 'Tiles', sidebar: 'Sidebar', classic: 'Classic' };
    function design() { return SETTINGS_DESIGNS[cfg.settingsDesign] ? cfg.settingsDesign : 'split'; }
    var SUMMARY = { appearance: 'Theme, Liquid Glass, tint and the look of these pages', home: 'Header tabs, clocks and the HDMI shortcuts',
      quick: 'What Quick Settings shows', inputs: 'The HDMI picker the Input button opens', remote: 'What each button of the remote does',
      streaming: 'The TV tab and the look of streaming', pc: 'The PC tab and the PC player', apps: 'Apps hidden from the launcher',
      screensaver: 'When the screensaver starts, and its fireworks', profiles: 'Profiles and who is watching',
      privacy: 'Ads, tracking and LG\'s own services', system: 'Start-up, updates, reports and the version' };
    var META = {
      'Overall theme': ['Look', 'The colours and layout of the whole launcher.', 'image'],
      'Home layout': ['Look', 'How Home is laid out.', 'home'],
      'Settings pages': ['Look', 'How these settings pages look.', 'sliders'],
      'Restore default appearance': ['Look', 'Puts the theme\'s own look back.', 'sync'],
      'Liquid Glass tint': ['Liquid Glass', 'A colour over every glass surface.', 'leaf'],
      'Tint strength': ['Liquid Glass', 'How strong the tint is.', 'sun'],
      'Liquid Glass TV settings': ['Liquid Glass', 'LG\'s own settings app drawn as glass.', 'glassSettings'],
      'Weather location': ['Weather', 'The place the weather and temperature are for.', 'sun'],
      'Header tabs': ['Header', 'Which tabs the header shows.', 'apps'],
      'Second clock': ['Clock', 'A second time zone beside the clock.', 'recent'],
      'Temperature beside the clock': ['Clock', 'The outside temperature next to the time.', 'sun'],
      'HDMI shortcuts': ['Home', 'The look of the HDMI shortcuts above the dock.', 'input'],
      '“hello” greeting at start': ['Home', 'A greeting when the launcher starts.', 'user'],
      'Second clock in Quick Settings': ['Clock', 'A second time zone in Quick Settings.', 'recent'],
      'Temperature in Quick Settings': ['Clock', 'The temperature beside the Quick Settings clock.', 'sun'],
      'Quick settings buttons': ['Buttons', 'Which round buttons and app shortcuts show.', 'sliders'],
      'Large quick settings shortcuts': ['Buttons', 'Which large tiles show.', 'apps'],
      'Notification banners': ['Notices', 'Short banners, for example for a new wallpaper.', 'spark'],
      'Do Not Disturb': ['Notices', 'Holds every banner back.', 'moon'],
      'Input picker theme': ['Look', 'The look of the HDMI picker.', 'input'],
      'Liquid Glass picker size': ['Look', 'How large the Liquid Glass picker is.', 'picture'],
      'Preview input picker': ['Inputs', 'Opens the picker as the Input button would.', 'play'],
      'Manage picker inputs': ['Inputs', 'Show, hide or rename each input.', 'sliders'],
      'TV tab': ['TV', 'What the TV header opens.', 'play'],
      'Streaming theme': ['TV', 'The look of the TV submenu and its player.', 'cinema'],
      'Search & Cinema Mode': ['Search', 'Needs a TMDB key on the TV.', 'search'],
      'PC appearance': ['PC', 'The PC tab: the PC player itself, or Aurora\'s catalog.', 'plex'],
      'PC player settings': ['PC player', 'Quality, subtitles and languages of the PC player.', 'settings'],
      'Open PC player': ['PC player', 'Opens the PC player app.', 'play'],
      'Hidden apps': ['Apps', 'Apps hidden from the launcher; bring them back here.', 'apps'],
      'Screensaver starts after': ['Timing', 'Idle time before the screensaver starts.', 'recent'],
      'After a title is paused': ['Timing', 'How soon a paused film or show gets the screensaver.', 'recent'],
      'Fireworks': ['Look', 'Speed and number of the fireworks.', 'spark'],
      'Profiles': ['Profiles', 'A profile circle beside the clock.', 'user'],
      'Profile': ['Profiles', 'Who is watching now.', 'user'],
      'Privacy & ads': ['Privacy', 'Blocklists, and LG\'s ad and tracking settings.', 'dnd'],
      'Start on Aurora at power-on': ['Start-up', 'Aurora comes up when the TV turns on.', 'home'],
      'TV settings': ['TV', 'LG\'s own settings app.', 'settings'],
      'Update launcher': ['Updates', 'Looks for a newer Aurora on GitHub.', 'sync'],
      'Send a report to GitHub': ['Updates', 'Files a bug report with the logs.', 'spark'],
      'Aurora version': ['Updates', 'The version that runs now.', 'aurora']
    };
    var openPage = null;                  // the category page on screen: { layer, id } (Settings pages reopens it)
    var rootLayer = null, switching = false;   // the settings screen's own layer: the index, or the root sidebar
    // Settings pages changed (2.5.5): the settings screen is built again in the new design, on the same setting. Sidebar
    // replaces the main menu as well, so the whole screen is closed (without its onClose) and opened again.
    function reopenCategory(id, focus) {
      switching = true;
      if (rootLayer) A.popLayer(rootLayer);
      else if (openPage && openPage.layer) A.popLayer(openPage.layer);
      switching = false;
      openRoot(id, focus);
    }
    function closeSettings() {
      if (switching) return;
      if (fromQuickSettings) A.openCC();
      else if (A.overlay) A.endOverlay();
    }
    // A row moved into view inside a page's own scroll box (split and sidebar pages scroll, tiles and classic fit).
    function keepInView(box, node) {
      if (!box || !box.contains(node)) return;
      var b = box.getBoundingClientRect(), r = node.getBoundingClientRect();
      if (r.top - 18 < b.top) box.scrollTop -= b.top - r.top + 18;
      else if (r.bottom + 18 > b.bottom) box.scrollTop += r.bottom - b.bottom + 18;
    }
    function settingRow(item, look, catId, run, scroller) {
      var meta = META[item[0]] || [];
      var r = row(item[0], item[1], run, item[3]);
      if (item[4]) r.classList.add(item[4]);      // 'rowWrap': a label that may take two lines
      if (scroller) r.onFocused = function () { keepInView(scroller, r); };
      if (look === 'classic') return r;
      var label = r.querySelector('.rLabel'), text = el('span', 'rText');
      r.insertBefore(text, label); text.appendChild(label);
      if (meta[1]) text.appendChild(el('span', 'rDesc', meta[1]));
      if (look === 'tiles') {
        var icon = el('span', 'settingsIcon'); icon.innerHTML = A.UI[meta[2]] || A.UI[ico[catId]] || A.UI.sliders;
        r.insertBefore(icon, r.firstChild);
      }
      if (item[1] === 'On' || item[1] === 'Off') { r.classList.add('isSwitch'); r.classList.toggle('switchOn', item[1] === 'On'); }
      else if (item[1] === '›') r.classList.add('isLink');
      return r;
    }
    // The settings of category `id` into `holder`, in design `look` (split view groups them under their names).
    function fillRows(id, holder, look, redraw, focus, layerOf, scroller) {
      holder.textContent = '';
      var groups = {}, focused = null;
      pages[id](redraw).filter(Boolean).forEach(function (item) {
        var r = settingRow(item, look, id, function () { item[2](); if (A.topLayer() === layerOf()) redraw(item[0]); }, scroller);
        if (item[0] === 'Search & Cinema Mode') mediaRow = r.querySelector('.rValue');
        var target = holder;
        if (look === 'split') {
          var name = (META[item[0]] || [])[0] || labels[id];
          if (!groups[name]) {
            var group = el('div', 'settingsGroup'), list = el('div', 'groupRows');
            group.appendChild(el('h4', 'settingsGroupName', name)); group.appendChild(list);
            holder.appendChild(group); groups[name] = list;
          }
          target = groups[name];
        }
        target.appendChild(r);
        if (focus === item[0]) focused = r;
      });
      if (focused && A.topLayer() === layerOf()) A.setFocus(focused);
      return focused;
    }
    var CREDITS = 'Movie and show data: TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB. Where-to-watch data: JustWatch.';
    function category(id, focus) {
      if (id === 'remote') return remotePage();
      var look = design();
      if (look === 'sidebar') return sidebarPage(id, focus);
      var page = el('div', 'full settings settingsCategory settingsDesign-' + look), content = el('section', 'settingsCard');
      var rows = el('div', 'rows'), layer, scroller = null, side = null;
      if (look === 'split') {
        side = el('section', 'settingsCard settingsSplitSide');
        var hero = el('span', 'settingsHeroIcon'); hero.innerHTML = A.UI[ico[id]] || A.UI.sliders;
        side.appendChild(hero); side.appendChild(el('h2', '', labels[id])); side.appendChild(el('p', 'settingsSummary', SUMMARY[id] || ''));
        content.classList.add('settingsSplitMain');
        scroller = el('div', 'settingsScroll'); scroller.appendChild(rows); content.appendChild(scroller);
        page.appendChild(side); page.appendChild(content);
      } else {
        content.appendChild(el('h2', '', labels[id]));
        if (look === 'tiles') content.appendChild(el('p', 'settingsSummary', SUMMARY[id] || ''));
        content.appendChild(rows); page.appendChild(content);
      }
      if (id === 'streaming') (side || content).appendChild(el('p', 'settingsCredits', CREDITS));
      function draw(label) {
        if (layer && A.topLayer() !== layer) return;
        fillRows(id, rows, look, draw, label, function () { return layer; }, scroller);
      }
      draw();
      layer = A.pushLayer({ el: page, instant: A.overlay });
      openPage = { layer: layer, id: id };
      if (focus) draw(focus);
    }
    /* Sidebar design: the categories down the left in your own order, with Power last. Moving onto one shows its
       settings on the right (after a short pause, so running down the list stays quick); OK on it moves into them;
       ◀ from the settings goes back to the category. Remote buttons opens its picture of the remote on OK.
       2.5.5 (the owner): with Sidebar chosen, the main Launcher settings menu is this page too (root): it opens with the
       focus on the first category, hold OK on a category picks it up (▲ ▼ move it, OK puts it here, BACK cancels), and
       BACK closes the settings. */
    function sidebarPage(id, focus, root) {
      var page = el('div', 'full settings settingsCategory settingsDesign-sidebar' + (root ? ' settingsRoot' : '')), layer,
        current = '', timer = 0;
      var side = el('nav', 'settingsCard settingsSidebar'), main = el('section', 'settingsCard settingsSideMain');
      var title = el('h2', '', ''), summary = el('p', 'settingsSummary', ''), scroller = el('div', 'settingsScroll');
      var rows = el('div', 'rows'), credits = el('p', 'settingsCredits', CREDITS), items = {}, powerItem;
      var moving = null, movingFrom = null;
      scroller.appendChild(rows); main.appendChild(title); main.appendChild(summary); main.appendChild(scroller); main.appendChild(credits);
      side.appendChild(el('h3', 'settingsSideTitle', 'Aurora settings'));
      page.appendChild(side); page.appendChild(main);
      function sideItem(cid, name, iconHtml, run, hold) {
        var item = button('row settingsSideItem', undefined, run, hold);
        var icon = el('span', 'settingsIcon'); icon.innerHTML = iconHtml;
        item.appendChild(icon); item.appendChild(el('span', 'rLabel', name));
        item.onFocused = function () {
          clearTimeout(timer);
          if (cid && cid !== current && !moving) timer = setTimeout(function () { if (A.topLayer() === layer) show(cid); }, 160);
        };
        side.appendChild(item);
        return item;
      }
      function categoryItems() { return Array.prototype.filter.call(side.children, function (node) { return node.dataset.category; }); }
      function pickUp(item) {
        if (moving) return putDown();
        clearTimeout(timer);
        moving = item; movingFrom = categoryItems().map(function (node) { return node.dataset.category; });
        item.classList.add('moving');
        summary.textContent = '▲ ▼ move it · OK puts it here · BACK puts it back';
        A.setFocus(item);
      }
      function putDown(cancel) {
        if (!moving) return false;
        var item = moving; moving = null;
        if (cancel) movingFrom.forEach(function (cid) { side.insertBefore(items[cid], powerItem); });
        else save({ settingsOrder: categoryItems().map(function (node) { return node.dataset.category; }) });
        item.classList.remove('moving');
        summary.textContent = SUMMARY[current] || '';
        A.setFocus(item);
        return true;
      }
      function moveBy(step) {
        var list = categoryItems(), i = list.indexOf(moving), j = i + step;
        if (i < 0 || j < 0 || j >= list.length) return;
        side.insertBefore(moving, step > 0 ? list[j].nextSibling : list[j]);
        A.setFocus(moving);
      }
      order().forEach(function (cid) {
        var item = items[cid] = sideItem(cid, labels[cid], A.UI[ico[cid]] || A.UI.sliders, function () {
          if (moving) return putDown();
          clearTimeout(timer);
          if (cid === 'remote') return remotePage();
          if (cid !== current) show(cid);
          var first = rows.querySelector('.f'); if (first) A.setFocus(first);
        }, function () { pickUp(item); });
        item.dataset.category = cid;
      });
      powerItem = sideItem('', 'Power', A.UI.screenOff, function () { if (moving) return putDown(); powerPanel(); });
      function draw(label) {
        if (layer && A.topLayer() !== layer) return;
        if (current === 'remote') {
          rows.textContent = '';
          rows.appendChild(settingRow(['Open the picture of the remote', '›', remotePage], 'sidebar', 'remote', remotePage, scroller));
          return;
        }
        fillRows(current, rows, 'sidebar', draw, label, function () { return layer; }, scroller);
      }
      function show(cid) {
        current = cid;
        Object.keys(items).forEach(function (k) { items[k].classList.toggle('on', k === cid); });
        title.textContent = labels[cid]; summary.textContent = SUMMARY[cid] || '';
        credits.style.display = cid === 'streaming' ? '' : 'none';
        scroller.scrollTop = 0;
        draw();
      }
      show(id);
      layer = A.pushLayer({ el: page, instant: A.overlay, first: root && !focus ? '.settingsSideItem.on' : '.settingsSideMain .f',
        onKey: function (direction) {
          if (moving) {
            if (direction === 'up' || direction === 'down') moveBy(direction === 'up' ? -1 : 1);
            return true;
          }
          if (direction !== 'left' || !main.contains(S.focus) || !items[current]) return false;
          A.setFocus(items[current]);
          return true;
        },
        onBack: function () { return putDown(true); },
        onClose: root ? closeSettings : undefined });
      openPage = { layer: layer, id: id };
      if (root) rootLayer = layer;
      if (focus) draw(focus);
      return layer;
    }
    function order() {
      var ids = Object.keys(labels), saved = (cfg.settingsOrder || []).filter(function (id) { return labels.hasOwnProperty(id); });
      return saved.concat(ids.filter(function (id) { return saved.indexOf(id) < 0; }));
    }
    /* Your own order of the categories (2.5.4, replaces "Reorder categories"): hold OK on a category (or hold the
       pointer on it) to pick it up, as in Quick Settings; ▲ ▼ or the pointer move it, OK or a click puts it down and
       saves the order, BACK puts it back where it was. */
    var moving = null, movingFrom = null;
    var indexHint = el('p', 'help settingsMoveHint', 'Hold OK on a category to move it.');
    function categoryRows() { return Array.prototype.filter.call(list.children, function (node) { return node.dataset.category; }); }
    function pickUp(r) {
      if (moving) return putDown();
      moving = r; movingFrom = categoryRows().map(function (node) { return node.dataset.category; });
      r.classList.add('moving'); r.querySelector('.rValue').textContent = '✥';
      indexHint.textContent = '◀ ▶ ▲ ▼ or the pointer move it · OK puts it here · BACK cancels';
      A.setFocus(r);
    }
    function putDown(cancel) {
      if (!moving) return false;
      var r = moving; moving = null;
      if (cancel) movingFrom.forEach(function (id) {
        var node = list.querySelector('[data-category="' + id + '"]');
        if (node) list.insertBefore(node, list.querySelector('.settingsPowerRow'));
      });
      else save({ settingsOrder: categoryRows().map(function (node) { return node.dataset.category; }) });
      r.classList.remove('moving'); r.querySelector('.rValue').textContent = '›';
      indexHint.textContent = 'Hold OK on a category to move it.';
      A.setFocus(r);
      return true;
    }
    // ◀ ▶ one place, ▲ ▼ one line of the grid (the index has two columns)
    function columns() {
      var rows = categoryRows(), top = rows.length ? rows[0].offsetTop : 0;
      return Math.max(1, rows.filter(function (node) { return node.offsetTop === top; }).length);
    }
    function moveBy(step) {
      var rows = categoryRows(), i = rows.indexOf(moving), j = i + step;
      if (i < 0 || j < 0 || j >= rows.length) return;
      list.insertBefore(moving, step > 0 ? rows[j].nextSibling : rows[j]);
      A.setFocus(moving);
      if (moving.scrollIntoView) moving.scrollIntoView({ block: 'nearest' });
    }
    list.addEventListener('mousemove', function (e) {
      if (!moving) return;
      var over = e.target.closest && e.target.closest('[data-category]');
      if (!over || over === moving) return;
      var rows = categoryRows();
      list.insertBefore(moving, rows.indexOf(over) > rows.indexOf(moving) ? over.nextSibling : over);
      A.setFocus(moving);
    });
    function powerPanel() {
      var p = listPanel('Power'), layer;
      p.list.appendChild(row('Restart the TV', '›', function () { A.popLayer(layer); restartTv(); }));
      p.list.appendChild(row('Turn off the TV', '›', function () { A.popLayer(layer); turnOffTv(); }));
      p.box.appendChild(el('p', 'help', 'Turn off closes the open apps first, so nothing is left running in standby.'));
      layer = A.pushLayer({ el: p.box });
    }
    function drawIndex() {
      list.textContent = '';
      order().forEach(function (id) {
        var r = row(labels[id], '›', function () { if (moving) return putDown(); category(id); }, function () { pickUp(r); });
        r.dataset.category = id;
        var icon = el('span', 'settingsIcon'); icon.innerHTML = A.UI[ico[id]] || A.UI.sliders;
        r.insertBefore(icon, r.firstChild); list.appendChild(r);
      });
      // Restart and Turn off (2.5.3) in one entry (2.5.4)
      var power = row('Power', '›', function () { if (moving) return putDown(); powerPanel(); });
      power.classList.add('settingsPowerRow');
      var powerIcon = el('span', 'settingsIcon'); powerIcon.innerHTML = A.UI.screenOff;
      power.insertBefore(powerIcon, power.firstChild);
      list.appendChild(power);
    }
    card.appendChild(indexHint);
    // The settings screen in the chosen design (2.5.5): the root sidebar, or the main list with a page opened over it.
    function openRoot(focusId, focusLabel) {
      if (design() === 'sidebar') return sidebarPage(focusId || order()[0], focusLabel, true);
      drawIndex();
      L = rootLayer = A.pushLayer({ el: box, instant: A.overlay, onKey: function (direction) {
        if (!moving) return false;
        var step = direction === 'left' ? -1 : direction === 'right' ? 1 : direction === 'up' ? -columns() : columns();
        moveBy(step);
        return true;
      }, onBack: function () { return putDown(true); }, onClose: closeSettings });
      if (focusId) {
        var at = list.querySelector('[data-category="' + focusId + '"]');
        if (at) A.setFocus(at);
        category(focusId, focusLabel);
      }
    }
    openRoot();
    A.api('/media/status').then(function (s) {
      tmdb = s.configured ? 'TMDB key found · ' + s.region : 'TMDB key not set';
      if (mediaRow && mediaRow.isConnected) mediaRow.textContent = tmdb;
    }).catch(function () { tmdb = 'Needs the backend'; });
  };

  Object.assign(hooks, {
    wallRotation: wallpaperRotation,
    hideApp: hideApp,
    hiddenApps: hiddenAppsPanel,
    confirmUninstall: function (title, run) { confirmBox('Uninstall “' + title + '” from this TV?', 'Uninstall', run); },
    appUninstalled: function (id) {
      if ((cfg.hiddenLauncherApps || []).indexOf(id) >= 0)
        save({ hiddenLauncherApps: cfg.hiddenLauncherApps.filter(function (app) { return app !== id; }) });
      if (Array.isArray(cfg.ccApps)) cfg.ccApps = cfg.ccApps.filter(function (app) { return app !== id; });
      if (id === cfg.tvAppId) {
        if (cfg.tvLaunchMode === 'app') cfg.tvLaunchMode = 'browser';
        cfg.tvAppId = '';
      }
      if (id === 'com.beb.plxnative' && ['plxnative', 'aurora-play'].indexOf(cfg.tvLaunchMode) >= 0)
        cfg.tvLaunchMode = 'watched';
      A.store('settings', cfg); applyCc();
    },
    profile: profilePanel,
    sleep: sleepPicker,
    pixelCleaning: function () {
      confirmBox('Run Pixel Cleaning now?', 'Run Pixel Cleaning', function () {
        A.api('/pixel-cleaning', { start: true, localKey: window.auroraLocalKey }, 10000).then(function (result) {
          A.paintPixelCleaning(result);
          A.closeCC();
        }).catch(function () { A.toast('The TV did not confirm Pixel Cleaning'); });
      }, 'The picture turns off while cleaning runs.');
    },
    volume: volumePanel,
    recent: recents,
    openRecents: recents,
    aurora: settingsScreen,
    inputMenu: inputMenu,
    restartTv: restartTv,
    dnd: function () { setDnd(!cfg.dnd); },
    ccOpen: function () { paintDnd(); paintAvatars(); },
    visible: (function (prev) { return function () {
      if (prev) prev(); reloadSettings(); fetchRecent().catch(function () {});
    }; })(hooks.visible),
    // your order for the control center (main.js: hold OK > Move)
    ccOrder: function (order) { save({ ccOrder: order }); }
  });
  if (!A.overlay) fetchRecent().catch(function () {});
  hooks.picturePanel = picturePanel;

  /* ------------------------------------------------------------ "hello" greeting */
  var intro = null;
  function endIntro() {
    if (!intro) return false;
    var node = intro; intro = null;
    node.classList.add('done');
    setTimeout(function () { node.remove(); }, 900);
    return true;
  }
  hooks.introKey = endIntro;
  document.addEventListener('mousedown', endIntro);
  function startIntro() {
    var p = A.launchParams();
    if (!cfg.intro || p.fireworks || p.controlCenter) return;
    intro = el('div'); intro.id = 'intro';
    intro.appendChild(el('span', '', 'hello'));
    document.body.appendChild(intro);
    setTimeout(endIntro, 2600);
  }

  /* ------------------------------------------------------------ boot */
  $('timePill').run = function () { A.openCC(); };
  applyTheme(cfg.theme);
  applyCc(); applyProfiles();
  A.renderTabs(cfg.headerHidden); A.renderInputs();
  paintAvatars(); paintDnd(); A.paintClock();
  if (!A.overlay) startIntro();
  function applyRemoteSettings(remote) {
    var updated = false;
    Object.keys(remote || {}).forEach(function (k) {
      if (k in dirty || JSON.stringify(cfg[k]) === JSON.stringify(remote[k])) return;
      cfg[k] = remote[k]; updated = true;
    });
    if (!updated) return;
    A.store('settings', cfg);
    applyTheme(cfg.theme); paintAvatars(); paintDnd(); applyProfiles(); A.paintClock();
    if (S.mode !== 'ccmove') applyCc();
    A.renderTabs(cfg.headerHidden); A.renderInputs();
    if (S.view === 'apps') A.renderAppGrid();
    if (!cfg.intro) endIntro();
  }
  function reloadSettings() {
    var startedAt = revision;
    return settingWrites.then(function () { return A.api('/settings'); }).then(function (remote) {
      if (startedAt === revision) applyRemoteSettings(remote);
      A.cfgLoaded = true;           // the backend's settings are in (main.js openPlex waits for them, 2.5.3)
    }).catch(function () {});
  }
  reloadSettings();
  if (A.mark) A.mark('features');
})();
