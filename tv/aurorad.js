#!/usr/bin/env node
/*
 * aurorad - root helper daemon for the Aurora launcher (LG webOS, rooted via Homebrew Channel)
 *
 *  - HTTP API on 127.0.0.1:7777 for the launcher (apps, icons, dock order, Bing wallpaper, launch)
 *  - /cmd/<name> actions used by remote buttons (lginputhook "Execute" -> tvctl.sh)
 *  - Idle watcher: starts the fireworks screensaver after N seconds without remote input
 *  - Screen-off latch: keeps the panel off (even if an app like YouTube wakes it) until you press a key
 *
 * Runs as root from /var/lib/webosbrew/init.d/aurora. No npm dependencies.
 */
'use strict';
// Each /dev/input reader blocks one libuv worker thread forever; give file I/O and DNS room to run.
process.env.UV_THREADPOOL_SIZE = process.env.UV_THREADPOOL_SIZE || '48';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const mediaIdle = require('./idle');

const BASE = process.env.AURORA_BASE || '/media/developer/aurora';
const CFG_FILE = path.join(BASE, 'config.json');
const DOCK_FILE = path.join(BASE, 'dock.json');
const WP_DIR = path.join(BASE, 'wallpaper');

const DEFAULTS = {
  port: 7777,
  idleSeconds: 15,
  screensaver: 'aurora',               // 'aurora' = Aurora fireworks (closes on any key), 'native' = LG app
  nativeScreensaverId: 'com.webos.app.screensaver',
  launcherId: 'com.aurora.launcher',
  launchLauncherOnBoot: false,
  homeTakeover: true,                  // Aurora takes LG Home's place (tv/home.js); false gives LG Home back at the next start
  recentsHoldMs: 450,                  // hold BACK this long, in any app, to open the recent apps (a normal press is ~150 ms)
  lgScreensaver: false,                // LG's own clock screensaver: off (Aurora's fireworks instead); true gives it back
  brightnessStep: 5,
  toasts: true,
  brightnessToasts: false,
  bingMarket: 'en-US',
  weather: { city: 'Tel Aviv', lat: 32.0853, lon: 34.7818 },
  tmdbRegion: 'IL',                    // country used for "where to watch"
  // Apps in which the screensaver never starts (besides "media is playing")
  idleIgnoreApps: [],
  // Not shown in Aurora's app lists. LG's "Sports" settings tile cannot be removed with LG's block list (it has a fixed tile)
  hiddenApps: ['com.webos.app.sportsteamsettings']
};

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJSON(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}
const cfg = Object.assign({}, DEFAULTS, readJSON(CFG_FILE, {}));
const independentHome = fs.existsSync(path.join(BASE, 'home-independent'));
if (independentHome) cfg.launcherId = 'com.aurora.launcher';
else if (fs.existsSync(path.join(BASE, 'home-standalone'))) cfg.launcherId = 'com.webos.app.home';
cfg.weather = Object.assign({}, DEFAULTS.weather, cfg.weather || {});

function log() {
  const args = Array.prototype.slice.call(arguments);
  console.log(new Date().toISOString(), '[aurorad]', args.join(' '));
}

/* ------------------------------------------------------------------ luna */
function luna(uri, params, timeoutMs) {
  return new Promise(function (resolve) {
    cp.execFile('luna-send', ['-n', '1', '-w', String(timeoutMs || 5000), uri, JSON.stringify(params || {})],
      { timeout: (timeoutMs || 5000) + 2000, maxBuffer: 8 * 1024 * 1024 },
      function (err, stdout) {
        const out = String(stdout || '');
        const i = out.search(/[\[{]/);
        if (i < 0) return resolve({ returnValue: false, errorText: err ? String(err.message) : 'no output' });
        try { resolve(JSON.parse(out.slice(i))); }
        catch (e) { resolve({ returnValue: false, errorText: 'bad json' }); }
      });
  });
}

function toast(msg, important) {
  if (!cfg.toasts || (!important && settings.dnd)) return;
  luna('luna://com.webos.notification/createToast',
    { sourceId: 'com.webos.service.secondscreen.gateway', message: msg, noaction: true }, 2000);
}

/* ------------------------------------------------------------ launcher settings (theme, profiles, DND...) */
const SETTINGS_FILE = path.join(BASE, 'settings.json');
const SETTING_TYPES = { theme: 'string', intro: 'boolean', notifications: 'boolean', dnd: 'boolean', profiles: 'object', activeProfile: 'string',
  fwSpeed: 'string', ccOrder: 'object', weather: 'object', idleSeconds: 'number', ccShown: 'object', ccApps: 'object', profilesOff: 'boolean',
  plexLibs: 'object', tvLaunchMode: 'string', tvAppId: 'string', plexPlayer: 'string', pcTheme: 'string',
  headerHidden: 'object', ccGridShown: 'object', hiddenLauncherApps: 'object', settingsOrder: 'object',
  overallTheme: 'string', inputPickerTheme: 'string', inputPickerSize: 'string' };
const PC_THEMES = ['aurora', 'classic', 'native', 'cinema', 'fusion', 'showcase'];
const OPTIONAL_TABS = ['plex', 'tv', 'apps', 'walls'];
const LARGE_SHORTCUTS = ['pictureCycle', 'wifi', 'bluetooth', 'sleep', 'dashboard', 'wallpaperCycle'];
const SETTINGS_CATEGORIES = ['appearance', 'home', 'quick', 'inputs', 'streaming', 'pc', 'apps', 'screensaver', 'profiles', 'privacy', 'system'];
// Screensaver start time: the launcher's setting (seconds, 0 = never) wins over config.json
function idleSecs() {
  const s = settings.idleSeconds;
  return typeof s === 'number' && s >= 0 && s <= 7200 ? s : cfg.idleSeconds;
}
const settings = readJSON(SETTINGS_FILE, {});
function saveSettings(change) {
  Object.keys(SETTING_TYPES).forEach(function (k) {
    if (typeof change[k] === SETTING_TYPES[k] && change[k] !== null) settings[k] = change[k];
  });
  if (!['app', 'browser', 'watched', 'plxnative'].includes(settings.tvLaunchMode)) delete settings.tvLaunchMode;
  if (settings.tvAppId && !/^[\w.-]{1,180}$/.test(settings.tvAppId)) delete settings.tvAppId;
  if (settings.plexPlayer !== 'aurora' && settings.plexPlayer !== 'plxnative') delete settings.plexPlayer;
  if (!PC_THEMES.includes(settings.pcTheme)) delete settings.pcTheme;
  if (!['aurora', 'glass'].includes(settings.overallTheme)) delete settings.overallTheme;
  if (!['overall', 'regular', 'aurora', 'glass'].includes(settings.inputPickerTheme)) delete settings.inputPickerTheme;
  if (!['small', 'medium', 'large'].includes(settings.inputPickerSize)) delete settings.inputPickerSize;
  if (Array.isArray(settings.settingsOrder))
    settings.settingsOrder = [...new Set(settings.settingsOrder.filter(id => SETTINGS_CATEGORIES.includes(id)))];
  else delete settings.settingsOrder;
  if (Array.isArray(settings.hiddenLauncherApps))
    settings.hiddenLauncherApps = [...new Set(settings.hiddenLauncherApps.filter(id => typeof id === 'string' && /^[\w.-]{1,180}$/.test(id)))];
  else delete settings.hiddenLauncherApps;
  [['headerHidden', OPTIONAL_TABS], ['ccGridShown', LARGE_SHORTCUTS]].forEach(function ([key, allowed]) {
    if (Array.isArray(settings[key])) settings[key] = allowed.filter(value => settings[key].includes(value));
    else delete settings[key];
  });
  if (settings.weather && !validWeather(settings.weather)) delete settings.weather;
  writeJSON(SETTINGS_FILE, settings);
  return settings;
}
// A weather place from the launcher: {city, lat, lon}
function validWeather(w) {
  return w && typeof w.city === 'string' && w.city.length <= 80 && isFinite(w.lat) && isFinite(w.lon) &&
    Math.abs(w.lat) <= 90 && Math.abs(w.lon) <= 180 ? { city: w.city, lat: +w.lat, lon: +w.lon } : null;
}

/* ------------------------------------------------------------ volume, Wi-Fi list */
async function getVolume() {
  let r = await luna('luna://com.webos.audio/getVolume', {}, 3000);
  if (!r.returnValue) r = await luna('luna://com.webos.service.audio/master/getVolume', {}, 3000);
  const v = r.volumeStatus || r;
  return { volume: typeof v.volume === 'number' ? v.volume : null };
}
async function setVolume(v) {
  v = Math.max(0, Math.min(100, Math.round(v)));
  const r = await luna('luna://com.webos.audio/setVolume', { volume: v }, 3000);
  if (!r.returnValue) await luna('luna://com.webos.service.audio/master/setVolume', { volume: v }, 3000);
  return getVolume();
}
async function listNetworks() {
  const r = await luna('luna://com.webos.service.wifi/findnetworks', {}, 8000);
  const seen = {};
  return (r.foundNetworks || []).map(function (n) { return n.networkInfo || {}; })
    .filter(function (n) { if (!n.ssid || seen[n.ssid]) return false; seen[n.ssid] = 1; return true; })
    .map(function (n) { return { ssid: n.ssid, bars: n.signalBars || 0, secure: !!(n.availableSecurityTypes || []).filter(function (t) { return t !== 'none'; }).length }; })
    .slice(0, 6);
}

/* ------------------------------------------------------------ picture */
let brightCache = null, brightAt = 0, brightBeforeZero = null;
let brightQueue = Promise.resolve();

async function getBacklight() {
  if (brightCache !== null && Date.now() - brightAt < 10000) return brightCache;
  const r = await luna('luna://com.webos.settingsservice/getSystemSettings',
    { category: 'picture', keys: ['backlight'] });
  const v = r && r.settings ? parseInt(r.settings.backlight, 10) : NaN;
  brightCache = isNaN(v) ? 50 : v;
  brightAt = Date.now();
  return brightCache;
}
async function setBacklight(v) {
  v = Math.max(0, Math.min(100, Math.round(v)));
  const r = await luna('luna://com.webos.settingsservice/setSystemSettings',
    { category: 'picture', settings: { backlight: v } });
  brightCache = v; brightAt = Date.now();
  if (cfg.brightnessToasts) toast('Brightness ' + v);
  return Object.assign({ backlight: v }, r);
}
function queueBright(fn) {
  brightQueue = brightQueue.then(fn, fn);
  return brightQueue;
}

const STATE_FILE = path.join(BASE, 'state.json');
const state = readJSON(STATE_FILE, {});
function saveState() { try { writeJSON(STATE_FILE, state); } catch (e) {} }

let soundbarQueue = Promise.resolve();
function toggleSoundbar() {
  soundbarQueue = soundbarQueue.then(sendSoundbarPower, sendSoundbarPower);
  return soundbarQueue;
}
async function sendSoundbarPower() {
  const service = 'luna://com.webos.service.irdbmanager/';
  const devices = await luna(service + 'getDevices', {}, 3000);
  const soundbar = devices.returnValue && Array.isArray(devices.deviceList) && devices.deviceList.some(function (device) {
    return device.deviceType === 'audio' && device.connectedInput === 'OPTICAL' && device.hasPowerKey === true;
  });
  if (!soundbar) return { returnValue: false, errorText: 'Set up the optical soundbar in LG Universal Control' };
  const result = await luna(service + 'sendIrCommand', { deviceType: 'audio', buttonState: 'single', keyCode: 'IR_KEY_POWER' }, 3000);
  log('soundbar power', result.returnValue ? 'accepted' : result.errorText || 'failed');
  return result;
}

/* Picture modes have one name per kind of picture: SDR "eco" / "cinema" / "normal" (Standard), HDR "hdrEco" / "hdrCinema"
 * / "hdrStandard", Dolby Vision "dolbyHdrCinema"... (Dolby Vision has no Eco). The launcher and the buttons speak in base
 * names (eco, cinema, standard...); these turn them into the name for the picture on screen now. */
function rangePrefix(dim) {
  const d = String((dim && dim.dynamicRange) || '').toLowerCase();
  if (d.indexOf('dolby') === 0) return 'dolbyHdr';
  if (d.indexOf('hdr') === 0 || d.indexOf('hlg') === 0) return 'hdr';
  return '';
}
function baseMode(raw) {
  raw = String(raw || '');
  let b = raw.replace(/^dolbyHdr|^hdr/, '');
  if (b !== raw) b = b.charAt(0).toLowerCase() + b.slice(1);
  return b === 'normal' ? 'standard' : b;
}
function rawMode(base, prefix) {
  if (!prefix) return base === 'standard' ? 'normal' : base;
  return prefix + base.charAt(0).toUpperCase() + base.slice(1);
}
function pictureModeRange(raw) {
  return /^dolbyHdr/.test(raw) ? 'dolbyHdr' : /^hdr/.test(raw) ? 'hdr' : '';
}
const pictureModesByRange = new Map();
async function knownModes(prefix) {
  const cached = pictureModesByRange.get(prefix);
  if (cached && Date.now() - cached.at < 15000) return cached.names;
  const r = await luna('luna://com.webos.settingsservice/getSystemSettingDesc', { category: 'picture', keys: ['pictureMode'] });
  const v = r && r.results && r.results[0] && r.results[0].values;
  const list = (v && (v.arrayExt || v.array)) || [];
  const names = list.map(function (x) { return typeof x === 'string' ? x : x && x.active !== false && x.value; }).filter(Boolean);
  if (names.length) pictureModesByRange.set(prefix, { names: names, at: Date.now() });
  return names;
}
async function getGameOptimizer() {
  // LG reports the current gameInput dimension on the quick-game setting.
  const r = await luna('luna://com.webos.settingsservice/getSystemSettings',
    { category: 'other', keys: ['gameMode', 'enableQuickGame'] });
  const mode = r.settings && r.settings.gameMode;
  const input = r.dimension && r.dimension.gameInput;
  const value = mode && typeof mode === 'object' ? mode[input] : mode;
  return { mode: mode, input: input, value: value };
}
async function getPicture() {
  const [pic, optimizer] = await Promise.all([getPicturePreset(), getGameOptimizer()]);
  return Object.assign(pic, { gameOptimizerActive: optimizer.value === 'on' });
}
async function getPicturePreset() {
  const r = await luna('luna://com.webos.settingsservice/getSystemSettings',
    { category: 'picture', keys: ['backlight', 'pictureMode'] });
  const s = (r && r.settings) || {};
  const raw = s.pictureMode || '';
  const prefix = raw ? pictureModeRange(raw) : rangePrefix(r && r.dimension);
  const known = await knownModes(prefix);
  const accepted = known.filter(mode => pictureModeRange(mode) === prefix).map(baseMode);
  const preferred = ['standard', 'eco', 'cinema', 'filmMaker', 'game', 'sports', 'vivid'];
  const modes = accepted.length ? preferred.filter(mode => accepted.includes(mode)).concat(accepted.filter(mode => !preferred.includes(mode))) :
    preferred.filter(mode => prefix !== 'dolbyHdr' || !['eco', 'sports'].includes(mode));
  const current = baseMode(raw);
  if (current && modes.indexOf(current) < 0) modes.push(current);
  return { backlight: parseInt(s.backlight, 10), pictureMode: current, raw: raw,
    range: prefix === 'dolbyHdr' ? 'dolby' : prefix || 'sdr', modes: modes };
}
// `mode` is a base name (eco, cinema...); returns {returnValue:false} without changing anything if this picture lacks it
async function setPictureMode(mode, quiet) {
  const pic = await getPicturePreset();
  const prefix = pic.range === 'dolby' ? 'dolbyHdr' : pic.range === 'hdr' ? 'hdr' : '';
  const known = await knownModes(prefix);
  const raw = known.find(value => pictureModeRange(value) === prefix && baseMode(value) === baseMode(mode)) || rawMode(baseMode(mode), prefix);
  if (known.length && known.indexOf(raw) < 0) {
    log('picture mode', mode, 'is not available for', pic.range, 'pictures');
    if (!quiet) toast('No ' + mode + ' mode for this picture', true);
    return { returnValue: false, errorText: 'not available' };
  }
  const r = await luna('luna://com.webos.settingsservice/setSystemSettings',
    { category: 'picture', settings: { pictureMode: raw } });
  brightCache = null; // backlight changes with the mode
  log('picture mode', pic.raw, '->', raw, r.returnValue === false ? 'refused: ' + r.errorText : '');
  if (!quiet) toast('Picture mode: ' + mode.charAt(0).toUpperCase() + mode.slice(1));
  return r;
}
// Eco button (LG Channels): Eco, and pressed again, Cinema. Remote shortcuts never show a pop-up (the user asked for none).
function toggleEco() {
  return getPicturePreset().then(function (pic) { return setPictureMode(pic.pictureMode === 'eco' ? 'cinema' : 'eco', true); });
}
// Both shortcuts use the same queue so fast presses read the result of the preceding change.
let gameQueue = Promise.resolve();
function toggleGame() {
  gameQueue = gameQueue.then(switchGame, switchGame);
  return gameQueue;
}
async function switchGame() {
  const [pic, optimizer] = await Promise.all([getPicturePreset(), getGameOptimizer()]);
  const supported = optimizer.value === 'on' || optimizer.value === 'off';
  const enabled = supported ? optimizer.value === 'off' : pic.pictureMode !== 'game';
  const input = supported ? optimizer.input : '';
  if (supported) {
    const value = enabled ? 'on' : 'off';
    const mode = typeof optimizer.mode === 'object' ? Object.assign({}, optimizer.mode, { [input]: value }) : value;
    const r = await luna('luna://com.webos.settingsservice/setSystemSettings', { category: 'other', settings: { gameMode: mode } });
    if (!r.returnValue) return r;
  }
  if (enabled && pic.pictureMode && pic.pictureMode !== 'game') {
    if (input) {
      if (!state.lastNonGameModeByInput) state.lastNonGameModeByInput = {};
      state.lastNonGameModeByInput[input] = pic.pictureMode;
    } else {
      state.lastNonGameMode = pic.pictureMode;
    }
    saveState();
  }
  const previous = input && state.lastNonGameModeByInput && state.lastNonGameModeByInput[input];
  if (enabled) return setPictureMode('game', true);
  if (pic.pictureMode === 'game') return setPictureMode(previous || state.lastNonGameMode || 'cinema', true);
  return { returnValue: true };
}

/* ---------------------------------------------------------- screen off */
let screenOffLatch = false, latchAt = 0;

async function turnOffScreen() {
  let r = await luna('luna://com.webos.service.tvpower/power/turnOffScreen', {});
  if (!r.returnValue) r = await luna('luna://com.webos.service.tvpower/power/turnOffScreen', { standbyMode: 'active' });
  if (!r.returnValue) r = await luna('luna://com.webos.service.tv.power/turnOffScreen', {});
  return r;
}
async function screenOff() {
  screenOffLatch = true; latchAt = Date.now();
  const r = await turnOffScreen();
  log('screen-off', JSON.stringify(r));
  return r;
}
// Some apps (YouTube, Netflix...) turn the panel back on when playback state changes.
// While latched and no key was pressed, force it off again.
setInterval(async function () {
  if (!screenOffLatch) return;
  const s = await luna('luna://com.webos.service.tvpower/power/getPowerState', {}, 3000);
  if (s && s.state === 'Active' && screenOffLatch) {
    log('screen woke without user input -> off again');
    await turnOffScreen();
  }
}, 2000);

/* ---------------------------------------------------------- launching */
/* Aurora handles relaunches itself, and webOS can hand a running app its previous launch parameters again when the next
 * launch has none (Home pressed after the fireworks had been started over HDMI used to start them again). Every launch of
 * Aurora carries the time it was made (_t): Aurora acts on each one once, and ignores old ones. */
function launch(id, params) {
  params = Object.assign({}, params || {});
  if (isLauncher(id) || id === CC_APP) params._t = Date.now();
  return luna('luna://com.webos.applicationManager/launch', { id: id, params: params });
}
const CC_APP = 'com.aurora.cc';        // the control center, inputs, recents and fireworks overlay (build.sh)

/* Aurora runs under two ids: its own, and LG Home's while it has taken Home's place (tv/home.js). */
const HOME_ID = 'com.webos.app.home';
let homeTaken = false;                  // set by the home takeover once sam runs Aurora as Home
let stockHomeBlocked = false;
function launcherId() { return homeTaken ? HOME_ID : cfg.launcherId; }
async function prepareHomeOnHdmi() {
  if ((!homeTaken && !independentHome) || !/^com\.webos\.app\.hdmi\d+$/.test(fgApp)) return;
  const id = launcherId();
  const before = fgApp;
  const state = await luna('luna://com.webos.applicationManager/running', {}, 3000);
  if (fgApp !== before || !Array.isArray(state.running) || state.running.some(app => app.id === id)) return;
  await luna('luna://com.webos.applicationManager/launch',
    { id: id, preload: 'full', launchHidden: true, noSplash: true, spinner: false });
}
function isLauncher(id) { return id === cfg.launcherId || (homeTaken && id === HOME_ID); }
// Apps that show something live: Aurora never jumps in front of these by itself (boot launch, deploys)
const LIVE_APPS = /^com\.webos\.app\.(hdmi|livetv|externalinput|tvpassthrough|camera|screensaver)/;
function canAutoScreensave(id) {
  return !!id && id !== CC_APP && id !== cfg.nativeScreensaverId &&
    !/^com\.webos\.app\.(hdmi|externalinput|tvpassthrough)/.test(id) && cfg.idleIgnoreApps.indexOf(id) < 0;
}

let ssActive = false;                   // the idle watcher started it and nothing has been pressed since
let fwApp = '', fwShownAt = 0;          // window showing Aurora's fireworks
async function startScreensaver() {
  const app = isLauncher(fgApp) ? fgApp : CC_APP;
  if (cfg.screensaver === 'native') {
    const r = await launch(cfg.nativeScreensaverId, {});
    if (r.returnValue) { ssActive = true; return r; }
    log('native screensaver failed, using Aurora fireworks:', r.errorText);
  }
  fwApp = app; fwShownAt = Date.now();
  const r = await launch(app, { fireworks: true, fwSpeed: settings.fwSpeed || 'slow' });
  if (!r.returnValue && fwApp === app) fwApp = '';
  return r;
}
// A button the hook takes for itself never reaches the window showing the fireworks.
function stopScreensaver() {
  if (!fwApp) return Promise.resolve({ ok: true, wasShowing: false });
  const app = fwApp;
  fwApp = ''; ssActive = false;
  return launch(app, { stopFireworks: true });
}
function toggleScreensaver() { return fwApp ? stopScreensaver() : startScreensaver(); }

/* ---------------------------------------------------------- sleep timer */
// Kept in memory only: restarting aurorad (or the TV) cancels it.
const SLEEP_MAX_MINUTES = 24 * 60;
let sleepAt = 0, sleepTimer = 0, sleepWarnTimer = 0;
function sleepInfo() {
  return { minutesLeft: sleepAt ? Math.max(1, Math.ceil((sleepAt - Date.now()) / 60000)) : 0 };
}
async function powerOff() {
  let r = await luna('luna://com.webos.service.tvpower/power/turnOff', { reason: 'remoteKey' });
  if (!r.returnValue) r = await luna('luna://com.webos.service.tv.power/turnOff', {});
  if (!r.returnValue) {
    log('power off failed, turning the screen off instead:', r.errorText);
    r = await screenOff();
  }
  return r;
}
function setSleep(minutes) {
  clearTimeout(sleepTimer); clearTimeout(sleepWarnTimer);
  sleepAt = 0;
  if (!(minutes > 0)) return sleepInfo();
  const ms = Math.min(SLEEP_MAX_MINUTES, minutes) * 60000;
  sleepAt = Date.now() + ms;
  if (ms > 60000) sleepWarnTimer = setTimeout(function () { toast('Sleep timer: TV turns off in 1 minute', true); }, ms - 60000);
  sleepTimer = setTimeout(function () { sleepAt = 0; log('sleep timer expired'); powerOff(); }, ms);
  log('sleep timer set:', minutes, 'min');
  return sleepInfo();
}

/* ---------------------------------------------------------- input / idle */
let lastInput = Date.now();
const opened = new Set();
const EVSIZE = (process.arch === 'arm64' || process.arch === 'x64') ? 24 : 16;
const TYPE_OFF = EVSIZE - 8; // type(u16) code(u16) value(s32) at the end of the struct

function onInputChunk(buf) {
  for (let off = 0; off + EVSIZE <= buf.length; off += EVSIZE) {
    const type = buf.readUInt16LE(off + TYPE_OFF);
    if (type === 1 /* EV_KEY */ || type === 2 /* EV_REL: pointer/wheel */) {
      lastInput = Date.now();
      ssActive = false;
      if (type === 1 && screenOffLatch && Date.now() - latchAt > 1500) {
        screenOffLatch = false;
        log('key pressed -> screen-off latch released');
      }
    }
  }
}
function scanInputs() {
  let names = [];
  try { names = fs.readdirSync('/dev/input'); } catch (e) { return; }
  names.filter(function (n) { return /^event\d+$/.test(n); }).forEach(function (n) {
    const p = '/dev/input/' + n;
    if (opened.has(p)) return;
    opened.add(p);
    let pending = Buffer.alloc(0);
    const s = fs.createReadStream(p, { highWaterMark: EVSIZE * 64 });
    s.on('data', function (d) {
      pending = pending.length ? Buffer.concat([pending, d]) : d;
      const whole = pending.length - (pending.length % EVSIZE);
      onInputChunk(pending.slice(0, whole));
      pending = pending.slice(whole);
    });
    const drop = function () { opened.delete(p); };
    s.on('error', drop); s.on('close', drop);
  });
}
scanInputs();
setInterval(scanInputs, 10000); // Magic Remote reconnects create new devices

// The user did something: restart the idle timer
function noteActivity() {
  lastInput = Date.now(); ssActive = false;
  if (screenOffLatch && Date.now() - latchAt > 1500) { screenOffLatch = false; log('key pressed -> screen-off latch released'); }
}

// Activity signal #2: lginputhook logs every remote button press with its state (1 down, 0 up), in every app.
// Read as it grows: any press is activity, and a long BACK (412) opens the recent apps wherever you are.
const HOOK_LOG = '/tmp/lginput-hook-lginput2.log';
const BACK_CODE = 412;
let hookPos = -1, hookIno = 0, hookRest = '', backDown = false, backDownAt = 0, backTimer = 0;
// holdOpened: when this BACK hold opened Recently opened; holdLost: something took the screen away while BACK was still held
let holdOpened = 0, holdLost = false;
function openRecentsFromHold() {
  holdOpened = Date.now();
  openRecents(true);
}

function openRecents(hold) {
  const params = { recents: true, recent: recent.slice(), hold: !!hold, returnTo: fgApp };
  return launch(isLauncher(fgApp) ? fgApp : CC_APP, params);
}

/* BACK taken over (tv/keybinds.json binds 412): the hook keeps the remote's BACK from the TV, and Aurora decides.
 *  - a short press: one ordinary BACK is sent to whatever is on screen when the button is let go
 *    (com.webos.service.networkinput/sendSpecialKey: its own input device, which the hook does not see, so no loop)
 *  - held 450 ms: Recently opened, and the app on screen gets no BACK at all
 * webOS itself never sees a held BACK any more, so its own long-BACK action ("back to the last app" after ~1.5 s, built
 * into surface-manager with no setting) cannot happen. Checked on the TV on 2026-11-27: the sent BACK closed the fireworks
 * and went back to HDMI 3 within 0.5 s, with no line in the hook log. Removing 412 from keybinds.json gives BACK back to
 * webOS; backTaken() reads that file, so the two never disagree. If aurorad is not running, tvctl.sh sends the BACK. */
const KEYBINDS = '/home/root/.config/lginputhook/keybinds.json';
let kbStamp = '', kbTaken = false;
function backTaken() {
  try {
    const st = fs.statSync(KEYBINDS), stamp = st.mtimeMs + ':' + st.size;
    if (stamp !== kbStamp) {
      kbStamp = stamp;
      const b = JSON.parse(fs.readFileSync(KEYBINDS, 'utf8'))[String(BACK_CODE)];
      kbTaken = !!(b && b.action && b.action !== 'passthrough');
    }
  } catch (e) { kbStamp = ''; kbTaken = false; }
  return kbTaken;
}
function sendBack() {
  return luna('luna://com.webos.service.networkinput/sendSpecialKey', { key: 'BACK' }, 2000).then(function (r) {
    if (r.returnValue === false) log('could not send BACK:', r.errorText);
    return r;
  });
}
function backPress() {
  if (backDown && Date.now() - backDownAt < 4000) return;     // a lost release must not block BACK for long
  backDown = true; backDownAt = Date.now(); holdOpened = 0; holdLost = false;
  clearTimeout(backTimer);
  backTimer = setTimeout(function () {
    backTimer = 0;
    if (!backDown) return;
    log('BACK held -> recent apps');
    openRecentsFromHold();
  }, cfg.recentsHoldMs);
}
function backRelease() {
  if (!backDown) return;
  backDown = false;
  const short = !!backTimer;
  clearTimeout(backTimer); backTimer = 0;
  if (short && backTaken()) sendBack();
  if (holdOpened && holdLost) {
    log('BACK released after something took the screen away -> recent apps again');
    openRecentsFromHold();
  }
  holdOpened = 0; holdLost = false;
}
function onHookLine(line) {
  const m = /state=(\d+) uinput_code=(\d+)/.exec(line);
  if (!m) return;
  const state = +m[1], code = +m[2];
  if (state === 1) noteActivity();
  if (code === BLUE_CODE) return blueKey(state);
  if (code !== BACK_CODE || !backTaken()) return;
  if (state === 1) backPress(); else if (state === 0) backRelease();
}
/* Blue button held 600 ms: Game Optimizer on / off. A short press stays the blue button (the hook passes it on as usual). */
const BLUE_CODE = 401;
let blueTimer = 0;
function blueKey(state) {
  clearTimeout(blueTimer); blueTimer = 0;
  if (state !== 1) return;
  const bindings = readJSON(KEYBINDS, {});
  if (!Object.keys(bindings).some(function (key) { return /aurora\/tvctl\.sh/.test(bindings[key].command || ''); })) return;
  blueTimer = setTimeout(function () { blueTimer = 0; log('blue held -> Game Optimizer'); toggleGame(); }, 600);
}
// The log is watched (inotify: a press is seen at once, which a short BACK now waits for) and also read every 100 ms
let hookWatch = null;
function watchHook() {
  if (hookWatch) return;
  try {
    hookWatch = fs.watch(HOOK_LOG, { persistent: false }, function () { readHookLog(); });
    hookWatch.on('error', function () { unwatchHook(); });
  } catch (e) { hookWatch = null; }
}
function unwatchHook() { if (hookWatch) { try { hookWatch.close(); } catch (e) { /* closed */ } hookWatch = null; } }
function readHookLog() {
  let st;
  try { st = fs.statSync(HOOK_LOG); } catch (e) { hookPos = -1; unwatchHook(); return; }
  if (st.ino !== hookIno) { hookIno = st.ino; unwatchHook(); if (hookPos >= 0) hookPos = 0; }  // a new log file: read it from its start
  watchHook();
  if (hookPos < 0 || st.size < hookPos) { hookPos = st.size; hookRest = ''; return; }   // first look, or the log was restarted
  if (st.size === hookPos) return;
  let fd;
  try {
    fd = fs.openSync(HOOK_LOG, 'r');
    const len = Math.min(st.size - hookPos, 256 * 1024), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, hookPos);
    hookPos += len;
    const text = hookRest + buf.toString('utf8'), lines = text.split('\n');
    hookRest = lines.pop();
    lines.forEach(onHookLine);
  } catch (e) { /* retried on the next tick */ }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (e) { /* closed */ } }
}
setInterval(readHookLog, 100);

// Recently opened apps (for the launcher's app switcher)
let recent = Array.isArray(state.recent) ? state.recent : [];
function noteRecent(id) {
  if (!id || isLauncher(id) || id === cfg.launcherId || /screensaver|com\.webos\.app\.home$/.test(id)) return;
  recent = [id].concat(recent.filter(function (x) { return x !== id; })).slice(0, 10);
  state.recent = recent; saveState();
}
function removeRecent(ids) {
  recent = recent.filter(id => !ids.includes(id));
  state.recent = recent; saveState();
}
async function stopRecentApp(id) {
  let result = await luna('luna://com.webos.applicationManager/closeByAppId', { id }, 5000);
  if (!result.returnValue) result = await luna('luna://com.palm.webappmanager/killApp', { appId: id }, 5000);
  return result;
}
async function closeAllRecent() {
  const previous = recent.slice();
  const [running, apps] = await Promise.all([
    luna('luna://com.webos.applicationManager/running', {}, 3000), listApps()
  ]);
  if (!Array.isArray(running.running) || !apps.length) throw new Error('Could not read the running apps');
  const launchable = new Set(apps.map(app => app.id));
  const toStop = [...new Set(running.running.map(app => app.id))].filter(id =>
    !isLauncher(id) && id !== HOME_ID && id !== CC_APP && !INPUT_ID.test(id) && launchable.has(id));
  if (!isLauncher(fgApp)) {
    const home = await launch(launcherId(), { home: true });
    if (!home.returnValue) throw new Error('Could not switch away from the current input or app');
  }
  const results = await Promise.all(toStop.map(id => stopRecentApp(id)));
  const failed = toStop.filter((id, index) => !results[index].returnValue);
  removeRecent(previous.filter(id => !failed.includes(id)));
  return { ok: !failed.length, failed: failed.length, recent };
}

// Activity signal #3: switching apps/inputs restarts the idle timer
let fgApp = '';
function subscribe(uri, params, onMsg) {
  const start = function () {
    const p = cp.spawn('luna-send', ['-i', uri, JSON.stringify(Object.assign({ subscribe: true }, params || {}))],
      { stdio: ['ignore', 'pipe', 'ignore'] });
    let buf = '';
    p.stdout.on('data', function (d) {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        const j = line.indexOf('{');
        if (j >= 0) { try { onMsg(JSON.parse(line.slice(j))); } catch (e) {} }
      }
    });
    p.on('exit', function () { setTimeout(start, 3000); });
  };
  start();
}
subscribe('luna://com.webos.applicationManager/getForegroundAppInfo', {}, function (m) {
  if (typeof m.appId !== 'string' || m.appId === fgApp) return;
  if (m.appId === CC_APP) return;      // the control-center overlay sits on top: the app below is still the one in front
  const prev = fgApp;
  fgApp = m.appId;
  if (/^com\.webos\.app\.hdmi\d+$/.test(fgApp)) {
    setTimeout(() => prepareHomeOnHdmi().catch(err => log('Home preload:', err.message)), 1500);
  }
  // during a BACK hold that opened Recently opened: note it if something else takes the screen (logged, to see what webOS does)
  if (backDown && holdOpened) {
    log('during the BACK hold:', prev || '?', '->', fgApp, '(' + (Date.now() - holdOpened) + ' ms after opening recent apps)');
    if (!isLauncher(fgApp)) holdLost = true;
  }
  // LG's own screensaver (a clock): Aurora's fireworks take its place, going back to what was on screen
  if (fgApp === cfg.nativeScreensaverId && cfg.screensaver === 'aurora') {
    log('LG screensaver opened over', prev || '?', '-> fireworks instead');
    luna('luna://com.webos.applicationManager/closeByAppId', { id: cfg.nativeScreensaverId });
    if (canAutoScreensave(prev)) automaticScreensaver(prev).catch(function (e) { log('idle error', e.message); });
    return;
  }
  noteRecent(fgApp);
  lastInput = Date.now();
  ssActive = false;
  if (fwApp !== fgApp) fwApp = '';
});

/* LG's own screensaver (general/screenSaverEnabled, a clock after 3 minutes) is switched off: it used to come up over
 * Aurora's fireworks. "lgScreensaver": true in config.json gives it back (to the value it had before). Checked again every
 * 30 minutes in case the TV turns it back on. */
async function lgScreensaver() {
  const r = await luna('luna://com.webos.settingsservice/getSystemSettings', { category: 'general', keys: ['screenSaverEnabled'] });
  const cur = r && r.settings && r.settings.screenSaverEnabled;
  if (!cur) return;
  let want = 'off';
  if (cfg.lgScreensaver) { if (!state.lgScreensaverWas) return; want = state.lgScreensaverWas; }
  if (cur === want) return;
  if (want === 'off' && !state.lgScreensaverWas) { state.lgScreensaverWas = cur; saveState(); }
  const w = await luna('luna://com.webos.settingsservice/setSystemSettings', { category: 'general', settings: { screenSaverEnabled: want } });
  log('LG screensaver', cur, '->', want, w.returnValue === false ? 'refused: ' + w.errorText : '');
  if (want !== 'off' && w.returnValue !== false) { delete state.lgScreensaverWas; saveState(); }
}
setTimeout(function () { lgScreensaver().catch(function () {}); }, 8000);
setInterval(function () { lgScreensaver().catch(function () {}); }, 30 * 60000);

let idleBusy = false;
async function automaticScreensaver(expectedApp) {
  if (!canAutoScreensave(expectedApp)) return;
  const p = await luna('luna://com.webos.service.tvpower/power/getPowerState', {}, 3000);
  if (p.returnValue !== true || p.state !== 'Active') return;
  const results = await Promise.all([
    luna('luna://com.webos.media/getForegroundAppInfo', {}, 3000),
    luna('luna://com.webos.media/getActivePipelines', {}, 3000)
  ]);
  if (!mediaIdle(results[0], results[1], expectedApp)) return;
  const current = await luna('luna://com.webos.applicationManager/getForegroundAppInfo', {}, 3000);
  if (current.returnValue !== true || current.appId !== expectedApp || fgApp !== expectedApp) return;
  if (fwApp || screenOffLatch || !idleSecs() || Date.now() - lastInput < idleSecs() * 1000) return;
  log('idle ' + idleSecs() + 's in ' + expectedApp + ' -> screensaver');
  await startScreensaver();
}
setInterval(async function () {
  if (idleBusy || ssActive || fwApp || screenOffLatch) return;
  if (!idleSecs() || Date.now() - lastInput < idleSecs() * 1000) return;   // 0 = never
  // HDMI stays outside the idle watcher even when the media service reports no playback.
  if (!canAutoScreensave(fgApp)) return;
  idleBusy = true;
  try {
    await automaticScreensaver(fgApp);
  } catch (e) {
    log('idle error', e && e.message);
  } finally {
    idleBusy = false;
  }
}, 2000);

/* ---------------------------------------------------------- apps */
// LG's Content Store (where Netflix etc. come from) is titled just "Apps"; the Homebrew Channel is the store for homebrew apps
const STORE_IDS = ['com.webos.app.discovery', 'org.webosbrew.hbchannel'];
const TITLE_OVERRIDES = { 'com.webos.app.discovery': 'App Store' };
function removalMethod(app) {
  if (!app || app.removable !== true || app.systemApp || app.id === cfg.launcherId || app.id === HOME_ID ||
      app.id === CC_APP || STORE_IDS.indexOf(app.id) >= 0) return '';
  if (app.folderPath === '/media/developer/apps/usr/palm/applications/' + app.id) return 'dev/remove';
  if (app.folderPath === '/media/cryptofs/apps/usr/palm/applications/' + app.id) return 'remove';
  return '';
}
async function listApps() {
  const r = await luna('luna://com.webos.applicationManager/listApps', {}, 8000);
  return (r.apps || [])
    .filter(function (a) { return a.visible !== false && a.id !== cfg.launcherId && a.id !== HOME_ID && cfg.hiddenApps.indexOf(a.id) < 0; })
    .map(function (a) {
      let ic = a.extraLargeIcon || a.largeIcon || a.icon || '';
      if (ic && ic.charAt(0) !== '/' && a.folderPath) ic = path.join(a.folderPath, ic);
      return {
        id: a.id,
        title: TITLE_OVERRIDES[a.id] || a.title || a.id,
        store: STORE_IDS.indexOf(a.id) >= 0,
        removable: !!removalMethod(a),
        icon: ic ? '/icon?p=' + encodeURIComponent(ic) : '',
        color: a.iconColor || a.bgColor || '',
        system: !!a.systemApp
      };
    })
    .sort(function (a, b) { return a.title.localeCompare(b.title); });
}
const removingApps = new Set();
async function uninstallApp(id) {
  if (removingApps.has(id)) return [409, { error: 'Uninstall already in progress' }];
  removingApps.add(id);
  try {
    const installed = await luna('luna://com.webos.applicationManager/listApps', {}, 4000);
    if (!installed.returnValue || !Array.isArray(installed.apps)) return [502, { error: 'Could not read installed apps' }];
    const method = removalMethod(installed.apps.find(function (app) { return app.id === id; }));
    if (!method) return [403, { error: 'This app cannot be uninstalled' }];
    const reply = await luna('luna://com.webos.appInstallService/' + method, { id: id }, 10000);
    if (!reply.returnValue) return [502, { error: 'The TV rejected the uninstall' }];
    const deadline = Date.now() + 22000;
    do {
      await new Promise(function (resolve) { setTimeout(resolve, 600); });
      const current = await luna('luna://com.webos.applicationManager/listApps', {}, 3000);
      if (!current.returnValue || !Array.isArray(current.apps) || current.apps.some(function (app) { return app.id === id; })) continue;
      const dock = readJSON(DOCK_FILE, null);
      if (Array.isArray(dock)) writeJSON(DOCK_FILE, dock.filter(function (item) { return item !== id; }));
      if (Array.isArray(settings.ccApps)) saveSettings({ ccApps: settings.ccApps.filter(function (item) { return item !== id; }) });
      if (id === settings.tvAppId) saveSettings(settings.tvLaunchMode === 'app' ?
        { tvLaunchMode: 'browser', tvAppId: '' } : { tvAppId: '' });
      if (id === 'com.beb.plxnative' && settings.tvLaunchMode === 'plxnative') saveSettings({ tvLaunchMode: 'watched' });
      if (id === 'com.beb.plxnative' && settings.plexPlayer === 'plxnative') saveSettings({ plexPlayer: 'aurora' });
      recent = recent.filter(function (item) { return item !== id; }); state.recent = recent; saveState();
      log('uninstalled app', id);
      return [200, { ok: true }];
    } while (Date.now() < deadline);
    return [504, { error: 'The TV has not confirmed the uninstall' }];
  } finally {
    removingApps.delete(id);
  }
}

const PREFERRED = ['YouTube', 'Nuvio', 'Stremio', 'CSWeb', 'Jellyfin', 'Netflix', 'Prime Video',
  'ZEE5', 'JioHotstar', 'Glasshouse', 'SysDVR', 'App Store', 'Homebrew'];
async function getDock() {
  const saved = readJSON(DOCK_FILE, null);
  if (Array.isArray(saved)) return saved;
  const apps = await listApps();
  const dock = [];
  PREFERRED.forEach(function (t) {
    const a = apps.find(function (x) { return x.title.toLowerCase().indexOf(t.toLowerCase()) === 0; });
    if (a && dock.indexOf(a.id) < 0) dock.push(a.id);
  });
  if (!dock.length) apps.filter(function (a) { return !a.system; }).slice(0, 12)
    .forEach(function (a) { dock.push(a.id); });
  return dock;
}

/* ---------------------------------------------------------- hdmi inputs */
const INPUTS_FILE = path.join(BASE, 'inputs.json');       // per-input choices made in the launcher
const LOGO_DIR = path.join(BASE, 'logos');                // optional <kind>.png supplied by the owner
const HDMI_PORTS = [1, 2, 3, 4];
const INPUT_KINDS = ['auto', 'ps5', 'pc', 'streamer', 'tv', 'hdmi'];
const INPUT_ID = /^com\.webos\.app\.hdmi[1-4]$/;

// "auto": guess what is plugged in from the name the TV shows for the input
function guessKind(label) {
  if (/ps ?[45]|playstation/i.test(label)) return 'ps5';
  if (/\b(pc|computer|desktop|laptop)\b/i.test(label)) return 'pc';
  if (/stream|apple ?tv|chromecast|google ?tv|fire ?tv|firestick|shield|roku|mi ?box/i.test(label)) return 'streamer';
  return 'hdmi';
}
function logoURLs() {
  const out = {};
  ['ps5', 'pc', 'streamer'].forEach(function (k) {
    const file = path.join(LOGO_DIR, k + '.png');
    if (fs.existsSync(file)) out[k] = '/icon?p=' + encodeURIComponent(file);
  });
  return out;
}
function hdmiState(device) {
  const plugged = typeof device.hdmiPlugIn === 'boolean' ? device.hdmiPlugIn : device.connected;
  if (plugged === false) return 'unplugged';
  if (device.hdmiSignalExist === true) return 'on';
  const cec = (Array.isArray(device.subList) ? device.subList : []).find(item => item.id === 'SIMPLINK' && item.cecPower);
  const power = cec ? String(cec.cecPower).toLowerCase() : '';
  if (power === 'on') return 'on';
  if (power === 'off' || power === 'standby') return 'off';
  if (device.activate === true) return 'idle'; // A live port can lose video when a PC blanks its display.
  if (device.hdmiSignalExist === false) return 'no-signal';
  return 'unknown';
}
async function listInputs() {
  const saved = readJSON(INPUTS_FILE, {});
  // Distinguish unplugged, active video, CEC power and an active port with a blank picture.
  const r = await luna('luna://com.webos.service.eim/getAllInputStatus', {}, 3000);
  const devices = (r && r.devices) || [];
  return {
    logos: logoURLs(),
    inputs: HDMI_PORTS.map(function (port) {
      const id = 'com.webos.app.hdmi' + port;
      const dev = devices.find(function (x) { return x.appId === id; }) || {};
      const mine = saved[id] || {};
      const label = typeof dev.label === 'string' ? dev.label : '';
      let icon = typeof dev.icon === 'string' ? dev.icon : '';
      if (icon.charAt(0) === '/') icon = '/icon?p=' + encodeURIComponent(icon);
      else if (!/^https?:\/\//.test(icon)) icon = '';
      const kind = INPUT_KINDS.indexOf(mine.kind) >= 0 ? mine.kind : 'auto';
      return {
        id: id, port: port, label: label, tvIcon: icon,
        connected: typeof dev.connected === 'boolean' ? dev.connected : null,
        signalActive: typeof dev.hdmiSignalExist === 'boolean' ? dev.hdmiSignalExist : null,
        deviceState: hdmiState(dev),
        kind: kind, shown: kind === 'auto' ? guessKind(label) : kind, hidden: !!mine.hidden
      };
    })
  };
}
function saveInput(change) {
  const saved = readJSON(INPUTS_FILE, {});
  const cur = Object.assign({}, saved[change.id]);
  if (INPUT_KINDS.indexOf(change.kind) >= 0) cur.kind = change.kind;
  if (typeof change.hidden === 'boolean') cur.hidden = change.hidden;
  saved[change.id] = cur;
  writeJSON(INPUTS_FILE, saved);
}

/* ---------------------------------------------------------- bing wallpaper */
function get(url, asBuffer, redirects, headers) {
  return new Promise(function (resolve, reject) {
    const lib = url.indexOf('http://') === 0 ? require('http') : https;     // http only for a local test server
    const req = lib.get(url, { headers: Object.assign({ 'User-Agent': 'Mozilla/5.0 (Web0S; SmartTV)' }, headers || {}), timeout: 20000 }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (redirects || 0) < 5) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), asBuffer, (redirects || 0) + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        const b = Buffer.concat(chunks);
        resolve(asBuffer ? b : b.toString('utf8'));
      });
    });
    req.on('timeout', function () { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

// wpMeta = what is on screen now; wpList = recent Bing images (newest first)
let wpMeta = readJSON(path.join(WP_DIR, 'meta.json'), null);
// A packaged local image is available before the daemon or network answers a cold page load.
async function publishWallpaper() {
  if (!wpMeta || !fs.existsSync(wpMeta.file)) return;
  const meta = wpMeta;
  if (!/^\d{8}$/.test(meta.date)) return;
  const previewFile = path.join(WP_DIR, meta.date + '.preview.jpg');
  const splashFile = path.join(WP_DIR, meta.date + '.splash.png');
  let preview;
  try {
    if (!fs.existsSync(previewFile) || !fs.existsSync(splashFile)) {
      await new Promise((resolve, reject) => cp.execFile('python3',
        [path.join(BASE, 'wallpaper.py'), meta.file, previewFile, splashFile],
        { timeout: 30000 }, err => err ? reject(err) : resolve()));
    }
    preview = fs.readFileSync(previewFile);
  } catch (err) { log('wallpaper preview:', err.message); }
  if (wpMeta !== meta) return;
  const dirs = [path.join(BASE, 'home-app'), '/media/developer/apps/usr/palm/applications/com.aurora.launcher'];
  dirs.forEach(function (dir) {
    if (!fs.existsSync(path.join(dir, 'index.html'))) return;
    try {
      const image = path.join(dir, 'wallpaper-local.jpg'), css = path.join(dir, 'wallpaper-local.css');
      fs.copyFileSync(meta.file, image + '.tmp');
      fs.renameSync(image + '.tmp', image);
      if (fs.existsSync(splashFile)) {
        const splash = path.join(dir, 'wallpaper-splash.png');
        fs.copyFileSync(splashFile, splash + '.tmp');
        fs.renameSync(splash + '.tmp', splash);
      }
      const background = preview ? 'url("data:image/jpeg;base64,' + preview.toString('base64') + '")' :
        'url("wallpaper-local.jpg?d=' + meta.date + '")';
      fs.writeFileSync(css + '.tmp', ':root{--wallpaper-day:' + meta.date + '}#bg{background:' + background + ' center/cover}\n');
      fs.renameSync(css + '.tmp', css);
    } catch (err) { log('local wallpaper:', err.message); }
  });
  fs.readdirSync(WP_DIR).filter(name => /^\d{8}\.(preview\.jpg|splash\.png)$/.test(name) &&
    name.slice(0, 8) !== meta.date && !fs.existsSync(path.join(WP_DIR, name.slice(0, 8) + '.uhd.jpg')))
    .forEach(name => fs.unlinkSync(path.join(WP_DIR, name)));
}
let wpList = readJSON(path.join(WP_DIR, 'list.json'), []);

async function fetchBingList() {
  const base = 'https://www.bing.com/HPImageArchive.aspx?format=js&mkt=' + encodeURIComponent(cfg.bingMarket);
  const seen = {}, out = [];
  for (const idx of [0, 8]) {
    try {
      const j = JSON.parse(await get(base + '&idx=' + idx + '&n=8'));
      (j.images || []).forEach(function (im) {
        if (seen[im.startdate]) return; seen[im.startdate] = 1;
        out.push({
          id: im.startdate, title: im.title || '', copyright: im.copyright || '',
          urlbase: im.urlbase, thumb: 'https://www.bing.com' + im.urlbase + '_400x240.jpg'
        });
      });
    } catch (e) { if (idx === 0) throw e; }
  }
  out.sort(function (a, b) { return b.id.localeCompare(a.id); });
  // only pictures Bing has in 4K are offered (checked once per picture, remembered in uhd.json)
  const checked = await Promise.all(out.map(function (it) { return hasUhd(it).then(function (ok) { return ok ? it : null; }); }));
  writeJSON(UHD_FILE, uhdKnown);
  return checked.filter(Boolean);
}
const UHD_FILE = path.join(WP_DIR, 'uhd.json');
const uhdKnown = readJSON(UHD_FILE, {});
// Reads the first 32 KB of the picture's 4K file (its size is in the JPEG header) instead of downloading 3-4 MB
function hasUhd(item) {
  if (typeof uhdKnown[item.id] === 'boolean') return Promise.resolve(uhdKnown[item.id]);
  return new Promise(function (resolve) {
    const req = https.get('https://www.bing.com' + item.urlbase + '_UHD.jpg',
      { headers: { 'User-Agent': 'Mozilla/5.0 (Web0S; SmartTV)', Range: 'bytes=0-32767' }, timeout: 15000 }, function (res) {
        if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); uhdKnown[item.id] = false; return resolve(false); }
        const chunks = []; let got = 0;
        res.on('data', function (c) { chunks.push(c); got += c.length; if (got >= 32768) res.destroy(); });
        const done = function () {
          const size = jpegSize(Buffer.concat(chunks));
          if (size) uhdKnown[item.id] = size.w >= WP_MIN_WIDTH;
          resolve(!!size && size.w >= WP_MIN_WIDTH);
        };
        res.on('end', done); res.on('close', done);
      });
    req.on('timeout', function () { req.destroy(); resolve(false); });
    req.on('error', function () { resolve(false); });
  });
}

// Width and height from a JPEG's frame header (SOF0-SOF15), or null
function jpegSize(b) {
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xFF) {
    const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}
/* Only Bing's 4K picture (UHD, 3840 pixels wide or more), never a smaller one: if Bing has no 4K file for a day, that day's
 * picture is skipped and the current wallpaper stays. 4K files are named <date>.uhd.jpg (older 1080p ones are removed). */
const WP_MIN_WIDTH = 3840;
publishWallpaper().catch(err => log('startup wallpaper:', err.message));
async function useWallpaper(item, pinned) {
  fs.mkdirSync(WP_DIR, { recursive: true });
  const file = path.join(WP_DIR, item.id + '.uhd.jpg');
  if (!fs.existsSync(file)) {
    const buf = await get('https://www.bing.com' + item.urlbase + '_UHD.jpg', true);
    const size = jpegSize(buf);
    if (!size || size.w < WP_MIN_WIDTH) throw new Error('Bing has no 4K picture for ' + item.id + (size ? ' (' + size.w + 'x' + size.h + ')' : ''));
    fs.writeFileSync(file, buf);
  }
  wpMeta = { date: item.id, file: file, title: item.title, copyright: item.copyright,
    pinned: !!pinned, latest: wpList.length ? wpList[0].id : item.id };
  writeJSON(path.join(WP_DIR, 'meta.json'), wpMeta);
  publishWallpaper().catch(err => log('wallpaper launch image:', err.message));
  // keep the current image plus the 4 newest 4K ones; the old 1080p files go
  const keep = {}; keep[item.id + '.uhd.jpg'] = 1;
  fs.readdirSync(WP_DIR).filter(function (f) { return /^\d{8}\.jpg$/.test(f); })
    .forEach(function (f) { try { fs.unlinkSync(path.join(WP_DIR, f)); } catch (e) {} });
  fs.readdirSync(WP_DIR).filter(function (f) { return /^\d{8}\.uhd\.jpg$/.test(f); }).sort().reverse()
    .forEach(function (f, i) { if (i >= 4 && !keep[f]) { try { fs.unlinkSync(path.join(WP_DIR, f)); } catch (e) {} } });
  log('wallpaper ->', item.id, item.title, pinned ? '(picked)' : '(daily)');
  return { ok: true, id: item.id, title: item.title };
}

/* Bing's daily image: checked every 10 minutes (one small JSON request; the picture is downloaded only when Bing has a new
 * one), and again 1, 2, 4... minutes after a failure, so a TV that starts before its network still gets today's image. */
let wpBusy = false, wpFails = 0, wpRetry = 0;
async function updateWallpaper() {
  if (wpBusy) return;
  wpBusy = true;
  clearTimeout(wpRetry);
  try {
    wpList = await fetchBingList();
    writeJSON(path.join(WP_DIR, 'list.json'), wpList);
    if (!wpList.length) return;
    const newest = wpList[0];
    const onScreenOk = wpMeta && /\.uhd\.jpg$/.test(wpMeta.file || '') && fs.existsSync(wpMeta.file);
    wpFails = 0;
    // a wallpaper from before the 4K-only rule: the same picture again, in 4K
    if (wpMeta && !onScreenOk) {
      const same = wpList.find(function (x) { return x.id === wpMeta.date; });
      if (same && wpMeta.pinned && wpMeta.latest === newest.id) { await useWallpaper(same, true); return; }
    }
    // A picked wallpaper stays until Bing publishes a new daily image
    if (onScreenOk && wpMeta.pinned && wpMeta.latest === newest.id) return;
    if (onScreenOk && !wpMeta.pinned && wpMeta.date === newest.id) return;
    await useWallpaper(newest, false);
  } catch (e) {
    wpFails++;
    const wait = Math.min(10, Math.pow(2, wpFails - 1)) * 60000;
    log('wallpaper update failed:', e.message, '- retrying in', wait / 60000, 'min');
    wpRetry = setTimeout(updateWallpaper, wait);
  } finally {
    wpBusy = false;
  }
}
function nextWallpaper(direction) {
  if (!wpList.length) return Promise.resolve({ ok: false });
  const i = wpMeta ? wpList.findIndex(function (x) { return x.id === wpMeta.date; }) : -1;
  const next = i < 0 ? (direction === -1 ? wpList.length - 1 : 0)
    : (i + (direction === -1 ? -1 : 1) + wpList.length) % wpList.length;
  return useWallpaper(wpList[next], true);
}
fs.mkdirSync(WP_DIR, { recursive: true });
updateWallpaper();
setInterval(updateWallpaper, 10 * 60 * 1000);

/* ---------------------------------------------------------- movie / show info */
const media = require('./media')({ base: BASE, get: get, region: cfg.tmdbRegion, apiBase: process.env.AURORA_TMDB_API });
const watched = require('./watched')(BASE);

/* ---------------------------------------------------------- privacy: ad & telemetry blocker, privacy switches, background services
 * Ported from Glasshouse (MIT), see THIRD_PARTY_NOTICES.md. A failure here must never stop the launcher backend. */
let services = null, privacy = null;
try {
  services = require('./services')({ base: BASE, log: log });
  privacy = require('./privacy')({ base: BASE, log: log, luna: luna, services: services });
  services.start();
  privacy.start();
} catch (e) { log('privacy module failed to start:', e && e.message); }

/* ---------------------------------------------------------- Plex library (tv/plex.js) */
let plex = null;
try { plex = require('./plex')({ base: BASE, log: log }); } catch (e) { log('plex module failed to start:', e && e.message); }

/* ---------------------------------------------------------- Aurora in LG Home's place (tv/home.js) */
let home = null;
try {
  home = require('./home')({ log: log, luna: luna, run: function (cmd, args) {
    return new Promise(function (resolve) { cp.execFile(cmd, args, { timeout: 8000 }, function (err, out) { resolve({ err: err, stdout: String(out || '') }); }); });
  } });
  if (independentHome) {
    home.blockStock().then(function (r) {
      stockHomeBlocked = !!r.ok;
      log('LG Home:', JSON.stringify(r));
      if (r.ok) return prepareHomeOnHdmi();
    }).catch(function (e) { log('could not block LG Home:', e.message); });
  } else if (cfg.homeTakeover) {
    setTimeout(function () {
      home.take().then(function (r) {
        homeTaken = !!r.ok;
        log('home takeover:', JSON.stringify(r));
      }).catch(function (e) { log('home takeover failed:', e && e.message); });
    }, 4000);
  } else {
    home.release().then(function (r) { if (r.wasTaken) log('home takeover off: LG Home is back', JSON.stringify(r)); }).catch(function () {});
  }
  if (independentHome || (cfg.homeTakeover && !cfg.launchLauncherOnBoot)) home.preferRecentInput().then(function (r) {
    if (r.changed || !r.ok) log('boot screen:', JSON.stringify(r));
  }).catch(function (e) { log('could not set boot screen:', e.message); });
} catch (e) { log('home module failed to start:', e && e.message); }

/* ---------------------------------------------------------- commands */
const COMMANDS = {
  'bright-up': function () { return queueBright(async function () { return setBacklight(await getBacklight() + cfg.brightnessStep); }); },
  'bright-down': function () { return queueBright(async function () { return setBacklight(await getBacklight() - cfg.brightnessStep); }); },
  'bright-zero': function () {
    return queueBright(async function () {
      const cur = await getBacklight();
      if (cur === 0 && brightBeforeZero !== null) { const v = brightBeforeZero; brightBeforeZero = null; return setBacklight(v); }
      brightBeforeZero = cur;
      return setBacklight(0);
    });
  },
  // Disney+ button
  'screen-off': screenOff,
  // LG Channels button: Eco, pressed again Cinema
  'eco': toggleEco,
  'game': toggleGame,
  'soundbar': toggleSoundbar,
  'dashboard': async function () {
    if ((await getGameOptimizer()).value === 'on') {
      // Inject the native Settings key without running Aurora's physical-button hook again.
      const r = await luna('luna://com.webos.service.networkinput/sendSpecialKey', { key: 'MENU' }, 2000);
      if (r.returnValue) return r;
    }
    return launch('com.webos.app.gameoptimizer');
  },
  // Movies button: start the fireworks, or close them if they are on screen
  'screensaver': toggleScreensaver,
  'screensaver-start': startScreensaver,
  // Home button: close the overlay before intentionally switching to Aurora Home.
  'launcher': async function () {
    if (fwApp === CC_APP) await stopScreensaver();
    return launch(launcherId(), { home: true });
  },
  'prepare-home': async function () {
    await prepareHomeOnHdmi();
    return { ok: true };
  },
  'recents': function () { return openRecents(false); },
  'inputs': function () {
    return launch(isLauncher(fgApp) ? launcherId() : CC_APP, { inputs: true });
  },
  // For a remote button: Aurora's control center when Aurora is in front, otherwise the TV settings
  // Settings button (139): Aurora's control center from anywhere (over HDMI or an app too); BACK goes back there
  // Over another app or input: the overlay app com.aurora.cc (only the control center, the app below stays on screen and
  // keeps playing). In Aurora itself: Aurora's own control center. Pressing again closes it. If the overlay cannot open,
  // the launcher shows it instead, and BACK goes back to the app.
  'control-center': async function () {
    if (isLauncher(fgApp)) return launch(launcherId(), { controlCenter: true });
    const r = await launch(CC_APP, { controlCenter: true });
    if (r.returnValue !== false) return r;
    log('control center overlay did not open:', r.errorText, '- using the launcher');
    return launch(launcherId(), { controlCenter: true, returnTo: fgApp === cfg.nativeScreensaverId ? '' : fgApp });
  },
  // The launcher reports key presses, in case no other activity signal sees them
  'activity': function () { noteActivity(); return { ok: true }; },
  // The hook's command for BACK (tvctl.sh back): only says aurorad is alive; the press and release come from the hook log
  'back': function () { return { ok: true, taken: backTaken() }; },
  'wallpaper-next': nextWallpaper
};

/* ---------------------------------------------------------- http */
const ICON_ROOTS = ['/usr/palm/', '/media/cryptofs/', '/media/developer/', '/mnt/otycabi/', '/mnt/otncabi/', '/media/system/',
  path.join(BASE, 'logos') + '/'];
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': type || 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': type && type.indexOf('image') === 0 ? 'max-age=86400' : 'no-store'
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
// The daemon runs as root: refuse requests made by ordinary web pages (the launcher is a local app, tvctl.sh sends no Origin)
function fromWebsite(req) {
  const h = req.headers, origin = h.origin || '', local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
  if (/^https?:/i.test(origin)) return !local.test(origin);
  return h['sec-fetch-site'] === 'cross-site' && /^https?:/i.test(h.referer || '');
}
function authorizedApp(body) {
  const given = body && body.localKey;
  if (typeof given !== 'string' || !/^[a-f0-9]{64}$/.test(given)) return false;
  try {
    const key = fs.readFileSync(path.join(BASE, 'app-local-key'), 'utf8').trim();
    return /^[a-f0-9]{64}$/.test(key) && crypto.timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(key, 'hex'));
  } catch (_) { return false; }
}
function readBody(req) {
  return new Promise(function (resolve) {
    let s = '';
    req.on('data', function (c) { s += c; if (s.length > 1e6) req.destroy(); });
    req.on('end', function () { try { resolve(JSON.parse(s || '{}')); } catch (e) { resolve(null); } });
  });
}
function sendFile(res, file) {
  let data;
  try { data = fs.readFileSync(file); } catch (e) { return send(res, 404, { error: 'not found' }); }
  send(res, 200, data, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
}

const server = http.createServer(async function (req, res) {
  if (fromWebsite(req)) return send(res, 403, { error: 'forbidden' });
  if (req.method === 'OPTIONS') return send(res, 204, '');
  const u = new URL(req.url, 'http://localhost');
  try {
    if (u.pathname === '/apps') return send(res, 200, { apps: await listApps() });
    if (u.pathname === '/apps/uninstall' && req.method === 'POST') {
      const body = await readBody(req);
      if (!authorizedApp(body)) return send(res, 403, { error: 'Launcher authorization required' });
      if (typeof body.id !== 'string' || !/^[\w.-]{1,180}$/.test(body.id)) return send(res, 400, { error: 'Invalid app ID' });
      const result = await uninstallApp(body.id);
      return send(res, result[0], result[1]);
    }
    if (u.pathname === '/dock' && req.method === 'GET') return send(res, 200, { dock: await getDock() });
    if (u.pathname === '/dock' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b || !Array.isArray(b.dock)) return send(res, 400, { error: 'expected {dock:[ids]}' });
      writeJSON(DOCK_FILE, b.dock.filter(function (x) { return typeof x === 'string'; }));
      return send(res, 200, { ok: true });
    }
    if (u.pathname === '/launch' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b || !b.id) return send(res, 400, { error: 'expected {id}' });
      return send(res, 200, await launch(b.id, b.params));
    }
    if (u.pathname === '/icon') {
      const p = path.normalize(u.searchParams.get('p') || '');
      if (!ICON_ROOTS.some(function (r) { return p.indexOf(r) === 0; }) || !MIME[path.extname(p).toLowerCase()])
        return send(res, 403, { error: 'forbidden' });
      return sendFile(res, p);
    }
    if (u.pathname === '/wallpaper' && req.method === 'POST') {
      const b = await readBody(req) || {};
      if (b.next || b.direction === 1 || b.direction === -1) return send(res, 200, await nextWallpaper(b.direction));
      const item = wpList.find(function (x) { return x.id === b.id; });
      if (!item) return send(res, 404, { error: 'unknown wallpaper' });
      return send(res, 200, await useWallpaper(item, true));
    }
    if (u.pathname === '/wallpaper') {
      // "-4k" in the link: not the 1080p picture the launcher may still have cached for the same day
      return send(res, 200, wpMeta ? { id: wpMeta.date, url: '/wallpaper.jpg?d=' + wpMeta.date + '-4k', title: wpMeta.title, copyright: wpMeta.copyright } : {});
    }
    if (u.pathname === '/wallpapers') {
      return send(res, 200, {
        current: wpMeta ? wpMeta.date : '',
        list: wpList.map(function (x) { return { id: x.id, title: x.title, copyright: x.copyright, thumb: x.thumb }; })
      });
    }
    if (u.pathname === '/picture' && req.method === 'GET') return send(res, 200, await getPicture());
    if (u.pathname === '/picture' && req.method === 'POST') {
      const b = await readBody(req) || {};
      if (typeof b.backlight === 'number') await queueBright(function () { return setBacklight(b.backlight); });
      if (typeof b.pictureMode === 'string' && /^[a-zA-Z0-9]+$/.test(b.pictureMode)) await setPictureMode(b.pictureMode, true);
      return send(res, 200, await getPicture());
    }
    if (u.pathname === '/status') {
      const w = await luna('luna://com.webos.service.connectionmanager/getStatus', {}, 3000);
      const wifi = w && w.wifi ? { on: w.wifi.state === 'connected', ssid: (w.wifi.ssid || '') } : { on: false, ssid: '' };
      const wired = !!(w && w.wired && w.wired.state === 'connected');
      return send(res, 200, { wifi: wifi, wired: wired, screensaverSeconds: idleSecs(), sleep: sleepInfo(),
        weather: validWeather(settings.weather) || cfg.weather });
    }
    if (u.pathname === '/sleep' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b || typeof b.minutes !== 'number') return send(res, 400, { error: 'expected {minutes}' });
      return send(res, 200, setSleep(b.minutes));
    }
    if (u.pathname === '/sleep') return send(res, 200, sleepInfo());
    if (u.pathname === '/inputs' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b || !INPUT_ID.test(b.id || '')) return send(res, 400, { error: 'expected {id, kind?, hidden?}' });
      saveInput(b);
      return send(res, 200, await listInputs());
    }
    if (u.pathname === '/inputs') return send(res, 200, await listInputs());
    if (u.pathname === '/settings' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b || typeof b !== 'object') return send(res, 400, { error: 'expected an object' });
      return send(res, 200, saveSettings(b));
    }
    if (u.pathname === '/settings') return send(res, 200, settings);
    // Recently opened: the × above an app stops it and takes it off the list (an HDMI input is only taken off the list)
    if (u.pathname === '/recent/close' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b || typeof b.id !== 'string' || !/^[\w.-]+$/.test(b.id)) return send(res, 400, { error: 'expected {id}' });
      removeRecent([b.id]);
      let r = { returnValue: true, skipped: true };
      if (!isLauncher(b.id) && b.id !== cfg.launcherId && b.id !== HOME_ID && !INPUT_ID.test(b.id)) {
        r = await stopRecentApp(b.id);
      }
      log('recent: closed', b.id, r.skipped ? '(list only)' : r.returnValue ? '' : 'could not stop it: ' + r.errorText);
      return send(res, 200, { ok: true, stopped: !r.skipped && !!r.returnValue, recent: recent });
    }
    if (u.pathname === '/recent/close-all' && req.method === 'POST')
      return send(res, 200, await closeAllRecent());
    if (u.pathname === '/recent') return send(res, 200, { recent: recent });
    if (u.pathname === '/volume' && req.method === 'POST') {
      const b = await readBody(req) || {};
      if (typeof b.volume !== 'number') return send(res, 400, { error: 'expected {volume}' });
      return send(res, 200, await setVolume(b.volume));
    }
    if (u.pathname === '/volume') return send(res, 200, await getVolume());
    if (u.pathname === '/wifi') return send(res, 200, { networks: await listNetworks() });
    if (u.pathname.startsWith('/watched/') && req.method === 'POST') {
      const body = await readBody(req);
      if (!authorizedApp(body)) return send(res, 403, { error: 'Launcher authorization required' });
      const out = await watched(u.pathname.slice('/watched/'.length), body);
      return send(res, out[0], out[1]);
    }
    if (u.pathname.indexOf('/media/') === 0) {
      const out = await media(u.pathname, Object.fromEntries(u.searchParams));
      return send(res, out[0], out[1]);
    }
    if (u.pathname === '/wallpaper.jpg') {
      if (!wpMeta) return send(res, 404, { error: 'no wallpaper yet' });
      return sendFile(res, wpMeta.file);
    }
    // The app window reports when its own fireworks open and close.
    if (u.pathname === '/screensaver' && req.method === 'POST') {
      const b = await readBody(req) || {};
      const app = b.overlay ? CC_APP : (isLauncher(fgApp) ? fgApp : launcherId());
      if (b.showing) { fwApp = app; fwShownAt = Date.now(); }
      else if (fwApp === app) { fwApp = ''; ssActive = false; }
      return send(res, 200, { ok: true, showing: !!fwApp });
    }
    // "Restart the TV" in launcher settings: a full restart (everything closes, the TV starts again); nothing is deleted.
    // Answered first, then the restart 1.5 s later (LG's tvpower reboot; the system's reboot if that is refused).
    if (u.pathname === '/reboot' && req.method === 'POST') {
      log('restart requested from the launcher');
      setTimeout(async function () {
        const r = await luna('luna://com.webos.service.tvpower/power/reboot', { reason: 'remoteKey' }, 8000);
        if (r.returnValue === false) { log('tvpower reboot refused:', r.errorText, '- using reboot'); cp.execFile('/usr/sbin/reboot', [], function () {}); }
      }, 1500);
      return send(res, 200, { ok: true });
    }
    if (u.pathname === '/home') return send(res, 200, {
      taken: homeTaken, enabled: independentHome || !!cfg.homeTakeover, launcherId: launcherId(),
      stockBlocked: stockHomeBlocked
    });
    // Plex posters, fetched once (through the server, or the poster site) and kept on the TV
    if (u.pathname === '/plex/img') {
      if (!plex) return send(res, 503, { error: 'plex module not running' });
      let file;
      try { file = await plex.image(Object.fromEntries(u.searchParams)); }
      catch (e) { return send(res, e.status && e.status < 500 ? e.status : 502, { error: String(e.message) }); }
      return sendFile(res, file);
    }
    if (u.pathname.indexOf('/plex/') === 0) {
      if (!plex) return send(res, 503, { error: 'plex module not running' });
      const b = req.method === 'POST' ? (await readBody(req) || {}) : null;
      if ((u.pathname === '/plex/play' || u.pathname === '/plex/subtitle') && !authorizedApp(b)) {
        return send(res, 403, { error: 'Launcher authorization required' });
      }
      const out = await plex.handle(u.pathname.slice(6), Object.fromEntries(u.searchParams), b);
      return send(res, out[0], out[1]);
    }
    if (u.pathname === '/privacy' && req.method === 'GET') {
      if (!privacy) return send(res, 503, { error: 'privacy module not running' });
      return send(res, 200, await privacy.status());
    }
    if (u.pathname === '/privacy' && req.method === 'POST') {
      if (!privacy) return send(res, 503, { error: 'privacy module not running' });
      const b = await readBody(req);
      if (!b) return send(res, 400, { error: 'expected JSON' });
      log('privacy', b.action || '?');
      return send(res, 200, await privacy.act(b));
    }
    // the weather place chosen in the launcher's settings wins over config.json
    if (u.pathname === '/config') return send(res, 200, { weather: validWeather(settings.weather) || cfg.weather, idleSeconds: idleSecs() });
    const m = u.pathname.match(/^\/cmd\/([a-z-]+)$/);
    if (m) {
      const fn = COMMANDS[m[1]];
      if (!fn) return send(res, 404, { error: 'unknown command', commands: Object.keys(COMMANDS) });
      if (m[1] !== 'activity' && m[1] !== 'back') log('cmd', m[1]);
      // Every remote button closes the fireworks, including those the hook keeps for itself (it delivers them only to us).
      // The button that just opened them is ignored for a moment, and the screensaver buttons decide for themselves.
      // Not BACK: the BACK sent on its release closes them in the launcher itself.
      if (fwApp && m[1] !== 'activity' && m[1] !== 'back' && m[1].indexOf('screensaver') !== 0 && m[1] !== 'recents' &&
          m[1] !== 'launcher' && Date.now() - fwShownAt > 800) {
        await stopScreensaver();
      }
      return send(res, 200, (await fn()) || { ok: true });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    log('http error', e && e.stack);
    send(res, 500, { error: String(e && e.message) });
  }
});
server.listen(cfg.port, '127.0.0.1', function () { log('listening on 127.0.0.1:' + cfg.port, 'evsize=' + EVSIZE); });

if (cfg.launchLauncherOnBoot) {
  const powerEndpoint = 'luna://com.webos.service.tvpower/power/getPowerState';
  const bootMarker = '/tmp/aurora-opened-on-boot';
  const returningFromStandby = /^(active standby|standby|suspend(?:ed)?|power off)$/i;
  let lastPower = '', wakeTimer;
  let coldPending = process.argv.includes('--boot');
  async function openOnPower(reason, retries) {
    const power = await luna(powerEndpoint, {}, 3000);
    if (power.state !== 'Active') return;
    if (reason === 'boot' && fs.existsSync(bootMarker)) return;
    if (cfg.homeTakeover && !independentHome && !homeTaken && retries > 0) {
      wakeTimer = setTimeout(() => openOnPower(reason, retries - 1), 1200);
      return;
    }
    const result = await launch(launcherId(), { home: true });
    if (result.returnValue === true) {
      if (reason === 'boot') fs.closeSync(fs.openSync(bootMarker, 'a'));
      log('Aurora opened on ' + reason);
    } else if (retries > 0) wakeTimer = setTimeout(() => openOnPower(reason, retries - 1), 1200);
  }
  function updatePower(reply) {
    if (typeof reply.state !== 'string' || reply.state === lastPower) return;
    const before = lastPower;
    lastPower = reply.state;
    clearTimeout(wakeTimer);
    if (lastPower !== 'Active') return;
    const reason = coldPending ? 'boot' : returningFromStandby.test(before) ? 'wake' : '';
    coldPending = false;
    if (reason) wakeTimer = setTimeout(() => openOnPower(reason, 5), 1200);
  }
  subscribe(powerEndpoint, {}, updatePower);
  // Some firmware releases omit a subscription change during suspend.
  setInterval(() => luna(powerEndpoint, {}, 3000).then(updatePower), 5000);
}
