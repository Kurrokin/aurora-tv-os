/* Input, focus and navigation for the packaged Watched app. */
(function () {
  'use strict';
  var layers = [], pending = new Set(), state = { focus: null };
  var cfg = {}, readId = 0;
  try { Object.assign(cfg, JSON.parse(localStorage.getItem('aurora.streamingAppearance') || '{}')); } catch (_) {}
  function launchParams() {
    try { return JSON.parse((window.PalmSystem && window.PalmSystem.launchParams) || '{}') || {}; } catch (_) { return {}; }
  }
  function applyAppearance(settings) {
    if (typeof settings.overallTheme === 'string') cfg.overallTheme = settings.overallTheme;
    if (typeof settings.streamingTheme === 'string') cfg.streamingTheme = settings.streamingTheme;
    if (typeof settings.mylookBase === 'string') cfg.mylookBase = settings.mylookBase;
    if (typeof settings.theme === 'string') cfg.theme = settings.theme;
    if (typeof settings.glassTint === 'string') cfg.glassTint = settings.glassTint;
    if (typeof settings.glassTintStrength === 'string') cfg.glassTintStrength = settings.glassTintStrength;
    // The Liquid Glass tint (themes.css): themes.css ignores names it does not know.
    document.body.dataset.glassTint = /^[a-z]{1,12}$/.test(cfg.glassTint || '') ? cfg.glassTint : 'none';
    document.body.dataset.glassStrength = /^[a-z]{1,12}$/.test(cfg.glassTintStrength || '') ? cfg.glassTintStrength : 'medium';
    try { localStorage.setItem('aurora.streamingAppearance', JSON.stringify(cfg)); } catch (_) {}
    if (window.Aurora.hooks.streamingTheme) window.Aurora.hooks.streamingTheme(cfg);
  }
  function refreshAppearance(params) {
    if (params) applyAppearance(params);
    var id = ++readId;
    fetch('http://127.0.0.1:7777/settings', { cache: 'no-store' }).then(function (response) {
      if (response.ok) return response.json();
    }).then(function (settings) {
      if (settings && id === readId) applyAppearance(settings);
    }).catch(function () {});
  }
  function top() { return layers[layers.length - 1]; }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(cls, text, run) {
    var node = el('button', cls + ' f', text);
    node.type = 'button'; node.onclick = run;
    return node;
  }
  function setFocus(node) {
    if (!node || (state.focus === node && document.activeElement === node)) return;
    if (state.focus) state.focus.classList.remove('focus');
    state.focus = node; node.classList.add('focus');
    var layer = top();
    if (layer && layer.onFocus && layer.el.contains(node)) {
      node.focus({ preventScroll: true });
      layer.onFocus(node);
      return;
    }
    node.focus();
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function pushLayer(layer) {
    layer.prev = state.focus;
    if (top() && !layer.keepBelow) top().el.hidden = true;
    layers.push(layer);
    document.getElementById('layers').appendChild(layer.el);
    setFocus((layer.first && layer.el.querySelector(layer.first)) || layer.el.querySelector('.f'));
    return layer;
  }
  function popLayer(layer) {
    if (top() !== layer) return;
    layers.pop();
    if (layer.onClose) layer.onClose();
    layer.el.remove();
    if (!top()) { window.close(); return; }
    top().el.hidden = false;
    setFocus(layer.prev && layer.prev.isConnected ? layer.prev : top().el.querySelector('.f'));
  }
  function askText(title, value, done, max) {
    var box = el('div', 'backdrop'), form = el('form', 'dialog');
    var input = el('input', 'field f'); input.type = 'text'; input.maxLength = max; input.value = value;
    input.setAttribute('aria-label', title);
    form.appendChild(el('h2', '', title)); form.appendChild(input);
    var actions = el('div', 'buttons');
    var submit = el('button', 'btn f', 'Search'); submit.type = 'submit';
    actions.appendChild(submit); actions.appendChild(button('btn', 'Cancel', function () { popLayer(layer); }));
    form.appendChild(actions); box.appendChild(form);
    var layer = pushLayer({ el: box });
    form.onsubmit = function (e) {
      e.preventDefault();
      var query = input.value.trim(); if (query) { popLayer(layer); done(query); }
    };
  }
  function watchedRequest(action, params) {
    return new Promise(function (resolve, reject) {
      var bridge = new PalmServiceBridge();
      pending.add(bridge);
      var timer = setTimeout(function () { pending.delete(bridge); bridge.cancel(); reject(new Error('Watched timed out')); }, 25000);
      bridge.onservicecallback = function (raw) {
        clearTimeout(timer); pending.delete(bridge);
        try {
          var r = JSON.parse(raw);
          if (!r.returnValue || r.status !== 200) {
            var err = new Error('Watched request failed'); err.status = r.status; throw err;
          }
          resolve(r.data);
        } catch (error) { reject(error); }
      };
      bridge.call('luna://com.aurora.watched.service/request', JSON.stringify({ action: action, params: params || {} }));
    });
  }
  var holding = null;
  document.addEventListener('keyup', function (e) {
    if (e.keyCode !== 13 || !holding) return;
    var press = holding; holding = null;
    clearTimeout(press.timer);
    if (state.focus === press.node && press.node.isConnected) {
      if (press.node.run) press.node.run(); else press.node.click();
    }
  });
  document.addEventListener('focusin', function (e) {
    if (state.focus !== e.target && e.target.matches('.f')) setFocus(e.target);
  });
  document.addEventListener('keydown', function (e) {
    var layer = top(); if (!layer) return;
    if (layer.onMedia && layer.onMedia(e.keyCode, e)) { e.preventDefault(); return; }
    if (e.keyCode === 461 || e.keyCode === 27 || (e.keyCode === 8 && !layer.onChar && e.target.tagName !== 'INPUT')) {
      e.preventDefault();
      if (!(layer.onBack && layer.onBack())) popLayer(layer);
      return;
    }
    // A page with its own keyboard (Search) takes typed letters and Backspace.
    if (layer.onChar && e.target.tagName !== 'INPUT' && (e.keyCode === 8 || (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey))) {
      e.preventDefault();
      layer.onChar(e.keyCode === 8 ? '\b' : e.key);
      return;
    }
    if (e.keyCode === 13) {
      var focused = state.focus;
      if (focused && layer.el.contains(focused) && (focused.run || focused.tagName === 'BUTTON')) {
        e.preventDefault();
        if (e.repeat) return;
        // A card with a hold action (the TV submenu's watchlist) acts on release, or after a long press.
        if (focused.hold) {
          var press = holding = { node: focused, timer: setTimeout(function () {
            if (holding !== press) return;
            holding = null;
            if (state.focus === press.node && press.node.isConnected) press.node.hold(press.node);
          }, 550) };
          return;
        }
        if (focused.run) focused.run();
        else focused.click();
        return;
      }
    }
    var dir = {37:'left',38:'up',39:'right',40:'down'}[e.keyCode];
    if (!dir) return;
    if (layer.onKey && layer.onKey(dir)) { e.preventDefault(); return; }
    if (e.target.tagName === 'INPUT' && (dir === 'left' || dir === 'right')) return;
    e.preventDefault();
    var current = state.focus;
    if (!current || !layer.el.contains(current)) return setFocus(layer.el.querySelector('.f'));
    var a = current.getBoundingClientRect(), best, score = Infinity;
    var horizontal = dir === 'left' || dir === 'right', sign = dir === 'left' || dir === 'up' ? -1 : 1;
    Array.prototype.forEach.call(layer.el.querySelectorAll('.f'), function (node) {
      var b = node.getBoundingClientRect();
      var dx = (b.left+b.right-a.left-a.right)/2, dy = (b.top+b.bottom-a.top-a.bottom)/2;
      var step = (horizontal ? dx : dy) * sign, offset = Math.abs(horizontal ? dy : dx);
      if (step <= 1 || !b.width || !b.height) return;
      var distance = step + offset * 4;
      if (distance < score) { best = node; score = distance; }
    });
    setFocus(best);
  });
  // A title in Watched's own player, in the TV's web browser (the player's fallback, app/watched-player.js).
  function openSite(url) {
    if (!/^https:\/\/watched\.cx\/(?:tv|movie)\/\d+(?:\?s=\d+&e=\d+)?$/.test(url || '') || !window.PalmServiceBridge) return;
    var bridge = new PalmServiceBridge();
    bridge.onservicecallback = function () {};
    bridge.call('luna://com.webos.applicationManager/launch',
      JSON.stringify({ id: 'com.webos.app.browser', params: { target: url } }));
  }
  window.Aurora = { S: state, cfg: cfg, hooks: {}, el: el, button: button, pushLayer: pushLayer, popLayer: popLayer,
    topLayer: top, setFocus: setFocus, askText: askText, watchedRequest: watchedRequest, openSite: openSite };
  refreshAppearance(launchParams());
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshAppearance(); });
  document.addEventListener('webOSRelaunch', function (event) {
    var params = event.detail;
    refreshAppearance(params && Object.keys(params).length ? params : launchParams());
    if (window.PalmSystem && window.PalmSystem.activate) window.PalmSystem.activate();
  });
})();
