'use strict';
/* Remote buttons (2.5.3): Aurora's button preset for lginputhook, switched on and off from Launcher settings > Remote
   buttons, all at once or one button at a time. Aurora's preset is tv/keybinds.json (installed as keybinds-aurora.json).
   lginputhook reloads /home/root/.config/lginputhook/keybinds.json when it changes. Switching a button off removes
   Aurora's binding; a binding the TV had before Aurora (keybinds-before-aurora.json) comes back, otherwise the button
   does what LG made it do. Bindings that are not Aurora's are never touched. The Blue hold is not a binding: aurorad
   reads it from the hook log, and settings.json "blueHold": false switches it off. */
const fs = require('fs');
const path = require('path');

const HOOK_FILE = '/home/root/.config/lginputhook/keybinds.json';
// What each button of Aurora's preset was, and what it does now. Button names as on the LG C4's Magic Remote (MR24).
const BUTTONS = [
  { code: '773', button: 'Home', does: 'Opens Aurora\'s Home (instead of LG\'s Home).' },
  { code: '139', button: 'Settings (gear)', does: 'Opens Aurora\'s Quick Settings over whatever is on screen; pressed again it closes.' },
  { code: '241', button: 'Input', does: 'Opens Aurora\'s HDMI picker over whatever is on screen; pressed again it closes.' },
  { code: '412', button: 'BACK', does: 'A short press is passed on as BACK; held for half a second it opens Recently opened.' },
  { code: '402', button: 'Channel ▲', does: 'Brightness +5.' },
  { code: '403', button: 'Channel ▼', does: 'Brightness −5.' },
  { code: '1086', button: 'Alexa', does: 'Brightness 0; pressed again, the brightness it had.' },
  { code: '1042', button: 'Disney+', does: 'Screen off (the sound stays); any button turns the picture back on.' },
  { code: '1043', button: 'LG Channels', does: 'Picture mode Eco; pressed again, Cinema.' },
  { code: '1083', button: 'Movies', does: 'Starts or stops Aurora\'s screensaver.' },
  { code: '398', button: 'Red', does: 'Sends Power to the soundbar set up in LG Universal Control.' },
  { code: '787', button: 'Channel List', does: 'Does nothing (switched off).' },
  { code: '362', button: 'Guide', does: 'Does nothing (switched off).' },
  { code: '428', button: 'Microphone', does: 'Does nothing (switched off).' }
];
const BLUE = { code: 'blue-hold', button: 'Blue (held 0.6 s)', does: 'Game Optimizer on or off. A short press stays the Blue button.' };

module.exports = function remote({ base, log, settings, saveSettings, file = HOOK_FILE }) {
  const presetFile = path.join(base, 'keybinds-aurora.json');
  const beforeFile = path.join(base, 'keybinds-before-aurora.json');
  const read = name => { try { return JSON.parse(fs.readFileSync(name, 'utf8')) || {}; } catch (_) { return {}; } };
  const same = (a, b) => !!a && !!b && a.action === b.action && (a.command || '') === (b.command || '');
  const isAurora = binding => /\/media\/developer\/aurora\/tvctl\.sh\b/.test(binding?.command || '');
  function write(bindings) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file) && !fs.existsSync(beforeFile)) fs.copyFileSync(file, beforeFile);
    fs.writeFileSync(file + '.tmp', JSON.stringify(bindings, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }
  function blueHoldOn(current) {
    return settings.blueHold !== false && Object.keys(current).some(code => isAurora(current[code]));
  }
  function status() {
    const preset = read(presetFile), current = read(file);
    const buttons = BUTTONS.filter(b => preset[b.code]).map(b => ({ ...b, on: same(current[b.code], preset[b.code]) }));
    buttons.push({ ...BLUE, on: blueHoldOn(current) });
    return { available: Object.keys(preset).length > 0, buttons, on: buttons.filter(b => b.on).length, total: buttons.length };
  }
  function set(codes, on) {
    const preset = read(presetFile), current = read(file), before = read(beforeFile);
    if (!Object.keys(preset).length) throw new Error('Aurora\'s button preset is not installed');
    const known = new Set(BUTTONS.map(b => b.code));
    for (const code of codes) {
      if (code === BLUE.code) { saveSettings({ blueHold: on }); continue; }
      if (!known.has(code) || !preset[code]) continue;
      if (on) current[code] = preset[code];
      else if (same(current[code], preset[code])) {
        // the TV's own binding from before Aurora, if it was not Aurora's
        if (before[code] && !isAurora(before[code])) current[code] = before[code]; else delete current[code];
      }
    }
    write(current);
    log('remote buttons:', codes.join(', '), on ? 'on' : 'off');
    return status();
  }
  return {
    status,
    setOne: (code, on) => set([String(code)], !!on),
    setAll: on => set(BUTTONS.map(b => b.code).concat(BLUE.code), !!on),
    blueHoldEnabled: () => settings.blueHold !== false
  };
};
module.exports.BUTTONS = BUTTONS;
