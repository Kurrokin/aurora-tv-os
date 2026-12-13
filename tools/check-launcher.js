#!/usr/bin/env node
/* Run from a staged source tree on the TV with Aurora already in the background.
   node tools/check-launcher.js [--installed | --compare] [--overlay] [--cold] [--legacy] [--runs=5]
   Times script execution + initial layout inside WebAppMgr, excluding file I/O and presentation.
   No app launch, key injection, screenshots, persistent storage or backend writes. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { json, connect } = require('./cdp');

async function check(files, data, options) {
  if (!document.hidden) throw Error('Aurora must be in the background');
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-5000px;top:0;width:1920px;height:1080px;visibility:hidden;pointer-events:none;border:0';
  document.body.appendChild(frame);
  try {
    const w = frame.contentWindow, d = w.document, errors = [], calls = [], assets = [];
    const assert = (condition, label) => { if (!condition) throw Error(label); };
    const html = files['index.html'], tags = [...html.matchAll(/<script src="([^"]+)"[^>]*>/g)];
    d.open();
    d.write(html.replace(/<script [^>]*><\/script>|<link [^>]*>/g, ''));
    d.close();
    const append = d.head.appendChild.bind(d.head);
    function style(name) {
      const node = d.createElement('style'); node.textContent = files[name]; append(node);
    }
    style('style.css'); style('themes.css');
    const storage = new Map();
    if (!options.cold) {
      for (const key of ['settings', 'apps', 'dock', 'inputs', 'recent']) storage.set('aurora.' + key, JSON.stringify(data[key]));
    }
    Object.defineProperty(w, 'localStorage', { value: {
      getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value)
    } });
    Object.defineProperty(w, 'PalmSystem', { value: {
      identifier: options.overlay ? 'com.aurora.cc' : 'com.aurora.launcher', launchParams: '{}'
    } });
    Object.defineProperty(w, 'PalmServiceBridge', { value: undefined });
    w.close = () => {};
    if (!options.legacy) w.auroraVersion = data.version;
    // Drive only the frame's animation callbacks. The real window stays hidden throughout.
    const frames = new Map();
    let frameId = 0;
    w.requestAnimationFrame = fn => { frames.set(++frameId, fn); return frameId; };
    w.cancelAnimationFrame = id => frames.delete(id);
    const advance = () => {
      const callbacks = [...frames.values()]; frames.clear();
      callbacks.forEach(fn => fn(performance.now()));
    };
    w.addEventListener('error', e => errors.push(e.message));
    w.addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
    w.fetch = async (url, init = {}) => {
      const route = new URL(url).pathname;
      calls.push(route);
      if (init.method === 'POST' || !(route in data.routes)) throw Error('No test route ' + route);
      return { ok: true, json: async () => data.routes[route] };
    };
    function run(name) { w.eval(files[name] + '\n//# sourceURL=check-' + name); }
    d.head.appendChild = node => {
      if (!['LINK', 'SCRIPT'].includes(node.tagName)) return append(node);
      const name = (node.getAttribute('src') || node.getAttribute('href')).split('/').pop();
      assets.push(name);
      if (!files[name]) { node.onerror(); return node; }
      if (node.tagName === 'SCRIPT') run(name); else style(name);
      node.onload();
      return node;
    };
    const started = performance.now();
    for (const [, name] of tags) {
      if (name === 'app-local.js' || (options.overlay && name === 'media.js')) continue;
      run(name);
    }
    const A = w.Aurora, S = A.S, dock = d.getElementById('dock'), drawer = d.getElementById('cc');
    // Exercise the production action without opening an overlay window or sending a key.
    if (options.overlay) A.openCC();
    void d.body.offsetWidth;
    const ready = performance.now() - started;
    const flush = async () => { for (let i = 0; i < 32; i++) await Promise.resolve(); };
    await flush();
    assert(!errors.length, errors.join(', '));
    if (!options.overlay && !options.installed) {
      assert(dock.querySelectorAll('.tile').length === data.dock.filter(id => S.apps[id]).length, 'dock count');
      assert(S.focus && S.focus.isConnected, 'Home focus');
      assert(!d.getElementById('pcTab').hasAttribute('aria-disabled'), 'PC disabled');
      assert(!assets.length, 'optional scripts loaded during Home boot');
    }
    const bootCalls = calls.slice();
    // On Home the first paint leaves the hidden drawer ready during idle time.
    if (!options.overlay && A.hooks.prepareCC) { A.hooks.prepareCC(); void drawer.offsetHeight; }
    const openAt = performance.now();
    if (!S.cc) A.openCC();
    void drawer.offsetHeight;
    const open = performance.now() - openAt;
    assert(S.cc && drawer.contains(S.focus), 'Quick Settings focus');
    const count = drawer.querySelectorAll('.ccRound .f').length;
    assert(count > 0, 'no shortcuts');
    if (options.detail) {
      assert(bootCalls.filter(p => p === '/settings').length === 1, 'settings fetched twice');
      if (!options.overlay) {
        if (options.legacy) {
          assert(bootCalls.includes('/dock') && bootCalls.includes('/recent') && bootCalls.includes('/config'), 'legacy fallback');
        } else {
          assert(bootCalls.length === 3 && bootCalls.includes('/apps') && bootCalls.includes('/inputs'), 'extra boot request');
        }
      }
      const current = S.focus;
      A.closeCC(true);
      A.openCC();
      assert(S.focus === current && S.cc, 'reopen changed focus');
      A.closeCC(true);
      // Exercise rapid reversals and the completion path for a visible drawer, entirely offscreen.
      Object.defineProperty(d, 'hidden', { configurable: true, value: false });
      const end = () => drawer.dispatchEvent(new w.TransitionEvent('transitionend', { propertyName: 'transform' }));
      A.openCC(); advance();
      assert(!drawer.classList.contains('hidden'), 'drawer did not reveal');
      A.closeCC(true); A.openCC(); advance();
      await flush(); end(); await flush();
      assert(S.cc && drawer.contains(S.focus) && S.pic.backlight === 54, 'interrupted open');
      assert([...drawer.querySelectorAll('.f')].every(n => !n.offsetWidth || n.offsetParent === drawer), 'unexpected focus geometry');
      A.closeCC(true); end(); await flush();
      assert(!S.cc && drawer.classList.contains('hidden'), 'drawer did not close');
      delete d.hidden;
      if (!options.overlay) {
        const original = S.focus;
        A.showView('apps');
        const first = d.querySelector('#appGrid .tile');
        assert(first && !d.querySelector('#appGrid [data-app="cx.watched.webos"]'), 'app visibility');
        A.showView('home');
        A.showView('apps');
        assert(first === d.querySelector('#appGrid .tile'), 'Apps rebuilt without changes');
        A.showView('home');
        assert(S.focus === original, 'Home focus was lost');
        const cancelled = A.hooks.aurora();
        A.openCC(); await cancelled; await flush();
        assert(!S.layers.length && S.cc, 'late settings took focus');
        A.closeCC(true);
        await A.hooks.aurora(); await flush();
        assert(A.topLayer()?.el.classList.contains('settings'), 'settings missing');
        A.closeLayers();
        for (const design of ['split', 'tiles', 'classic', 'sidebar']) {
          A.cfg.settingsDesign = design;
          A.hooks.aurora();
          const root = A.topLayer();
          const categories = [...root.el.querySelectorAll('[data-category]')];
          assert(categories.length >= 10, 'missing settings categories in ' + design);
          for (const cat of categories) {
            cat.run(); await flush();
            if (cat.dataset.category === 'system') {
              const label = [...A.topLayer().el.querySelectorAll('.rLabel')].find(n => n.textContent === 'Aurora version');
              const row = label && label.closest('.row');
              assert(row && row.querySelector('.rValue').textContent === data.version, 'wrong version in ' + design);
              row.run(); await flush();
              assert(d.getElementById('toast').textContent === 'Aurora ' + data.version, 'wrong version popup in ' + design);
            }
            if (A.topLayer() !== root) A.popLayer();
          }
          A.closeLayers();
        }
        A.showView('walls'); await flush();
        const wallpaper = d.querySelector('#wallGrid .wall.in');
        A.showView('home'); A.showView('walls'); await flush();
        assert(wallpaper && d.querySelector('#wallGrid .wall.in') === wallpaper, 'wallpaper rebuilt');
        A.hooks.wallRotation(); await flush();
        assert(A.topLayer()?.el.querySelector('.row'), 'wallpaper rotation'); A.closeLayers(); A.showView('home');
        A.hooks.inputMenu(); await flush();
        assert(A.topLayer().inputPicker, 'inputs'); A.closeLayers();
        A.hooks.picturePanel(); await flush();
        assert(A.topLayer().el.querySelector('.row'), 'picture panel'); A.closeLayers();
        A.hooks.openRecents(data.recent); await flush();
        assert(A.topLayer().el.classList.contains('recents'), 'recent apps'); A.closeLayers();
        await A.hooks.privacy(); await flush();
        assert(A.topLayer()?.el.querySelectorAll('.row').length >= 8, 'privacy controls'); A.closeLayers();
        await A.hooks.search(); await flush();
        assert(A.topLayer()?.el.querySelector('.key'), 'search keyboard'); A.closeLayers();
        await Promise.all([A.loadAsset('pc-catalog.js'), A.loadAsset('pc-appearance.css'), A.loadAsset('pc-catalog.js')]);
        assert(assets.filter(n => n === 'pc-catalog.js').length === 1, 'duplicate asset');
        A.showView('plex', true);
        const warming = A.pcCatalog.warm();
        A.pcCatalog.open(); await warming; await flush();
        assert(calls.filter(p => p === '/plex/status').length === 1 && calls.filter(p => p === '/plex/sections').length === 1,
          'duplicate library reads');
        assert(d.querySelector('.pcLibraries') && d.querySelector('.poster'), 'PC catalog');
        A.showView('home');
        A.hooks.aurora(); await flush();
        const below = A.topLayer(), before = S.focus;
        A.openCC();
        assert(!A.topLayer() && drawer.contains(S.focus), 'drawer did not take focus from settings');
        A.closeCC(true);
        assert(A.topLayer() === below && S.focus === before, 'drawer lost the underlying screen');
        A.closeLayers();
      }
    }
    assert(!errors.length, errors.join(', '));
    return { ready: Math.round(ready), open: Math.round(open), count, bootCalls, assets };
  } finally { frame.remove(); }
}

async function main() {
  const compare = process.argv.includes('--compare'), overlay = process.argv.includes('--overlay');
  const sources = compare ? [true, false] : [process.argv.includes('--installed')];
  const cold = process.argv.includes('--cold'), legacy = process.argv.includes('--legacy');
  const runs = Math.max(1, Math.min(15, Number((process.argv.find(a => a.startsWith('--runs=')) || '=1').split('=')[1]) || 1));
  const scripts = new Map();
  for (const installed of sources) {
    const dir = installed ? '/media/developer/apps/usr/palm/applications/com.aurora.' + (overlay ? 'cc' : 'launcher') : path.join(__dirname, '../app');
    const files = {};
    for (const name of ['index.html', 'style.css', 'themes.css', 'fireworks.js', 'main.js', 'features.js', 'media.js',
      'settings-ui.js', 'settings-ui.css', 'pc-catalog.js', 'pc-appearance.css', 'privacy-ui.js']) {
      const src = path.join(dir, name === 'index.html' && overlay && installed ? 'overlay.html' : name);
      if (fs.existsSync(src)) files[name] = fs.readFileSync(src, 'utf8');
    }
    scripts.set(installed, files);
  }
  const page = (await json('/json/list')).find(p => p.type === 'page' && p.url.endsWith('/com.aurora.launcher/index.html'));
  if (!page) throw Error('No background launcher page');
  const get = async route => (await fetch('http://127.0.0.1:7777' + route)).json();
  const [settings, { apps }, { dock }, inputs, { recent }] = await Promise.all(['/settings', '/apps', '/dock', '/inputs', '/recent'].map(get));
  const version = JSON.parse(fs.readFileSync(path.join(__dirname, '../app/appinfo.json'), 'utf8')).version;
  const data = { settings, apps, dock, inputs, recent, version, routes: {
    '/update': { current: version, latest: '1.0.0' },
    '/settings': legacy || overlay ? settings : { settings, recent, mediaStatus: { configured: false }, wallpaper: { id: '', pending: false } },
    '/config': {}, '/apps': legacy ? { apps } : { apps, dock }, '/dock': { dock }, '/recent': { recent }, '/inputs': inputs,
    '/picture': { pictureMode: 'standard', backlight: 54 }, '/status': { wired: true },
    '/wallpapers': { rotation: { enabled: false, minutes: 5, category: 'all' },
      list: [{ id: '20261212', title: 'Test', thumb: 'data:,' }], current: '20261212' },
    '/wallpaper': { id: '', pending: false }, '/media/status': { configured: false }, '/media/trending': { items: [] },
    '/privacy': {}, '/pixel-cleaning': {}, '/connection-features': {}, '/remote': { buttons: [] },
    '/plex/status': { linked: true }, '/plex/sections': { sections: [{ key: 'a', title: 'Library' }] },
    '/plex/items': { items: [{ key: '1', title: 'One' }] }
  } };
  const cdp = await connect(page.webSocketDebuggerUrl);
  try {
    const samples = new Map(sources.map(installed => [installed, []]));
    for (let i = 0; i < runs; i++) {
      // Reverse each pair to avoid giving either version the whole of a busy spell on the TV.
      for (const installed of (i % 2 ? sources.slice().reverse() : sources)) {
        const options = { installed, overlay, cold, legacy, detail: !compare && !installed && i === 0 };
        const fixture = installed ? { ...data, routes: { ...data.routes, '/apps': { apps }, '/settings': settings } } : data;
        const expression = '(' + check.toString() + ')(' + [scripts.get(installed), fixture, options].map(x => JSON.stringify(x)).join(',') + ')';
        const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        samples.get(installed).push(result.result.value);
      }
    }
    for (const [installed, results] of samples) {
      const readyMs = results.map(r => r.ready), openMs = results.map(r => r.open);
      const median = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
      console.log(JSON.stringify({ installed, overlay, cold, legacy, readyMs, openMs,
        medianReady: median(readyMs), medianOpen: median(openMs), first: results[0] }));
    }
  } finally { cdp.close(); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
